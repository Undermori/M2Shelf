//! Bounded, seek-based fast PDF indexing and first-page/comic-cover extraction.
//! Never allocates or reads the whole PDF file into memory.
use crate::db::AppResult;
use lopdf::{
    xref::{decode_xref_stream, Xref, XrefEntry, XrefType},
    Dictionary, Object, ObjectId, ObjectStream, Stream, StringFormat,
};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::File,
    io::{Cursor, Read, Seek, SeekFrom},
};

pub(crate) const FAST_PDF_THRESHOLD_BYTES: u64 = 2 * 1024 * 1024;
const HEADER_SCAN_BYTES: u64 = 8192;
const TAIL_SCAN_BYTES: u64 = 65_536;
const MAX_XREF_CHAIN: usize = 32;
const MAX_XREF_TABLE_BYTES: usize = 8 * 1024 * 1024;
const MAX_XREF_STREAM_BYTES: usize = 16 * 1024 * 1024;
const MAX_OBJ_HEADER_BYTES: usize = 2 * 1024 * 1024;
const MAX_OBJ_STREAM_BYTES: usize = 8 * 1024 * 1024;
const MAX_COVER_IMAGE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_OBJ_STREAM_CACHE: usize = 16;
const MAX_PARSE_DEPTH: usize = 32;
const COVER_SAMPLE_PAGES: usize = 4;

fn is_pdf_whitespace(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\r' | b'\n' | b'\x0C' | 0)
}

fn is_pdf_delimiter(b: u8) -> bool {
    matches!(
        b,
        b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%'
    )
}

fn is_pdf_regular(b: u8) -> bool {
    !is_pdf_whitespace(b) && !is_pdf_delimiter(b)
}

