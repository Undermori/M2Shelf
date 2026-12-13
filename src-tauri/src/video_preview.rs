//! Read-only Windows Shell video frame thumbnail extraction via IShellItemImageFactory.
//! Uses SIIGBF_THUMBNAILONLY so videos without an installed codec cleanly fail instead of
//! returning generic player icons. Runs on a fixed pool of STA worker threads with bounded queue
//! and failure cooldown so corrupt media never stalls the UI or leaks unbounded worker threads.

use crate::db::AppResult;
use image::{DynamicImage, RgbaImage};
use std::path::Path;

#[cfg(windows)]
const MAX_VIDEO_THUMB_CONCURRENCY: usize = 2;
#[cfg(windows)]
const MAX_VIDEO_THUMB_QUEUE: usize = 24;
#[cfg(windows)]
const VIDEO_THUMB_TIMEOUT_MS: u64 = 6_000;
#[cfg(windows)]
const VIDEO_COOLDOWN_SECS: u64 = 180;
#[cfg(windows)]
const MAX_COOLDOWN_ENTRIES: usize = 512;
const MAX_THUMB_DIM: u32 = 2048;

/// Convert Windows 32-bit BGRA top-down pixels to RGBA.
/// Some Windows video thumbnail handlers return opaque frames with A=0; if every pixel has A=0,
/// normalize alpha to 255 so the frame renders cleanly instead of appearing fully transparent.
pub(crate) fn bgra_to_rgba_image(width: u32, height: u32, bgra: &[u8]) -> AppResult<DynamicImage> {
    if width == 0 || height == 0 || width > MAX_THUMB_DIM || height > MAX_THUMB_DIM {
        return Err("WORKSPACE_FORMAT".into());
    }
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or("WORKSPACE_LIMIT")?;
    if bgra.len() < expected {
        return Err("WORKSPACE_FORMAT".into());
    }
    let slice = &bgra[..expected];
    let all_zero_alpha = slice.chunks_exact(4).all(|px| px[3] == 0);
    let mut rgba = Vec::with_capacity(expected);
    for px in slice.chunks_exact(4) {
        rgba.push(px[2]); // R
        rgba.push(px[1]); // G
        rgba.push(px[0]); // B
        rgba.push(if all_zero_alpha { 255 } else { px[3] }); // A
    }
    let img = RgbaImage::from_raw(width, height, rgba).ok_or("WORKSPACE_FORMAT")?;
    Ok(DynamicImage::ImageRgba8(img))
}

#[cfg(windows)]
mod cooldown {
    use std::{
        collections::HashMap,
        path::Path,
        sync::{Mutex, OnceLock},
        time::{Duration, Instant, SystemTime},
    };

    static FAILED: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();

    fn table() -> &'static Mutex<HashMap<String, Instant>> {
        FAILED.get_or_init(|| Mutex::new(HashMap::new()))
    }

    pub(crate) fn key_for_path(path: &Path) -> String {
        let mtime = std::fs::metadata(path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        format!("{}|{mtime}", path.to_string_lossy().to_lowercase())
    }

    pub(crate) fn is_active(key: &str) -> bool {
        let Ok(mut guard) = table().lock() else {
            return false;
        };
        let now = Instant::now();
        let ttl = Duration::from_secs(super::VIDEO_COOLDOWN_SECS);
        if let Some(&failed_at) = guard.get(key) {
            if now.duration_since(failed_at) < ttl {
                return true;
            }
            guard.remove(key);
        }
        false
    }

    pub(crate) fn record_failure(key: String) {
        let Ok(mut guard) = table().lock() else {
            return;
        };
        let now = Instant::now();
        let ttl = Duration::from_secs(super::VIDEO_COOLDOWN_SECS);
        guard.retain(|_, &mut ts| now.duration_since(ts) < ttl);
        if guard.len() >= super::MAX_COOLDOWN_ENTRIES {
            if let Some(oldest_key) = guard
                .iter()
                .min_by_key(|(_, ts)| *ts)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_key);
            }
        }
        guard.insert(key, now);
    }

    #[cfg(test)]
    pub(crate) fn clear_for_tests() {
        if let Ok(mut guard) = table().lock() {
            guard.clear();
        }
    }
}

#[cfg(windows)]
mod pool {
    use super::AppResult;
    use image::DynamicImage;
    use std::sync::{mpsc, Mutex, OnceLock};

    struct Job {
        wide_path: Vec<u16>,
        edge: i32,
        cooldown_key: String,
        tx: mpsc::Sender<AppResult<DynamicImage>>,
    }

