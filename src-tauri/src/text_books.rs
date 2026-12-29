//! Plain-text books. Stable byte segments keep bookmarks independent of typography.
use crate::{
    comics::{BookNavigation, IndexedPage, MAX_PAGES},
    db::AppResult,
    ebooks::EpubBlock,
};
use encoding_rs::{Encoding, GB18030, UTF_16BE, UTF_16LE, UTF_8};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    sync::OnceLock,
};

pub const MAX_TEXT_BYTES: u64 = 32 * 1024 * 1024;
const SEGMENT_BYTES: usize = 8192;
const MAX_TXT_CHAPTERS: usize = 2000;
pub const TXT_BLOCK_FRAGMENT_PREFIX: &str = "txt-block-";

pub fn is_chapter_heading(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return false;
    }
    let char_count = trimmed.chars().count();
    if char_count > 80 {
        return false;
    }
    if trimmed.ends_with(['。', '，', '；', ';', ',', '”', '」', '』']) {
        return false;
    }
    static CN_CHAPTER: OnceLock<Regex> = OnceLock::new();
    static SPECIAL_CHAPTER: OnceLock<Regex> = OnceLock::new();
    static EN_CHAPTER: OnceLock<Regex> = OnceLock::new();
    static JP_NUM_CHAPTER: OnceLock<Regex> = OnceLock::new();
    let cn = CN_CHAPTER.get_or_init(|| {
        Regex::new(r"^第\s*[0-9０-９一二三四五六七八九十百千万两兩〇零]+\s*[章节回卷部篇话話節节集册冊](?:$|[\s:：·\-—、\)）\]】].*)")
            .expect("cn chapter regex")
    });
    if cn.is_match(trimmed) {
        return true;
    }
    let special = SPECIAL_CHAPTER.get_or_init(|| {
        Regex::new(r"^(?:序章|序幕|楔子|引子|前言|后记|後記|尾声|尾聲|终章|終章|番外|外传|外傳|幕间|幕間|间章|間章|プロローグ|エピローグ|あとがき|前書き)(?:$|[\s:：·\-—0-9０-９一二三四五六七八九十].*)")
            .expect("special chapter regex")
    });
    if special.is_match(trimmed) {
        return true;
    }
    let en = EN_CHAPTER.get_or_init(|| {
        Regex::new(r"(?i)^(?:chapter|part|volume|book|prologue|epilogue|interlude|appendix)(?:$|\s+[0-9ivx]+(?:$|[\s:：.\-—].*)|[:：\-—].*)")
            .expect("en chapter regex")
    });
    if en.is_match(trimmed) {
        return true;
    }
    let jp = JP_NUM_CHAPTER.get_or_init(|| {
        Regex::new(r"^(?:[0-9０-９]{1,4}\s*話)(?:$|[\s:：·\-—].*)").expect("jp chapter regex")
    });
    jp.is_match(trimmed)
}