struct SliceParser<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> SliceParser<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn skip_ws_and_comments(&mut self) {
        while self.pos < self.data.len() {
            let b = self.data[self.pos];
            if is_pdf_whitespace(b) {
                self.pos += 1;
            } else if b == b'%' {
                self.pos += 1;
                while self.pos < self.data.len() && !matches!(self.data[self.pos], b'\r' | b'\n') {
                    self.pos += 1;
                }
            } else {
                break;
            }
        }
    }

    fn starts_with(&self, pat: &[u8]) -> bool {
        self.data[self.pos..].starts_with(pat)
    }

    fn parse_token_bytes(&mut self) -> &'a [u8] {
        let start = self.pos;
        while self.pos < self.data.len() && is_pdf_regular(self.data[self.pos]) {
            self.pos += 1;
        }
        &self.data[start..self.pos]
    }

    fn parse_name(&mut self) -> Option<Vec<u8>> {
        if self.data.get(self.pos).copied() != Some(b'/') {
            return None;
        }
        self.pos += 1;
        let mut out = Vec::new();
        while self.pos < self.data.len() && is_pdf_regular(self.data[self.pos]) {
            let b = self.data[self.pos];
            if b == b'#' && self.pos + 2 < self.data.len() {
                if let Ok(hex) = std::str::from_utf8(&self.data[self.pos + 1..self.pos + 3]) {
                    if let Ok(val) = u8::from_str_radix(hex, 16) {
                        out.push(val);
                        self.pos += 3;
                        continue;
                    }
                }
            }
            out.push(b);
            self.pos += 1;
        }
        Some(out)
    }

    fn parse_literal_string(&mut self) -> Option<Vec<u8>> {
        if self.data.get(self.pos).copied() != Some(b'(') {
            return None;
        }
        self.pos += 1;
        let mut depth = 1usize;
        let mut out = Vec::new();
        while self.pos < self.data.len() {
            let b = self.data[self.pos];
            self.pos += 1;
            match b {
                b'\\' => {
                    let next = *self.data.get(self.pos)?;
                    self.pos += 1;
                    match next {
                        b'n' => out.push(b'\n'),
                        b'r' => out.push(b'\r'),
                        b't' => out.push(b'\t'),
                        b'b' => out.push(0x08),
                        b'f' => out.push(0x0C),
                        b'(' | b')' | b'\\' => out.push(next),
                        b'\r' => {
                            if self.data.get(self.pos).copied() == Some(b'\n') {
                                self.pos += 1;
                            }
                        }
                        b'\n' => {}
                        b'0'..=b'7' => {
                            let mut val = next - b'0';
                            for _ in 0..2 {
                                if let Some(&d @ b'0'..=b'7') = self.data.get(self.pos) {
                                    val = (val << 3) | (d - b'0');
                                    self.pos += 1;
                                } else {
                                    break;
                                }
                            }
                            out.push(val);
                        }
                        other => out.push(other),
                    }
                }
                b'(' => {
                    depth += 1;
                    out.push(b'(');
                }
                b')' => {
                    depth -= 1;
                    if depth == 0 {
                        return Some(out);
                    }
                    out.push(b')');
                }
                other => out.push(other),
            }
        }
        None
    }

    fn parse_hex_string(&mut self) -> Option<Vec<u8>> {
        if self.data.get(self.pos).copied() != Some(b'<') {
            return None;
        }
        self.pos += 1;
        let mut nibbles = Vec::new();
        while self.pos < self.data.len() {
            let b = self.data[self.pos];
            self.pos += 1;
            if b == b'>' {
                let mut out = Vec::with_capacity(nibbles.len().div_ceil(2));
                let mut i = 0;
                while i < nibbles.len() {
                    let hi = nibbles[i];
                    let lo = nibbles.get(i + 1).copied().unwrap_or(0);
                    out.push((hi << 4) | lo);
                    i += 2;
                }
                return Some(out);
            }
            if is_pdf_whitespace(b) {
                continue;
            }
            let nibble = match b {
                b'0'..=b'9' => b - b'0',
                b'a'..=b'f' => b - b'a' + 10,
                b'A'..=b'F' => b - b'A' + 10,
                _ => return None,
            };
            nibbles.push(nibble);
        }
        None
    }

    fn parse_array(&mut self, depth: usize) -> Option<Vec<Object>> {
        if depth >= MAX_PARSE_DEPTH || self.data.get(self.pos).copied() != Some(b'[') {
            return None;
        }
        self.pos += 1;
        let mut items = Vec::new();
        loop {
            self.skip_ws_and_comments();
            if self.pos >= self.data.len() {
                return None;
            }
            if self.data[self.pos] == b']' {
                self.pos += 1;
                return Some(items);
            }
            items.push(self.parse_object(depth + 1)?);
        }
    }

    fn parse_dictionary(&mut self, depth: usize) -> Option<Dictionary> {
        if depth >= MAX_PARSE_DEPTH || !self.starts_with(b"<<") {
            return None;
        }
        self.pos += 2;
        let mut dict = Dictionary::new();
        loop {
            self.skip_ws_and_comments();
            if self.starts_with(b">>") {
                self.pos += 2;
                return Some(dict);
            }
            if self.pos >= self.data.len() {
                return None;
            }
            let key = self.parse_name()?;
            self.skip_ws_and_comments();
            let val = self.parse_object(depth + 1)?;
            dict.set(key, val);
        }
    }

    fn parse_object(&mut self, depth: usize) -> Option<Object> {
        if depth >= MAX_PARSE_DEPTH {
            return None;
        }
        self.skip_ws_and_comments();
        let b = *self.data.get(self.pos)?;
        match b {
            b'/' => self.parse_name().map(Object::Name),
            b'(' => self
                .parse_literal_string()
                .map(|s| Object::String(s, StringFormat::Literal)),
            b'<' => {
                if self.starts_with(b"<<") {
                    self.parse_dictionary(depth + 1).map(Object::Dictionary)
                } else {
                    self.parse_hex_string()
                        .map(|s| Object::String(s, StringFormat::Hexadecimal))
                }
            }
            b'[' => self.parse_array(depth + 1).map(Object::Array),
            _ => {
                let save = self.pos;
                let tok = self.parse_token_bytes();
                if tok.is_empty() {
                    return None;
                }
                match tok {
                    b"null" => Some(Object::Null),
                    b"true" => Some(Object::Boolean(true)),
                    b"false" => Some(Object::Boolean(false)),
                    _ => {
                        let s = std::str::from_utf8(tok).ok()?;
                        if let Ok(num) = s.parse::<u32>() {
                            let after_num = self.pos;
                            self.skip_ws_and_comments();
                            if self.data.get(self.pos).is_some_and(u8::is_ascii_digit) {
                                let gtok = self.parse_token_bytes();
                                if let Ok(gen) = std::str::from_utf8(gtok).ok()?.parse::<u16>() {
                                    self.skip_ws_and_comments();
                                    let rtok = self.parse_token_bytes();
                                    if rtok == b"R" {
                                        return Some(Object::Reference((num, gen)));
                                    }
                                }
                            }
                            self.pos = after_num;
                            return Some(Object::Integer(i64::from(num)));
                        }
                        if let Ok(int_val) = s.parse::<i64>() {
                            return Some(Object::Integer(int_val));
                        }
                        if let Ok(real_val) = s.parse::<f32>() {
                            return Some(Object::Real(real_val));
                        }
                        self.pos = save;
                        None
                    }
                }
            }
        }
    }
}

