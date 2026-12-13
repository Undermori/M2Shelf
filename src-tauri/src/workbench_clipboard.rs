//! Native Windows clipboard bitmap export (CF_DIB) for verified workbench images.
//! Zero filesystem writes and zero new crate dependencies.
use crate::db::AppResult;
use image::DynamicImage;

const MAX_CLIPBOARD_DIM: u32 = 16384;
const MAX_CLIPBOARD_BYTES: usize = 128 * 1024 * 1024;

pub(crate) fn encode_dib_v3(img: &DynamicImage) -> AppResult<Vec<u8>> {
    let width = img.width();
    let height = img.height();
    if width == 0 || height == 0 || width > MAX_CLIPBOARD_DIM || height > MAX_CLIPBOARD_DIM {
        return Err("WORKSPACE_LIMIT".into());
    }
    let pixel_bytes = (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or("WORKSPACE_LIMIT")?;
    if pixel_bytes > MAX_CLIPBOARD_BYTES {
        return Err("WORKSPACE_LIMIT".into());
    }

    let rgba = img.to_rgba8();
    let mut out = Vec::with_capacity(40 + pixel_bytes);
    // BITMAPINFOHEADER (40 bytes)
    out.extend_from_slice(&40u32.to_le_bytes()); // biSize
    out.extend_from_slice(&(width as i32).to_le_bytes()); // biWidth
    out.extend_from_slice(&(height as i32).to_le_bytes()); // biHeight (positive = bottom-up)
    out.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
    out.extend_from_slice(&32u16.to_le_bytes()); // biBitCount
    out.extend_from_slice(&0u32.to_le_bytes()); // biCompression = BI_RGB
    out.extend_from_slice(&(pixel_bytes as u32).to_le_bytes()); // biSizeImage
    out.extend_from_slice(&0i32.to_le_bytes()); // biXPelsPerMeter
    out.extend_from_slice(&0i32.to_le_bytes()); // biYPelsPerMeter
    out.extend_from_slice(&0u32.to_le_bytes()); // biClrUsed
    out.extend_from_slice(&0u32.to_le_bytes()); // biClrImportant

    // Bottom-up BGRA rows
    for y in (0..height).rev() {
        for x in 0..width {
            let p = rgba.get_pixel(x, y).0;
            out.push(p[2]); // B
            out.push(p[1]); // G
            out.push(p[0]); // R
            out.push(p[3]); // A
        }
    }
    Ok(out)
}

#[cfg(windows)]
pub(crate) fn copy_image(img: &DynamicImage) -> AppResult<()> {
    use std::{ffi::c_void, ptr, thread, time::Duration};

    const CF_DIB: u32 = 8;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd_new_owner: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(u_format: u32, h_mem: *mut c_void) -> *mut c_void;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> *mut c_void;
        fn GlobalLock(h_mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(h_mem: *mut c_void) -> i32;
        fn GlobalFree(h_mem: *mut c_void) -> *mut c_void;
    }

    let dib = encode_dib_v3(img)?;

    unsafe {
        let mut opened = false;
        for _ in 0..6 {
            if OpenClipboard(ptr::null_mut()) != 0 {
                opened = true;
                break;
            }
            thread::sleep(Duration::from_millis(15));
        }
        if !opened {
            return Err("WORKSPACE_OPEN_FAILED".into());
        }

        let result = (|| -> AppResult<()> {
            if EmptyClipboard() == 0 {
                return Err("WORKSPACE_OPEN_FAILED".into());
            }
            let hglobal = GlobalAlloc(GMEM_MOVEABLE, dib.len());
            if hglobal.is_null() {
                return Err("WORKSPACE_LIMIT".into());
            }
            let locked = GlobalLock(hglobal);
            if locked.is_null() {
                GlobalFree(hglobal);
                return Err("WORKSPACE_OPEN_FAILED".into());
            }
            ptr::copy_nonoverlapping(dib.as_ptr(), locked.cast::<u8>(), dib.len());
            GlobalUnlock(hglobal);
            if SetClipboardData(CF_DIB, hglobal).is_null() {
                GlobalFree(hglobal);
                return Err("WORKSPACE_OPEN_FAILED".into());
            }
            Ok(())
        })();
        CloseClipboard();
        result
    }
}

#[cfg(not(windows))]
pub(crate) fn copy_image(_img: &DynamicImage) -> AppResult<()> {
    Err("WORKSPACE_OPEN_FAILED".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    #[test]
    fn encodes_valid_bottom_up_dib_v3_header_and_pixels() {
        let mut img = RgbaImage::new(2, 2);
        img.put_pixel(0, 0, Rgba([10, 20, 30, 255])); // top-left
        img.put_pixel(1, 1, Rgba([161, 52, 54, 255])); // bottom-right
        let dib = encode_dib_v3(&DynamicImage::ImageRgba8(img)).unwrap();
        assert_eq!(dib.len(), 40 + 16);
        assert_eq!(u32::from_le_bytes(dib[0..4].try_into().unwrap()), 40);
        assert_eq!(i32::from_le_bytes(dib[4..8].try_into().unwrap()), 2);
        assert_eq!(i32::from_le_bytes(dib[8..12].try_into().unwrap()), 2);
        assert_eq!(u16::from_le_bytes(dib[14..16].try_into().unwrap()), 32);
        // First row in DIB is bottom row (y = 1), second pixel (x = 1) is BGRA [54, 52, 161, 255]
        assert_eq!(&dib[44..48], &[54, 52, 161, 255]);
        // Second row in DIB is top row (y = 0), first pixel (x = 0) is BGRA [30, 20, 10, 255]
        assert_eq!(&dib[48..52], &[30, 20, 10, 255]);
    }
}
