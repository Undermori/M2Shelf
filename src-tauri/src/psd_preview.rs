//! Read-only, bounded PSD/PSB thumbnail and composite preview extractor.
//! Uses zero external decoder processes and zero third-party crates beyond `image`.
use crate::db::AppResult;
use image::{DynamicImage, GrayImage, ImageBuffer, Rgb, RgbImage, Rgba, RgbaImage};
use serde::Serialize;
use std::{
    fs::File,
    io::{Cursor, Read, Seek, SeekFrom},
};

const MAX_RESOURCE_SECTION_BYTES: u64 = 32 * 1024 * 1024;
const MAX_EMBEDDED_THUMB_BYTES: usize = 8 * 1024 * 1024;
const MAX_COMPOSITE_FILE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_COMPOSITE_DIM: u32 = 8192;
const MAX_COMPOSITE_PIXELS: u64 = 36_000_000;
const MAX_DECODED_BYTES: u64 = 96 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PsdInfo {
    pub is_psb: bool,
    pub width: u32,
    pub height: u32,
    pub channels: u16,
    pub depth: u16,
    pub color_mode: String,
}

#[derive(Debug, Clone)]
struct PsdHeader {
    version: u16,
    channels: u16,
    height: u32,
    width: u32,
    depth: u16,
    color_mode: u16,
}

fn color_mode_name(code: u16) -> &'static str {
    match code {
        0 => "Bitmap",
        1 => "Grayscale",
        2 => "Indexed",
        3 => "RGB",
        4 => "CMYK",
        7 => "Multichannel",
        8 => "Duotone",
        9 => "Lab",
        _ => "Unknown",
    }
}

fn read_exact_checked(file: &mut File, buf: &mut [u8]) -> AppResult<()> {
    file.read_exact(buf).map_err(|_| "WORKSPACE_FORMAT".into())
}

fn read_u16_be(file: &mut File) -> AppResult<u16> {
    let mut b = [0u8; 2];
    read_exact_checked(file, &mut b)?;
    Ok(u16::from_be_bytes(b))
}

fn read_u32_be(file: &mut File) -> AppResult<u32> {
    let mut b = [0u8; 4];
    read_exact_checked(file, &mut b)?;
    Ok(u32::from_be_bytes(b))
}

fn read_u64_be(file: &mut File) -> AppResult<u64> {
    let mut b = [0u8; 8];
    read_exact_checked(file, &mut b)?;
    Ok(u64::from_be_bytes(b))
}

fn parse_header(file: &mut File) -> AppResult<PsdHeader> {
    file.seek(SeekFrom::Start(0))
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    let mut raw = [0u8; 26];
    read_exact_checked(file, &mut raw)?;
    if &raw[0..4] != b"8BPS" {
        return Err("WORKSPACE_FORMAT".into());
    }
    let version = u16::from_be_bytes([raw[4], raw[5]]);
    if version != 1 && version != 2 {
        return Err("WORKSPACE_FORMAT".into());
    }
    let channels = u16::from_be_bytes([raw[12], raw[13]]);
    let height = u32::from_be_bytes([raw[14], raw[15], raw[16], raw[17]]);
    let width = u32::from_be_bytes([raw[18], raw[19], raw[20], raw[21]]);
    let depth = u16::from_be_bytes([raw[22], raw[23]]);
    let color_mode = u16::from_be_bytes([raw[24], raw[25]]);
    if channels == 0
        || channels > 56
        || width == 0
        || height == 0
        || width > 300_000
        || height > 300_000
        || !matches!(depth, 1 | 8 | 16 | 32)
    {
        return Err("WORKSPACE_FORMAT".into());
    }
    Ok(PsdHeader {
        version,
        channels,
        height,
        width,
        depth,
        color_mode,
    })
}

pub(crate) fn inspect(file: &mut File) -> AppResult<PsdInfo> {
    let header = parse_header(file)?;
    Ok(PsdInfo {
        is_psb: header.version == 2,
        width: header.width,
        height: header.height,
        channels: header.channels,
        depth: header.depth,
        color_mode: color_mode_name(header.color_mode).into(),
    })
}

fn decode_jpeg_bounded(bytes: &[u8]) -> AppResult<DynamicImage> {
    if bytes.len() < 4 || bytes.len() > MAX_EMBEDDED_THUMB_BYTES {
        return Err("WORKSPACE_FORMAT".into());
    }
    let mut reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "WORKSPACE_FORMAT")?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(MAX_DECODED_BYTES);
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    reader.limits(limits);
    reader.decode().map_err(|_| "WORKSPACE_FORMAT".into())
}