#[derive(Clone)]
struct StreamLocation {
    data_offset: u64,
    declared_len: Option<Object>,
}

enum ParsedIndirect {
    Obj(Object),
    StreamHeader {
        dict: Dictionary,
        location: StreamLocation,
    },
}

fn find_header_offset(file: &mut File, size: u64) -> Option<u64> {
    file.seek(SeekFrom::Start(0)).ok()?;
    let to_read = size.min(HEADER_SCAN_BYTES) as usize;
    let mut buf = vec![0u8; to_read];
    file.read_exact(&mut buf).ok()?;
    buf.windows(5)
        .position(|w| w == b"%PDF-")
        .map(|pos| pos as u64)
}

fn find_startxref_relative(file: &mut File, size: u64, base: u64) -> Option<u64> {
    if size <= base {
        return None;
    }
    let avail = size - base;
    let to_read = avail.min(TAIL_SCAN_BYTES) as usize;
    let tail_start = size - to_read as u64;
    file.seek(SeekFrom::Start(tail_start)).ok()?;
    let mut tail = vec![0u8; to_read];
    file.read_exact(&mut tail).ok()?;
    let eof_pos = tail
        .windows(5)
        .rposition(|w| w == b"%%EOF")
        .unwrap_or(tail.len());
    let search_slice = &tail[..eof_pos];
    let sx_pos = search_slice.windows(9).rposition(|w| w == b"startxref")?;
    let mut rest = &search_slice[sx_pos + 9..];
    while rest.first().is_some_and(|b| is_pdf_whitespace(*b)) {
        rest = &rest[1..];
    }
    let digits_len = rest.iter().take_while(|b| b.is_ascii_digit()).count();
    if digits_len == 0 {
        return None;
    }
    std::str::from_utf8(&rest[..digits_len])
        .ok()?
        .parse::<u64>()
        .ok()
}

fn read_chunk_at(file: &mut File, size: u64, offset: u64, max_len: usize) -> Option<Vec<u8>> {
    if offset >= size {
        return None;
    }
    file.seek(SeekFrom::Start(offset)).ok()?;
    let len = (size - offset).min(max_len as u64) as usize;
    let mut buf = vec![0u8; len];
    file.read_exact(&mut buf).ok()?;
    Some(buf)
}

fn read_indirect_from_slice(
    buf: &[u8],
    chunk_file_offset: u64,
    expected: Option<ObjectId>,
) -> Option<ParsedIndirect> {
    let mut p = SliceParser::new(buf);
    p.skip_ws_and_comments();
    let num: u32 = std::str::from_utf8(p.parse_token_bytes())
        .ok()?
        .parse()
        .ok()?;
    p.skip_ws_and_comments();
    let gen: u16 = std::str::from_utf8(p.parse_token_bytes())
        .ok()?
        .parse()
        .ok()?;
    if let Some(exp) = expected {
        if (num, gen) != exp {
            return None;
        }
    }
    p.skip_ws_and_comments();
    if p.parse_token_bytes() != b"obj" {
        return None;
    }
    let obj = p.parse_object(0)?;
    if let Object::Dictionary(dict) = obj {
        p.skip_ws_and_comments();
        if p.data[p.pos..].starts_with(b"stream")
            && p.data.get(p.pos + 6).is_none_or(|&b| is_pdf_whitespace(b))
        {
            let mut after = p.pos + 6;
            while after < p.data.len() && matches!(p.data[after], b' ' | b'\t') {
                after += 1;
            }
            if after < p.data.len() && p.data[after] == b'\r' {
                after += 1;
                if after < p.data.len() && p.data[after] == b'\n' {
                    after += 1;
                }
            } else if after < p.data.len() && p.data[after] == b'\n' {
                after += 1;
            } else {
                return None;
            }
            let declared_len = dict.get(b"Length").ok().cloned();
            return Some(ParsedIndirect::StreamHeader {
                dict,
                location: StreamLocation {
                    data_offset: chunk_file_offset + after as u64,
                    declared_len,
                },
            });
        }
        return Some(ParsedIndirect::Obj(Object::Dictionary(dict)));
    }
    Some(ParsedIndirect::Obj(obj))
}