    static SENDER: OnceLock<mpsc::SyncSender<Job>> = OnceLock::new();

    fn init_pool() -> mpsc::SyncSender<Job> {
        let (tx, rx) = mpsc::sync_channel::<Job>(super::MAX_VIDEO_THUMB_QUEUE);
        let shared_rx = std::sync::Arc::new(Mutex::new(rx));
        for index in 0..super::MAX_VIDEO_THUMB_CONCURRENCY {
            let worker_rx = shared_rx.clone();
            let _ = std::thread::Builder::new()
                .name(format!("m2shelf-video-thumb-{index}"))
                .spawn(move || loop {
                    let job = {
                        let Ok(guard) = worker_rx.lock() else {
                            break;
                        };
                        guard.recv()
                    };
                    let Ok(job) = job else {
                        break;
                    };
                    let result = super::extract_on_sta_thread(&job.wide_path, job.edge);
                    if result.is_err() {
                        super::cooldown::record_failure(job.cooldown_key);
                    }
                    let _ = job.tx.send(result);
                });
        }
        tx
    }

    pub(crate) fn submit(
        wide_path: Vec<u16>,
        edge: i32,
        cooldown_key: String,
    ) -> AppResult<mpsc::Receiver<AppResult<DynamicImage>>> {
        let sender = SENDER.get_or_init(init_pool);
        let (tx, rx) = mpsc::channel();
        sender
            .try_send(Job {
                wide_path,
                edge,
                cooldown_key,
                tx,
            })
            .map_err(|_| "WORKSPACE_LIMIT".to_string())?;
        Ok(rx)
    }
}

#[cfg(windows)]
pub fn extract_thumbnail(path: &Path, max_edge: u32) -> AppResult<DynamicImage> {
    use std::time::Duration;

    let cd_key = cooldown::key_for_path(path);
    if cooldown::is_active(&cd_key) {
        return Err("WORKSPACE_FORMAT".into());
    }

    let target_edge = max_edge.clamp(64, MAX_THUMB_DIM) as i32;
    let wide_path: Vec<u16> = {
        use std::os::windows::ffi::OsStrExt;
        path.as_os_str().encode_wide().chain(Some(0)).collect()
    };

    let rx = pool::submit(wide_path, target_edge, cd_key.clone())?;
    match rx.recv_timeout(Duration::from_millis(VIDEO_THUMB_TIMEOUT_MS)) {
        Ok(result) => result,
        Err(_) => {
            cooldown::record_failure(cd_key);
            Err("WORKSPACE_FORMAT".to_string())
        }
    }
}