fn extract_embedded_thumbnail(file: &mut File, file_len: u64) -> AppResult<Option<DynamicImage>> {
    // Expect cursor positioned at start of Image Resources Section (after Color Mode Data).
    let section_len = u64::from(read_u32_be(file)?);
    let section_start = file
        .stream_position()
        .map_err(|_| "WORKSPACE_READ_FAILED")?;
    let section_end = section_start
        .checked_add(section_len)
        .ok_or("WORKSPACE_FORMAT")?;
    if section_end > file_len {
        return Err("WORKSPACE_FORMAT".into());
    }
    let scan_limit = section_start.saturating_add(section_len.min(MAX_RESOURCE_SECTION_BYTES));
    let mut blocks = 0usize;
    let mut found_rgb: Option<Vec<u8>> = None;
    let mut found_bgr: Option<Vec<u8>> = None;

    while blocks < 4096 {
        let pos = file
            .stream_position()
            .map_err(|_| "WORKSPACE_READ_FAILED")?;
        if pos + 12 > scan_limit {
            break;
        }
        blocks += 1;
        let mut sig = [0u8; 4];
        read_exact_checked(file, &mut sig)?;
        if &sig != b"8BIM" && &sig != b"MeSa" {
            break;
        }
        let resource_id = read_u16_be(file)?;
        let mut name_len_buf = [0u8; 1];
        read_exact_checked(file, &mut name_len_buf)?;
        let name_len = usize::from(name_len_buf[0]);
        // Pascal string padded so (1 + name_len) is even.
        let padded_name_skip = if name_len % 2 == 0 {
            name_len + 1
        } else {
            name_len
        };
        let after_name = file
            .seek(SeekFrom::Current(padded_name_skip as i64))
            .map_err(|_| "WORKSPACE_FORMAT")?;
        if after_name + 4 > section_end {
            break;
        }
        let data_len = u64::from(read_u32_be(file)?);
        let data_start = file
            .stream_position()
            .map_err(|_| "WORKSPACE_READ_FAILED")?;
        let padded_len = data_len
            .checked_add(data_len & 1)
            .ok_or("WORKSPACE_FORMAT")?;
        let next_pos = data_start
            .checked_add(padded_len)
            .ok_or("WORKSPACE_FORMAT")?;
        if next_pos > section_end {
            break;
        }
        if matches!(resource_id, 1036 | 1033)
            && data_len > 28
            && data_len <= (MAX_EMBEDDED_THUMB_BYTES as u64 + 28)
        {
            let mut thumb_header = [0u8; 28];
            read_exact_checked(file, &mut thumb_header)?;
            let format = u32::from_be_bytes([
                thumb_header[0],
                thumb_header[1],
                thumb_header[2],
                thumb_header[3],
            ]);
            if format == 1 {
                let jpeg_len = (data_len - 28) as usize;
                let mut jpeg = vec![0u8; jpeg_len];
                read_exact_checked(file, &mut jpeg)?;
                if resource_id == 1036 {
                    found_rgb = Some(jpeg);
                } else if found_bgr.is_none() {
                    found_bgr = Some(jpeg);
                }
            }
        }
        file.seek(SeekFrom::Start(next_pos))
            .map_err(|_| "WORKSPACE_FORMAT")?;
        if found_rgb.is_some() {
            break;
        }
    }

    // Advance cleanly to the exact end of Image Resources Section for optional composite fallback.
    file.seek(SeekFrom::Start(section_end))
        .map_err(|_| "WORKSPACE_FORMAT")?;

    if let Some(jpeg) = found_rgb {
        if let Ok(img) = decode_jpeg_bounded(&jpeg) {
            return Ok(Some(img));
        }
    }
    if let Some(jpeg) = found_bgr {
        if let Ok(img) = decode_jpeg_bounded(&jpeg) {
            let mut rgb = img.to_rgb8();
            for pixel in rgb.pixels_mut() {
                pixel.0.swap(0, 2);
            }
            return Ok(Some(DynamicImage::ImageRgb8(rgb)));
        }
    }
    Ok(None)
}