fn parse_classic_xref_and_trailer(buf: &[u8]) -> Option<(Xref, Dictionary)> {
    let mut p = SliceParser::new(buf);
    p.skip_ws_and_comments();
    if p.parse_token_bytes() != b"xref" {
        return None;
    }
    let mut entries = BTreeMap::new();
    loop {
        p.skip_ws_and_comments();
        if p.data[p.pos..].starts_with(b"trailer") {
            p.pos += 7;
            p.skip_ws_and_comments();
            let trailer = p.parse_dictionary(0)?;
            let size = trailer
                .get(b"Size")
                .and_then(Object::as_i64)
                .ok()
                .and_then(|s| u32::try_from(s).ok())
                .unwrap_or_else(|| entries.keys().next_back().map_or(0, |id| id + 1));
            let mut xref = Xref::new(size, XrefType::CrossReferenceTable);
            xref.entries = entries;
            return Some((xref, trailer));
        }
        let start: u32 = std::str::from_utf8(p.parse_token_bytes())
            .ok()?
            .parse()
            .ok()?;
        p.skip_ws_and_comments();
        let count: u32 = std::str::from_utf8(p.parse_token_bytes())
            .ok()?
            .parse()
            .ok()?;
        if count > 1_000_000 {
            return None;
        }
        for i in 0..count {
            p.skip_ws_and_comments();
            let offset: u64 = std::str::from_utf8(p.parse_token_bytes())
                .ok()?
                .parse()
                .ok()?;
            p.skip_ws_and_comments();
            let gen: u32 = std::str::from_utf8(p.parse_token_bytes())
                .ok()?
                .parse()
                .ok()?;
            p.skip_ws_and_comments();
            let kind = p.parse_token_bytes();
            if kind == b"n" {
                if let (Ok(offset), Ok(generation)) = (u32::try_from(offset), u16::try_from(gen)) {
                    entries
                        .entry(start.saturating_add(i))
                        .or_insert(XrefEntry::Normal { offset, generation });
                }
            } else if kind != b"f" {
                return None;
            }
        }
    }
}

struct FastPdf<'a> {
    file: &'a mut File,
    size: u64,
    base_offset: u64,
    entries: BTreeMap<u32, XrefEntry>,
    trailer: Dictionary,
    objects: HashMap<ObjectId, Object>,
    streams: HashMap<ObjectId, (Dictionary, StreamLocation)>,
    obj_streams: HashMap<u32, BTreeMap<ObjectId, Object>>,
    obj_stream_order: Vec<u32>,
}