#[cfg(windows)]
fn extract_on_sta_thread(wide_path: &[u16], edge: i32) -> AppResult<DynamicImage> {
    use std::{ffi::c_void, mem::size_of, ptr};
    use windows_sys::core::GUID;
    use windows_sys::Win32::{
        Foundation::SIZE,
        Graphics::Gdi::{
            DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
        },
        System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
        },
        UI::Shell::SHCreateItemFromParsingName,
    };

    // IID_IShellItemImageFactory = {bcc18b79-ba16-442f-80c4-8a59c30c463b}
    const IID_ISHELL_ITEM_IMAGE_FACTORY: GUID = GUID {
        data1: 0xbcc18b79,
        data2: 0xba16,
        data3: 0x442f,
        data4: [0x80, 0xc4, 0x8a, 0x59, 0xc3, 0x0c, 0x46, 0x3b],
    };
    // SIIGBF_RESIZETOFIT (0x00) | SIIGBF_BIGGERSIZEOK (0x01) | SIIGBF_THUMBNAILONLY (0x08)
    const SIIGBF_FLAGS: u32 = 0x0000_0001 | 0x0000_0008;

    #[repr(C)]
    struct IShellItemImageFactoryVtbl {
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        get_image: unsafe extern "system" fn(*mut c_void, SIZE, u32, *mut HBITMAP) -> i32,
    }

    #[repr(C)]
    struct IShellItemImageFactory {
        vtbl: *const IShellItemImageFactoryVtbl,
    }

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct ComPtr(*mut IShellItemImageFactory);
    impl Drop for ComPtr {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    ((*(*self.0).vtbl).release)(self.0.cast());
                }
            }
        }
    }

    struct BitmapGuard(HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    DeleteObject(self.0.cast());
                }
            }
        }
    }

    let hr_init = unsafe {
        CoInitializeEx(
            ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        )
    };
    // S_OK (0) or S_FALSE (1) both require paired CoUninitialize.
    let com_guard = ComGuard(hr_init == 0 || hr_init == 1);
    if hr_init < 0 && hr_init != -2147417850_i32 {
        // RPC_E_CHANGED_MODE = 0x80010106
        drop(com_guard);
        return Err("WORKSPACE_FORMAT".into());
    }

    let mut raw_factory: *mut c_void = ptr::null_mut();
    let hr_item = unsafe {
        SHCreateItemFromParsingName(
            wide_path.as_ptr(),
            ptr::null_mut(),
            &IID_ISHELL_ITEM_IMAGE_FACTORY,
            &mut raw_factory,
        )
    };
    if hr_item < 0 || raw_factory.is_null() {
        return Err("WORKSPACE_FORMAT".into());
    }
    let factory = ComPtr(raw_factory.cast());

    let mut hbmp: HBITMAP = ptr::null_mut();
    let hr_img = unsafe {
        ((*(*factory.0).vtbl).get_image)(
            factory.0.cast(),
            SIZE { cx: edge, cy: edge },
            SIIGBF_FLAGS,
            &mut hbmp,
        )
    };
    if hr_img < 0 || hbmp.is_null() {
        return Err("WORKSPACE_FORMAT".into());
    }
    let bmp_guard = BitmapGuard(hbmp);

    let mut bm: BITMAP = unsafe { std::mem::zeroed() };
    let got_obj = unsafe {
        GetObjectW(
            bmp_guard.0.cast(),
            size_of::<BITMAP>() as i32,
            (&mut bm as *mut BITMAP).cast(),
        )
    };
    if got_obj == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
        return Err("WORKSPACE_FORMAT".into());
    }
    let width = bm.bmWidth as u32;
    let height = bm.bmHeight as u32;
    if width > MAX_THUMB_DIM || height > MAX_THUMB_DIM {
        return Err("WORKSPACE_LIMIT".into());
    }

    let mut bmi: BITMAPINFO = unsafe { std::mem::zeroed() };
    bmi.bmiHeader = BITMAPINFOHEADER {
        biSize: size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width as i32,
        biHeight: -(height as i32), // top-down DIB
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        biSizeImage: 0,
        biXPelsPerMeter: 0,
        biYPelsPerMeter: 0,
        biClrUsed: 0,
        biClrImportant: 0,
    };

    let byte_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or("WORKSPACE_LIMIT")?;
    let mut pixels = vec![0u8; byte_len];

    let hdc = unsafe { GetDC(ptr::null_mut()) };
    if hdc.is_null() {
        return Err("WORKSPACE_READ_FAILED".into());
    }
    let lines = unsafe {
        GetDIBits(
            hdc,
            bmp_guard.0,
            0,
            height,
            pixels.as_mut_ptr().cast(),
            &mut bmi,
            DIB_RGB_COLORS,
        )
    };
    unsafe {
        ReleaseDC(ptr::null_mut(), hdc);
    }
    if lines == 0 {
        return Err("WORKSPACE_FORMAT".into());
    }

    bgra_to_rgba_image(width, height, &pixels)
}

#[cfg(not(windows))]
pub fn extract_thumbnail(_path: &Path, _max_edge: u32) -> AppResult<DynamicImage> {
    Err("WORKSPACE_FORMAT".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_bgra_and_fixes_all_zero_alpha_frames() {
        let bgra = vec![
            10, 20, 30, 0, // B=10, G=20, R=30, A=0
            40, 50, 60, 0,
        ];
        let img = bgra_to_rgba_image(2, 1, &bgra).unwrap().to_rgba8();
        assert_eq!(img.get_pixel(0, 0).0, [30, 20, 10, 255]);
        assert_eq!(img.get_pixel(1, 0).0, [60, 50, 40, 255]);
    }

    #[test]
    fn preserves_real_alpha_when_present() {
        let bgra = vec![10, 20, 30, 128, 40, 50, 60, 255];
        let img = bgra_to_rgba_image(2, 1, &bgra).unwrap().to_rgba8();
        assert_eq!(img.get_pixel(0, 0).0, [30, 20, 10, 128]);
        assert_eq!(img.get_pixel(1, 0).0, [60, 50, 40, 255]);
    }

    #[test]
    fn rejects_missing_video_path_cleanly_and_records_cooldown() {
        #[cfg(windows)]
        {
            cooldown::clear_for_tests();
            let missing = Path::new("Z:\\__m2shelf_nonexistent_synthetic_video__.mp4");
            assert!(extract_thumbnail(missing, 320).is_err());
            let key = cooldown::key_for_path(missing);
            assert!(cooldown::is_active(&key));
            cooldown::clear_for_tests();
        }
    }
}