fn decode_packbits_row(src: &[u8], out: &mut [u8]) -> AppResult<()> {
    let mut i = 0usize;
    let mut o = 0usize;
    while i < src.len() && o < out.len() {
        let n = src[i] as i8;
        i += 1;
        if n >= 0 {
            let count = (n as usize) + 1;
            if i + count > src.len() || o + count > out.len() {
                return Err("WORKSPACE_FORMAT".into());
            }
            out[o..o + count].copy_from_slice(&src[i..i + count]);
            i += count;
            o += count;
        } else if n != -128 {
            let count = (1 - i32::from(n)) as usize;
            if i >= src.len() || o + count > out.len() {
                return Err("WORKSPACE_FORMAT".into());
            }
            let val = src[i];
            i += 1;
            out[o..o + count].fill(val);
            o += count;
        }
    }
    if o != out.len() {
        return Err("WORKSPACE_FORMAT".into());
    }
    Ok(())
}

fn extract_composite_image(
    file: &mut File,
    header: &PsdHeader,
    file_len: u64,
) -> AppResult<Option<DynamicImage>> {
    if file_len > MAX_COMPOSITE_FILE_BYTES
        || header.depth != 8
        || header.width > MAX_COMPOSITE_DIM
        || header.height > MAX_COMPOSITE_DIM
        || u64::from(header.width) * u64::from(header.height) > MAX_COMPOSITE_PIXELS
        || !matches!(header.color_mode, 1 | 3 | 4)
    {
        return Ok(None);
    }
    let layer_len = if header.version == 2 {
        read_u64_be(file)?
    } else {
        u64::from(read_u32_be(file)?)
    };
    let after_layers = file
        .stream_position()
        .map_err(|_| "WORKSPACE_READ_FAILED")?
        .checked_add(layer_len)
        .ok_or("WORKSPACE_FORMAT")?;
    if after_layers + 2 > file_len {
        return Ok(None);
    }
    file.seek(SeekFrom::Start(after_layers))
        .map_err(|_| "WORKSPACE_FORMAT")?;

    let compression = read_u16_be(file)?;
    if compression != 0 && compression != 1 {
        return Ok(None);
    }

    let needed_channels: usize = match header.color_mode {
        1 => {
            if header.channels >= 2 {
                2
            } else {
                1
            }
        }
        3 => {
            if header.channels >= 4 {
                4
            } else if header.channels >= 3 {
                3
            } else {
                return Ok(None);
            }
        }
        4 if header.channels >= 4 => 4,
        _ => return Ok(None),
    };
    let w = header.width as usize;
    let h = header.height as usize;
    let plane_size = w.checked_mul(h).ok_or("WORKSPACE_LIMIT")?;
    let total_plane_bytes = plane_size
        .checked_mul(needed_channels)
        .ok_or("WORKSPACE_LIMIT")?;
    if total_plane_bytes as u64 > MAX_DECODED_BYTES {
        return Ok(None);
    }

    let mut planes = vec![vec![0u8; plane_size]; needed_channels];

    if compression == 0 {
        for plane in &mut planes {
            if file.read_exact(plane).is_err() {
                return Ok(None);
            }
        }
    } else {
        let total_rows = usize::from(header.channels)
            .checked_mul(h)
            .ok_or("WORKSPACE_LIMIT")?;
        if total_rows > 1_000_000 {
            return Ok(None);
        }
        let mut row_counts = Vec::with_capacity(total_rows);
        if header.version == 2 {
            for _ in 0..total_rows {
                row_counts.push(read_u32_be(file)? as usize);
            }
        } else {
            for _ in 0..total_rows {
                row_counts.push(usize::from(read_u16_be(file)?));
            }
        }
        let mut row_buf = Vec::new();
        for (ch, plane) in planes.iter_mut().enumerate() {
            for row in 0..h {
                let packed_len = row_counts[ch * h + row];
                if packed_len > w * 2 + 128 {
                    return Ok(None);
                }
                row_buf.resize(packed_len, 0);
                if file.read_exact(&mut row_buf).is_err() {
                    return Ok(None);
                }
                if decode_packbits_row(&row_buf, &mut plane[row * w..(row + 1) * w]).is_err() {
                    return Ok(None);
                }
            }
        }
    }

    let img = match header.color_mode {
        1 => {
            if needed_channels == 2 {
                let mut out = RgbaImage::new(header.width, header.height);
                for (idx, p) in out.pixels_mut().enumerate() {
                    let g = planes[0][idx];
                    *p = Rgba([g, g, g, planes[1][idx]]);
                }
                DynamicImage::ImageRgba8(out)
            } else {
                let out = GrayImage::from_raw(header.width, header.height, planes.remove(0))
                    .ok_or("WORKSPACE_FORMAT")?;
                DynamicImage::ImageLuma8(out)
            }
        }
        3 => {
            if needed_channels == 4 {
                let mut out = RgbaImage::new(header.width, header.height);
                for (idx, p) in out.pixels_mut().enumerate() {
                    *p = Rgba([
                        planes[0][idx],
                        planes[1][idx],
                        planes[2][idx],
                        planes[3][idx],
                    ]);
                }
                DynamicImage::ImageRgba8(out)
            } else {
                let mut out = RgbImage::new(header.width, header.height);
                for (idx, p) in out.pixels_mut().enumerate() {
                    *p = Rgb([planes[0][idx], planes[1][idx], planes[2][idx]]);
                }
                DynamicImage::ImageRgb8(out)
            }
        }
        4 => {
            // PSD stores CMYK channels inverted (0 = 100% ink, 255 = 0% ink).
            let mut out: RgbImage = ImageBuffer::new(header.width, header.height);
            for (idx, p) in out.pixels_mut().enumerate() {
                let c = f32::from(planes[0][idx]) / 255.0;
                let m = f32::from(planes[1][idx]) / 255.0;
                let y = f32::from(planes[2][idx]) / 255.0;
                let k = f32::from(planes[3][idx]) / 255.0;
                let r = (c * k * 255.0).round().clamp(0.0, 255.0) as u8;
                let g = (m * k * 255.0).round().clamp(0.0, 255.0) as u8;
                let b = (y * k * 255.0).round().clamp(0.0, 255.0) as u8;
                *p = Rgb([r, g, b]);
            }
            DynamicImage::ImageRgb8(out)
        }
        _ => return Ok(None),
    };
    Ok(Some(img))
}