impl<'a> FastPdf<'a> {
    fn open(file: &'a mut File, size: u64) -> Option<Self> {
        let base_offset = find_header_offset(file, size)?;
        let first_xref_rel = find_startxref_relative(file, size, base_offset)?;
        let first_xref_abs = base_offset.checked_add(first_xref_rel)?;
        if first_xref_abs >= size {
            return None;
        }

        let mut merged = BTreeMap::new();
        let mut main_trailer: Option<Dictionary> = None;
        let mut queue = vec![first_xref_abs];
        let mut visited = HashSet::new();

        while let Some(xref_abs) = queue.pop() {
            if visited.len() >= MAX_XREF_CHAIN || !visited.insert(xref_abs) {
                continue;
            }
            if xref_abs >= size {
                return None;
            }
            let head = read_chunk_at(file, size, xref_abs, 65_536)?;
            let mut p = SliceParser::new(&head);
            p.skip_ws_and_comments();
            let (xref_part, trailer_part) = if p.data[p.pos..].starts_with(b"xref")
                && p.data.get(p.pos + 4).is_none_or(|&b| is_pdf_whitespace(b))
            {
                let mut cap = 65_536usize;
                let parsed = loop {
                    let slice = if cap == 65_536 {
                        head.clone()
                    } else {
                        read_chunk_at(file, size, xref_abs, cap)?
                    };
                    if let Some(res) = parse_classic_xref_and_trailer(&slice) {
                        break Some(res);
                    }
                    if slice.len() < cap || cap >= MAX_XREF_TABLE_BYTES {
                        break None;
                    }
                    cap = (cap * 2).min(MAX_XREF_TABLE_BYTES);
                };
                parsed?
            } else {
                let ParsedIndirect::StreamHeader { dict, location } =
                    read_indirect_from_slice(&head, xref_abs, None)?
                else {
                    return None;
                };
                let len = location
                    .declared_len
                    .as_ref()
                    .and_then(|o| o.as_i64().ok())
                    .and_then(|n| usize::try_from(n).ok())
                    .filter(|&n| n <= MAX_XREF_STREAM_BYTES)?;
                if location.data_offset.checked_add(len as u64)? > size {
                    return None;
                }
                file.seek(SeekFrom::Start(location.data_offset)).ok()?;
                let mut stream_bytes = vec![0u8; len];
                file.read_exact(&mut stream_bytes).ok()?;
                let stream = Stream::new(dict, stream_bytes);
                decode_xref_stream(stream).ok()?
            };

            for (id, entry) in xref_part.entries {
                merged.entry(id).or_insert(entry);
            }
            if let Ok(stm) = trailer_part.get(b"XRefStm").and_then(Object::as_i64) {
                if let Ok(rel) = u64::try_from(stm) {
                    if let Some(abs) = base_offset.checked_add(rel) {
                        queue.push(abs);
                    }
                }
            }
            if let Ok(prev) = trailer_part.get(b"Prev").and_then(Object::as_i64) {
                if let Ok(rel) = u64::try_from(prev) {
                    if let Some(abs) = base_offset.checked_add(rel) {
                        queue.push(abs);
                    }
                }
            }
            if main_trailer.is_none() {
                main_trailer = Some(trailer_part);
            }
        }

        Some(Self {
            file,
            size,
            base_offset,
            entries: merged,
            trailer: main_trailer?,
            objects: HashMap::new(),
            streams: HashMap::new(),
            obj_streams: HashMap::new(),
            obj_stream_order: Vec::new(),
        })
    }

    fn is_encrypted(&self) -> bool {
        self.trailer.get(b"Encrypt").is_ok()
    }

    fn load_normal_header(&mut self, id: ObjectId, offset: u32) -> Option<ParsedIndirect> {
        let abs = self.base_offset.checked_add(u64::from(offset))?;
        let mut cap = 65_536usize;
        loop {
            let buf = read_chunk_at(self.file, self.size, abs, cap)?;
            if let Some(parsed) = read_indirect_from_slice(&buf, abs, Some(id)) {
                return Some(parsed);
            }
            if buf.len() < cap || cap >= MAX_OBJ_HEADER_BYTES {
                return None;
            }
            cap = (cap * 2).min(MAX_OBJ_HEADER_BYTES);
        }
    }

    fn ensure_loaded(&mut self, id: ObjectId, depth: usize) -> Option<()> {
        if depth > 16 || self.objects.contains_key(&id) || self.streams.contains_key(&id) {
            return Some(());
        }
        let entry = self.entries.get(&id.0).cloned()?;
        match entry {
            XrefEntry::Normal { offset, generation } => {
                if generation != id.1 {
                    return None;
                }
                match self.load_normal_header(id, offset)? {
                    ParsedIndirect::Obj(obj) => {
                        self.objects.insert(id, obj);
                    }
                    ParsedIndirect::StreamHeader { dict, location } => {
                        self.streams.insert(id, (dict, location));
                    }
                }
                Some(())
            }
            XrefEntry::Compressed { container, .. } => {
                if id.1 != 0 {
                    return None;
                }
                if let Some(map) = self.obj_streams.get(&container) {
                    if let Some(obj) = map.get(&id) {
                        self.objects.insert(id, obj.clone());
                        return Some(());
                    }
                }
                let XrefEntry::Normal { offset, generation } =
                    self.entries.get(&container).cloned()?
                else {
                    return None;
                };
                let container_id = (container, generation);
                let (dict, location) = match self.load_normal_header(container_id, offset)? {
                    ParsedIndirect::StreamHeader { dict, location } => (dict, location),
                    ParsedIndirect::Obj(_) => return None,
                };
                let len = self.resolve_stream_length(&location, depth + 1)?;
                if len > MAX_OBJ_STREAM_BYTES as u64
                    || location.data_offset.checked_add(len)? > self.size
                {
                    return None;
                }
                self.file.seek(SeekFrom::Start(location.data_offset)).ok()?;
                let mut bytes = vec![0u8; len as usize];
                self.file.read_exact(&mut bytes).ok()?;
                let mut stream = Stream::new(dict, bytes);
                let obj_stream = ObjectStream::new(&mut stream).ok()?;
                if self.obj_stream_order.len() >= MAX_OBJ_STREAM_CACHE {
                    let evicted = self.obj_stream_order.remove(0);
                    self.obj_streams.remove(&evicted);
                }
                self.obj_stream_order.push(container);
                if let Some(obj) = obj_stream.objects.get(&id) {
                    self.objects.insert(id, obj.clone());
                }
                self.obj_streams.insert(container, obj_stream.objects);
                self.objects.contains_key(&id).then_some(())
            }
            XrefEntry::Free | XrefEntry::UnusableFree => None,
        }
    }