/// Extract virtual chapter TOC from an already-validated TXT handle without modifying stable segments.
pub fn navigation(file: &mut File, indexed: &[(i64, String)]) -> AppResult<Vec<BookNavigation>> {
    let size = file.metadata().map_err(|_| "COMIC_READ_FAILED")?.len();
    if size > MAX_TEXT_BYTES {
        return Err("COMIC_PAGE_LIMIT".into());
    }
    let mut chapters = Vec::new();
    for (page_index, locator) in indexed {
        if chapters.len() >= MAX_TXT_CHAPTERS {
            break;
        }
        let blocks = read(file, locator, size)?;
        for (block_index, block) in blocks.iter().enumerate() {
            if chapters.len() >= MAX_TXT_CHAPTERS {
                break;
            }
            if let EpubBlock::Text { text, .. } = block {
                if is_chapter_heading(text) {
                    chapters.push(BookNavigation {
                        page_index: *page_index,
                        title: text.trim().to_owned(),
                        fragment: Some(format!("{TXT_BLOCK_FRAGMENT_PREFIX}{block_index}")),
                    });
                }
            }
        }
    }
    Ok(chapters)
}
fn codec(name: &str) -> AppResult<&'static Encoding> {
    match name {
        "UTF-8" => Ok(UTF_8),
        "UTF-16LE" => Ok(UTF_16LE),
        "UTF-16BE" => Ok(UTF_16BE),
        "GB18030" => Ok(GB18030),
        _ => Err("COMIC_DOCUMENT_INVALID".into()),
    }
}
fn decode(bytes: &[u8], name: &str) -> AppResult<String> {
    codec(name)?
        .decode_without_bom_handling_and_without_replacement(bytes)
        .map(|value| value.into_owned())
        .ok_or_else(|| "COMIC_DOCUMENT_INVALID".into())
}
#[cfg(test)]
pub fn index(path: &std::path::Path) -> AppResult<Vec<IndexedPage>> {
    let file = File::open(path).map_err(|_| "COMIC_READ_FAILED")?;
    index_file(file)
}
pub fn index_file(file: File) -> AppResult<Vec<IndexedPage>> {
    if file.metadata().map_err(|_| "COMIC_READ_FAILED")?.len() > MAX_TEXT_BYTES {
        return Err("COMIC_PAGE_LIMIT".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_TEXT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "COMIC_READ_FAILED")?;
    if bytes.len() as u64 > MAX_TEXT_BYTES {
        return Err("COMIC_PAGE_LIMIT".into());
    }
    let (name, bom) = if bytes.starts_with(&[0xff, 0xfe]) {
        ("UTF-16LE", 2)
    } else if bytes.starts_with(&[0xfe, 0xff]) {
        ("UTF-16BE", 2)
    } else if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        ("UTF-8", 3)
    } else if std::str::from_utf8(&bytes).is_ok() {
        ("UTF-8", 0)
    } else {
        ("GB18030", 0)
    };
    let text = decode(&bytes[bom..], name)?;
    if text.trim().is_empty() {
        return Err("COMIC_NO_PAGES".into());
    }
    if text.contains('\0') {
        return Err("COMIC_DOCUMENT_INVALID".into());
    }
    let mut pages = Vec::new();
    let mut start = bom;
    while start < bytes.len() {
        let mut end = (start + SEGMENT_BYTES).min(bytes.len());
        // At most four bytes need backing off to preserve an encoded character.
        while end > start && decode(&bytes[start..end], name).is_err() {
            end -= 1;
        }
        if end == start || pages.len() >= MAX_PAGES {
            return Err("COMIC_PAGE_LIMIT".into());
        }
        let digest = format!("{:x}", Sha256::digest(&bytes[start..end]));
        pages.push(IndexedPage {
            name: format!("{}.txt", pages.len() + 1),
            locator: format!("{name}:{start}:{}:{digest}", end - start),
            size: (end - start) as u64,
            modified: String::new(),
            crc: None,
        });
        start = end;
    }
    Ok(pages)
}
pub fn read(file: &mut File, locator: &str, size: u64) -> AppResult<Vec<EpubBlock>> {
    let parts = locator.split(':').collect::<Vec<_>>();
    if parts.len() != 4 || size > MAX_TEXT_BYTES {
        return Err("COMIC_PAGE_LIMIT".into());
    }
    let begin = parts[1].parse::<u64>().map_err(|_| "COMIC_PAGE_CHANGED")?;
    let length = parts[2].parse::<u64>().map_err(|_| "COMIC_PAGE_CHANGED")?;
    if length == 0
        || length > SEGMENT_BYTES as u64
        || begin.checked_add(length).is_none_or(|end| end > size)
    {
        return Err("COMIC_PAGE_LIMIT".into());
    }
    file.seek(SeekFrom::Start(begin))
        .map_err(|_| "COMIC_READ_FAILED")?;
    let mut bytes = vec![0; length as usize];
    file.read_exact(&mut bytes)
        .map_err(|_| "COMIC_PAGE_CHANGED")?;
    if format!("{:x}", Sha256::digest(&bytes)) != parts[3] {
        return Err("COMIC_PAGE_CHANGED".into());
    }
    Ok(decode(&bytes, parts[0])?
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(|line| EpubBlock::Text {
            text: line.to_owned(),
            tag: "p".into(),
            runs: Vec::new(),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encodings_segments_and_hashes_are_bounded_and_lossless() {
        let temp = tempfile::tempdir().unwrap();
        let text = "中文小说与标点，<script>只是文本</script>。\n".repeat(1000);
        for (name, bytes) in [
            ("UTF-8", text.as_bytes().to_vec()),
            ("GB18030", GB18030.encode(&text).0.into_owned()),
            (
                "UTF-16LE",
                [
                    vec![0xff, 0xfe],
                    text.encode_utf16().flat_map(u16::to_le_bytes).collect(),
                ]
                .concat(),
            ),
            (
                "UTF-16BE",
                [
                    vec![0xfe, 0xff],
                    text.encode_utf16().flat_map(u16::to_be_bytes).collect(),
                ]
                .concat(),
            ),
        ] {
            let path = temp.path().join(format!("{name}.txt"));
            std::fs::write(&path, &bytes).unwrap();
            let pages = index(&path).unwrap();
            assert!(pages.len() > 1);
            let mut restored = String::new();
            for page in pages {
                assert!(page.locator.starts_with(name));
                let blocks = read(
                    &mut File::open(&path).unwrap(),
                    &page.locator,
                    bytes.len() as u64,
                )
                .unwrap();
                let lines = blocks
                    .into_iter()
                    .map(|b| match b {
                        EpubBlock::Text { text, .. } => text,
                        _ => panic!(),
                    })
                    .collect::<Vec<_>>();
                restored.push_str(&lines.join("\n"));
                let bad = page
                    .locator
                    .replace(page.locator.rsplit(':').next().unwrap(), "bad");
                assert!(read(&mut File::open(&path).unwrap(), &bad, bytes.len() as u64).is_err());
            }
            assert_eq!(restored, text);
        }
    }

    #[test]
    fn extracts_virtual_chapter_navigation_for_chinese_english_and_japanese_headings() {
        let temp = tempfile::tempdir().unwrap();
        let body = [
            "序章 启程",
            "清晨的雾气还没有散去。",
            "第一章 遇见的起点",
            "正文第一段内容，这是一个很普通的句子。",
            "Chapter 2 The Turning Point",
            "More prose here.",
            "第03話 夜の終わりに",
            "最后的段落。",
        ]
        .join("\n");
        let path = temp.path().join("novel.txt");
        std::fs::write(&path, &body).unwrap();
        let pages = index(&path).unwrap();
        let indexed: Vec<(i64, String)> = pages
            .iter()
            .enumerate()
            .map(|(i, p)| (i as i64, p.locator.clone()))
            .collect();
        let nav = navigation(&mut File::open(&path).unwrap(), &indexed).unwrap();
        let titles: Vec<&str> = nav.iter().map(|item| item.title.as_str()).collect();
        assert_eq!(
            titles,
            vec![
                "序章 启程",
                "第一章 遇见的起点",
                "Chapter 2 The Turning Point",
                "第03話 夜の終わりに",
            ]
        );
        assert_eq!(nav[0].fragment.as_deref(), Some("txt-block-0"));
        assert_eq!(nav[1].fragment.as_deref(), Some("txt-block-2"));
    }
}