/// Decodes a PSD/PSB file into a preview image.
/// When `prefer_high_res` is false (grid thumbnail), embedded JPEG resource 1036/1033 is returned
/// immediately in milliseconds without reading the rest of a huge PSD/PSB.
/// When `prefer_high_res` is true (QuickLook / cover selection), composite merged data is
/// preferred when within bounded size/dimension limits, falling back to embedded thumbnail.
pub(crate) fn decode_preview(
    file: &mut File,
    file_len: u64,
    prefer_high_res: bool,
) -> AppResult<(DynamicImage, PsdInfo)> {
    let header = parse_header(file)?;
    let info = PsdInfo {
        is_psb: header.version == 2,
        width: header.width,
        height: header.height,
        channels: header.channels,
        depth: header.depth,
        color_mode: color_mode_name(header.color_mode).into(),
    };
    let color_data_len = u64::from(read_u32_be(file)?);
    if color_data_len > 64 * 1024 * 1024 {
        return Err("WORKSPACE_FORMAT".into());
    }
    let after_color = file
        .stream_position()
        .map_err(|_| "WORKSPACE_READ_FAILED")?
        .checked_add(color_data_len)
        .ok_or("WORKSPACE_FORMAT")?;
    if after_color + 4 > file_len {
        return Err("WORKSPACE_FORMAT".into());
    }
    file.seek(SeekFrom::Start(after_color))
        .map_err(|_| "WORKSPACE_FORMAT")?;

    let embedded = extract_embedded_thumbnail(file, file_len)?;
    if !prefer_high_res {
        if let Some(img) = embedded {
            return Ok((img, info));
        }
        if let Some(img) = extract_composite_image(file, &header, file_len)? {
            return Ok((img, info));
        }
        return Err("WORKSPACE_FORMAT".into());
    }

    if let Ok(Some(composite)) = extract_composite_image(file, &header, file_len) {
        return Ok((composite, info));
    }
    if let Some(img) = embedded {
        return Ok((img, info));
    }
    Err("WORKSPACE_FORMAT".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::jpeg::JpegEncoder;
    use std::io::Write;

    fn build_synthetic_psd(with_embedded_thumb: bool, with_raw_composite: bool) -> Vec<u8> {
        let mut out = Vec::new();
        // Header: 8BPS, v1, 6 zero, 3 channels, 4x4, 8-bit, RGB (3)
        out.extend_from_slice(b"8BPS");
        out.extend_from_slice(&1u16.to_be_bytes());
        out.extend_from_slice(&[0u8; 6]);
        out.extend_from_slice(&3u16.to_be_bytes());
        out.extend_from_slice(&4u32.to_be_bytes());
        out.extend_from_slice(&4u32.to_be_bytes());
        out.extend_from_slice(&8u16.to_be_bytes());
        out.extend_from_slice(&3u16.to_be_bytes());
        // Color Mode Data len = 0
        out.extend_from_slice(&0u32.to_be_bytes());
        // Image Resources Section
        if with_embedded_thumb {
            let mut jpeg = Vec::new();
            let thumb = RgbImage::from_pixel(2, 2, Rgb([200, 40, 50]));
            JpegEncoder::new_with_quality(&mut jpeg, 90)
                .encode_image(&thumb)
                .unwrap();
            let mut block_data = Vec::new();
            block_data.extend_from_slice(&1u32.to_be_bytes()); // format = JPEG
            block_data.extend_from_slice(&2u32.to_be_bytes()); // w
            block_data.extend_from_slice(&2u32.to_be_bytes()); // h
            block_data.extend_from_slice(&8u32.to_be_bytes()); // widthbytes
            block_data.extend_from_slice(&16u32.to_be_bytes()); // total_size
            block_data.extend_from_slice(&(jpeg.len() as u32).to_be_bytes());
            block_data.extend_from_slice(&24u16.to_be_bytes());
            block_data.extend_from_slice(&1u16.to_be_bytes());
            block_data.extend_from_slice(&jpeg);

            let mut section = Vec::new();
            section.extend_from_slice(b"8BIM");
            section.extend_from_slice(&1036u16.to_be_bytes());
            section.extend_from_slice(&[0u8, 0u8]); // empty pascal name + pad
            section.extend_from_slice(&(block_data.len() as u32).to_be_bytes());
            section.extend_from_slice(&block_data);
            if block_data.len() % 2 == 1 {
                section.push(0);
            }
            out.extend_from_slice(&(section.len() as u32).to_be_bytes());
            out.extend_from_slice(&section);
        } else {
            out.extend_from_slice(&0u32.to_be_bytes());
        }
        // Layer and Mask Information Section len = 0
        out.extend_from_slice(&0u32.to_be_bytes());
        // Image Data Section
        if with_raw_composite {
            out.extend_from_slice(&0u16.to_be_bytes()); // Raw compression
            out.extend_from_slice(&[161u8; 16]); // R
            out.extend_from_slice(&[52u8; 16]); // G
            out.extend_from_slice(&[54u8; 16]); // B
        }
        out
    }

    #[test]
    fn extracts_embedded_psd_thumbnail_and_composite_preview() {
        let dir = tempfile::tempdir().unwrap();
        let path_both = dir.path().join("both.psd");
        let bytes = build_synthetic_psd(true, true);
        std::fs::write(&path_both, &bytes).unwrap();

        let mut f = File::open(&path_both).unwrap();
        let (thumb, info) = decode_preview(&mut f, bytes.len() as u64, false).unwrap();
        assert_eq!(info.width, 4);
        assert_eq!(info.height, 4);
        assert_eq!(info.color_mode, "RGB");
        assert_eq!(thumb.width(), 2);

        let (full, _) = decode_preview(&mut f, bytes.len() as u64, true).unwrap();
        assert_eq!(full.width(), 4);
        assert_eq!(full.to_rgb8().get_pixel(0, 0).0, [161, 52, 54]);

        let path_comp = dir.path().join("comp_only.psd");
        let comp_bytes = build_synthetic_psd(false, true);
        let mut fc = File::create(&path_comp).unwrap();
        fc.write_all(&comp_bytes).unwrap();
        drop(fc);
        let mut f2 = File::open(&path_comp).unwrap();
        let (img2, _) = decode_preview(&mut f2, comp_bytes.len() as u64, false).unwrap();
        assert_eq!(img2.width(), 4);
    }

    #[test]
    fn rejects_invalid_psd_signature() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.psd");
        std::fs::write(&path, b"NOT_A_PSD_HEADER_1234567890").unwrap();
        let mut f = File::open(&path).unwrap();
        assert!(decode_preview(&mut f, 27, false).is_err());
    }
}