    fn resolve_stream_length(&mut self, location: &StreamLocation, depth: usize) -> Option<u64> {
        let len_obj = location.declared_len.as_ref()?;
        match len_obj {
            Object::Integer(v) => u64::try_from(*v).ok(),
            Object::Reference(ref_id) => {
                let target = self.get_deref_object(&Object::Reference(*ref_id), depth + 1)?;
                target.as_i64().ok().and_then(|v| u64::try_from(v).ok())
            }
            _ => None,
        }
    }

    fn get_deref_object(&mut self, obj: &Object, depth: usize) -> Option<Object> {
        let mut current = obj.clone();
        let mut hops = 0usize;
        while let Ok(id) = current.as_reference() {
            hops += 1;
            if hops > 32 {
                return None;
            }
            self.ensure_loaded(id, depth + 1)?;
            current = self.objects.get(&id)?.clone();
        }
        Some(current)
    }

    fn get_dict(&mut self, id: ObjectId) -> Option<Dictionary> {
        self.ensure_loaded(id, 0)?;
        self.objects
            .get(&id)
            .and_then(|o| o.as_dict().ok())
            .cloned()
    }

    fn get_dict_field(&mut self, dict: &Dictionary, key: &[u8]) -> Option<Dictionary> {
        let val = dict.get(key).ok()?.clone();
        self.get_deref_object(&val, 0)?.as_dict().ok().cloned()
    }

    fn get_int_field(&mut self, dict: &Dictionary, key: &[u8]) -> Option<i64> {
        let val = dict.get(key).ok()?.clone();
        self.get_deref_object(&val, 0)?.as_i64().ok()
    }

    fn pages_root_id(&mut self) -> Option<ObjectId> {
        let root_ref = self.trailer.get(b"Root").ok()?.as_reference().ok()?;
        let catalog = self.get_dict(root_ref)?;
        catalog.get(b"Pages").ok()?.as_reference().ok()
    }

    /// Collect up to `limit` leaf `/Page` dicts (along with nearest inherited `/Resources`).
    fn collect_first_pages(
        &mut self,
        limit: usize,
    ) -> Option<Vec<(Dictionary, Option<Dictionary>)>> {
        let root_pages = self.pages_root_id()?;
        let mut stack: Vec<(ObjectId, Option<Dictionary>)> = vec![(root_pages, None)];
        let mut visited = HashSet::new();
        let mut pages = Vec::new();
        while let Some((node_id, inherited_res)) = stack.pop() {
            if visited.len() >= 1024 || !visited.insert(node_id) {
                continue;
            }
            let dict = self.get_dict(node_id)?;
            let res = self.get_dict_field(&dict, b"Resources").or(inherited_res);
            let ty = dict.get(b"Type").and_then(Object::as_name).ok();
            if ty == Some(b"Page") || dict.get(b"Kids").is_err() {
                pages.push((dict, res));
                if pages.len() >= limit {
                    break;
                }
                continue;
            }
            let kids_obj = dict.get(b"Kids").ok()?.clone();
            let Object::Array(kids) = self.get_deref_object(&kids_obj, 0)? else {
                return None;
            };
            for kid in kids.iter().rev() {
                if let Ok(kid_id) = kid.as_reference() {
                    stack.push((kid_id, res.clone()));
                }
            }
        }
        Some(pages)
    }

    fn page_count(&mut self) -> Option<usize> {
        let root_id = self.pages_root_id()?;
        let root_dict = self.get_dict(root_id)?;
        let declared = self
            .get_int_field(&root_dict, b"Count")
            .and_then(|v| usize::try_from(v).ok())?;
        if declared == 0 || declared > crate::comics::MAX_PAGES || declared > self.entries.len() {
            return None;
        }
        // Verify at least the first leaf page dictionary actually parses and looks valid.
        let first = self.collect_first_pages(1)?;
        if first.is_empty() {
            return None;
        }
        Some(declared)
    }

    fn stream_dict_and_bytes(
        &mut self,
        id: ObjectId,
        max_bytes: u64,
    ) -> Option<(Dictionary, Vec<u8>)> {
        self.ensure_loaded(id, 0)?;
        let (dict, location) = self.streams.get(&id)?.clone();
        let len = self.resolve_stream_length(&location, 0)?;
        if len == 0 || len > max_bytes || location.data_offset.checked_add(len)? > self.size {
            return None;
        }
        self.file.seek(SeekFrom::Start(location.data_offset)).ok()?;
        let mut bytes = vec![0u8; len as usize];
        self.file.read_exact(&mut bytes).ok()?;
        Some((dict, bytes))
    }
}

fn is_banner_dimensions(w: u32, h: u32) -> bool {
    h > 0 && h < 96 && w >= h.saturating_mul(4)
}

pub(crate) fn normalize_pdf_cover_bytes(bytes: Vec<u8>) -> Option<Vec<u8>> {
    let (w, h) = crate::comic_reader::image_dimensions(&bytes).ok()?;
    let needs_tall_crop = h > w.saturating_mul(3) && w >= 200;
    let exceeds_cache_bounds = w > 16_384 || h > 16_384 || u64::from(w) * u64::from(h) > 40_000_000;
    if !needs_tall_crop && !exceeds_cache_bounds {
        return Some(bytes);
    }
    let mut reader = image::ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(crate::comic_reader::MAX_READER_IMAGE_DIMENSION);
    limits.max_image_height = Some(crate::comic_reader::MAX_READER_IMAGE_DIMENSION);
    limits.max_alloc = Some(192 * 1024 * 1024);
    reader.limits(limits);
    let img = reader.decode().ok()?;
    let crop_h = (w.saturating_mul(3) / 2).min(img.height()).max(1);
    let cropped = img.crop_imm(0, 0, img.width(), crop_h);
    let mut out = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 92);
    encoder.encode_image(&cropped).ok()?;
    if crate::comic_reader::validate_image(&out).is_ok() {
        Some(out)
    } else {
        None
    }
}

fn dict_has_single_dct_filter(dict: &Dictionary) -> bool {
    match dict.get(b"Filter") {
        Ok(Object::Name(n)) => n == b"DCTDecode",
        Ok(Object::Array(arr)) => {
            arr.len() == 1 && arr[0].as_name().is_ok_and(|n| n == b"DCTDecode")
        }
        _ => false,
    }
}

pub(crate) fn index_file_seek(file: &mut File, size: u64) -> Option<AppResult<usize>> {
    if size > crate::ebooks::MAX_PDF_BYTES {
        return Some(Err("COMIC_PAGE_LIMIT".into()));
    }
    let mut pdf = FastPdf::open(file, size)?;
    if pdf.is_encrypted() {
        return Some(Err("COMIC_ARCHIVE_ENCRYPTED".into()));
    }
    let count = pdf.page_count()?;
    Some(Ok(count))
}

pub(crate) fn fast_page_count(file: &mut File, size: u64) -> Option<AppResult<usize>> {
    if size <= FAST_PDF_THRESHOLD_BYTES {
        return None;
    }
    index_file_seek(file, size)
}

pub(crate) fn cover_file_seek(file: &mut File, size: u64) -> Option<AppResult<Option<Vec<u8>>>> {
    if size > crate::ebooks::MAX_PDF_BYTES {
        return Some(Err("COMIC_PAGE_LIMIT".into()));
    }
    let mut pdf = FastPdf::open(file, size)?;
    if pdf.is_encrypted() {
        return Some(Ok(None));
    }
    let pages = pdf.collect_first_pages(COVER_SAMPLE_PAGES)?;
    if pages.is_empty() {
        return Some(Ok(None));
    }

    let mut fallback_banner: Option<(u64, Vec<u8>)> = None;
    for (page_dict, inherited_res) in pages {
        let Some(resources) = pdf
            .get_dict_field(&page_dict, b"Resources")
            .or(inherited_res)
        else {
            continue;
        };
        let Some(xobjects) = pdf.get_dict_field(&resources, b"XObject") else {
            continue;
        };
        let mut best_normal: Option<(u64, Vec<u8>)> = None;
        let mut best_banner: Option<(u64, Vec<u8>)> = None;
        for (_, val) in xobjects.iter().take(32) {
            let Ok(obj_id) = val.as_reference() else {
                continue;
            };
            pdf.ensure_loaded(obj_id, 0);
            let Some((ref_dict, ref_loc)) = pdf.streams.get(&obj_id).cloned() else {
                continue;
            };
            if ref_dict.get(b"Subtype").and_then(Object::as_name).ok() != Some(b"Image")
                || !dict_has_single_dct_filter(&ref_dict)
            {
                continue;
            }
            let Some(declared_len) = pdf.resolve_stream_length(&ref_loc, 0) else {
                continue;
            };
            if declared_len == 0 || declared_len > MAX_COVER_IMAGE_BYTES {
                continue;
            }
            let Some((_, bytes)) = pdf.stream_dict_and_bytes(obj_id, MAX_COVER_IMAGE_BYTES) else {
                continue;
            };
            let Ok((w, h)) = crate::comic_reader::image_dimensions(&bytes) else {
                continue;
            };
            let pixels = u64::from(w) * u64::from(h);
            if is_banner_dimensions(w, h) {
                if best_banner.as_ref().is_none_or(|old| pixels > old.0) {
                    best_banner = Some((pixels, bytes));
                }
            } else if best_normal.as_ref().is_none_or(|old| pixels > old.0) {
                best_normal = Some((pixels, bytes));
            }
        }
        if let Some((_, bytes)) = best_normal {
            return Some(Ok(normalize_pdf_cover_bytes(bytes)));
        }
        if fallback_banner.is_none() {
            fallback_banner = best_banner;
        }
    }
    Some(Ok(
        fallback_banner.and_then(|(_, b)| normalize_pdf_cover_bytes(b))
    ))
}

pub(crate) fn fast_cover(file: &mut File, size: u64) -> Option<AppResult<Option<Vec<u8>>>> {
    if size <= FAST_PDF_THRESHOLD_BYTES {
        return None;
    }
    cover_file_seek(file, size)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::DynamicImage;
    use lopdf::{dictionary, Document, Object, Stream};

    fn make_jpeg(w: u32, h: u32) -> Vec<u8> {
        let img = DynamicImage::new_rgb8(w, h);
        let mut bytes = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 85)
            .encode(img.as_bytes(), w, h, image::ExtendedColorType::Rgb8)
            .unwrap();
        bytes
    }

    #[test]
    fn fast_pdf_indexes_compressed_xref_and_objstm() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("compressed.pdf");

        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();
        for _ in 0..3 {
            let content_id = doc.add_object(Stream::new(dictionary! {}, b"".to_vec()));
            let page_id = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 600.into(), 900.into()],
                "Contents" => content_id,
            });
            kids.push(Object::Reference(page_id));
        }
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => 3,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);
        doc.save_with_options(
            &mut File::create(&path).unwrap(),
            lopdf::SaveOptions::builder()
                .use_object_streams(true)
                .build(),
        )
        .unwrap();

        let size = std::fs::metadata(&path).unwrap().len();
        let mut file = File::open(&path).unwrap();
        assert_eq!(index_file_seek(&mut file, size).unwrap().unwrap(), 3);
    }

    #[test]
    fn fast_pdf_skips_leading_banner_and_crops_tall_webtoon_cover() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("webtoon.pdf");

        let banner_jpg = make_jpeg(675, 40);
        let tall_jpg = make_jpeg(400, 1800);

        let mut doc = Document::with_version("1.4");
        let pages_id = doc.new_object_id();

        let im0 = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => 675,
                "Height" => 40,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            banner_jpg,
        ));
        let p0 = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 506.into(), 30.into()],
            "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => im0 } },
        });

        let im1 = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => 400,
                "Height" => 1800,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            tall_jpg,
        ));
        let p1 = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 400.into(), 1800.into()],
            "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => im1 } },
        });

        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![p0.into(), p1.into()],
                "Count" => 2,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);
        doc.save(&path).unwrap();

        let size = std::fs::metadata(&path).unwrap().len();
        let mut file = File::open(&path).unwrap();
        assert_eq!(index_file_seek(&mut file, size).unwrap().unwrap(), 2);
        let cover_bytes = cover_file_seek(&mut file, size).unwrap().unwrap().unwrap();
        let (cw, ch) = crate::comic_reader::image_dimensions(&cover_bytes).unwrap();
        assert_eq!((cw, ch), (400, 600));
    }
}
