use std::sync::Mutex;

use tauri::{LogicalSize, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::models::WindowSize;

/// Keep these values synchronized with the native constraints in `tauri.conf.json`.
pub const MIN_WINDOW_WIDTH: u32 = 560;
pub const MIN_WINDOW_HEIGHT: u32 = 520;
const MAX_PERSISTED_DIMENSION: u32 = 32_768;
const MIN_PERSISTED_COORD: i32 = -16_384;
const MAX_PERSISTED_COORD: i32 = 32_768;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorPlacement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RestoredWindowPlacement {
    pub size: WindowSize,
    pub position: Option<(i32, i32)>,
}

#[derive(Debug, Default)]
pub struct WindowSizeMemory {
    last_normal_size: Mutex<Option<WindowSize>>,
}

impl WindowSizeMemory {
    pub fn new(initial: Option<WindowSize>) -> Self {
        Self {
            last_normal_size: Mutex::new(initial),
        }
    }

    pub fn remember(&self, size: WindowSize) {
        *self
            .last_normal_size
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(size);
    }

    pub fn get(&self) -> Option<WindowSize> {
        *self
            .last_normal_size
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn sanitize_coord(x: Option<i32>, y: Option<i32>) -> (Option<i32>, Option<i32>) {
    match (x, y) {
        (Some(px), Some(py))
            if (MIN_PERSISTED_COORD..=MAX_PERSISTED_COORD).contains(&px)
                && (MIN_PERSISTED_COORD..=MAX_PERSISTED_COORD).contains(&py) =>
        {
            (Some(px), Some(py))
        }
        _ => (None, None),
    }
}

/// Reject corrupt values before they can influence native window creation. A valid size from a
/// larger previous monitor remains eligible and is clamped to the current monitor on restore.
pub fn validate_persisted_size(size: WindowSize) -> Option<WindowSize> {
    (size.width >= MIN_WINDOW_WIDTH
        && size.height >= MIN_WINDOW_HEIGHT
        && size.width <= MAX_PERSISTED_DIMENSION
        && size.height <= MAX_PERSISTED_DIMENSION)
        .then(|| {
            let (x, y) = sanitize_coord(size.x, size.y);
            WindowSize {
                width: size.width,
                height: size.height,
                x,
                y,
            }
        })
}

pub fn logical_size_from_physical(
    size: PhysicalSize<u32>,
    scale_factor: f64,
) -> Option<WindowSize> {
    if !scale_factor.is_finite() || scale_factor <= 0.0 {
        return None;
    }
    let width = (f64::from(size.width) / scale_factor).round();
    let height = (f64::from(size.height) / scale_factor).round();
    if !(0.0..=f64::from(u32::MAX)).contains(&width)
        || !(0.0..=f64::from(u32::MAX)).contains(&height)
    {
        return None;
    }
    validate_persisted_size(WindowSize {
        width: width as u32,
        height: height as u32,
        x: None,
        y: None,
    })
}

pub fn should_capture_window_size(minimized: bool, maximized: bool, fullscreen: bool) -> bool {
    !minimized && !maximized && !fullscreen
}

/// Clamp a valid saved logical size to the current monitor work area. The minimum remains the
/// configured Tauri minimum even on an unusually small work area because the native constraint is
/// authoritative and cannot be safely bypassed here.
pub fn clamp_to_work_area(size: WindowSize, work_area: Option<(u32, u32)>) -> WindowSize {
    let Some((available_width, available_height)) = work_area else {
        return size;
    };
    WindowSize {
        width: size
            .width
            .min(available_width.max(MIN_WINDOW_WIDTH))
            .max(MIN_WINDOW_WIDTH),
        height: size
            .height
            .min(available_height.max(MIN_WINDOW_HEIGHT))
            .max(MIN_WINDOW_HEIGHT),
        x: size.x,
        y: size.y,
    }
}

/// Resolve a persisted logical size before the hidden native window is shown. Keeping validation
/// and work-area clamping in this pure step makes the first visible frame obey the same safety
/// contract as later window events.
pub fn resolve_startup_size(
    saved: WindowSize,
    work_area: Option<(u32, u32)>,
) -> Option<WindowSize> {
    validate_persisted_size(saved).map(|size| clamp_to_work_area(size, work_area))
}

fn contains_point(monitor: MonitorPlacement, px: i32, py: i32) -> bool {
    let right = i64::from(monitor.x) + i64::from(monitor.width);
    let bottom = i64::from(monitor.y) + i64::from(monitor.height);
    i64::from(px) >= i64::from(monitor.x)
        && i64::from(px) < right
        && i64::from(py) >= i64::from(monitor.y)
        && i64::from(py) < bottom
}

/// Match a persisted multi-monitor window frame against the currently attached monitors.
/// If the saved monitor is unplugged or coordinates are missing, fall back cleanly without position
/// so the window centers on an available display.
pub fn resolve_window_placement(
    saved: WindowSize,
    monitors: &[MonitorPlacement],
    fallback_work_area: Option<(u32, u32)>,
) -> Option<RestoredWindowPlacement> {
    let validated = validate_persisted_size(saved)?;
    if let (Some(saved_x), Some(saved_y)) = (validated.x, validated.y) {
        let matched = monitors
            .iter()
            .copied()
            .find(|monitor| {
                if !monitor.scale_factor.is_finite()
                    || monitor.scale_factor <= 0.0
                    || monitor.width == 0
                    || monitor.height == 0
                {
                    return false;
                }
                let est_w = (f64::from(validated.width) * monitor.scale_factor).round() as i64;
                let est_h = (f64::from(validated.height) * monitor.scale_factor).round() as i64;
                let cx = (i64::from(saved_x) + est_w / 2).clamp(i64::MIN, i64::MAX) as i32;
                let cy = (i64::from(saved_y) + est_h / 2).clamp(i64::MIN, i64::MAX) as i32;
                contains_point(*monitor, cx, cy)
            })
            .or_else(|| {
                monitors.iter().copied().find(|monitor| {
                    monitor.scale_factor.is_finite()
                        && monitor.scale_factor > 0.0
                        && monitor.width > 0
                        && monitor.height > 0
                        && contains_point(*monitor, saved_x, saved_y)
                })
            });

        if let Some(monitor) = matched {
            let avail_w = (f64::from(monitor.width) / monitor.scale_factor).floor() as u32;
            let avail_h = (f64::from(monitor.height) / monitor.scale_factor).floor() as u32;
            let clamped = clamp_to_work_area(validated, Some((avail_w, avail_h)));
            let phys_w = (f64::from(clamped.width) * monitor.scale_factor).round() as i64;
            let phys_h = (f64::from(clamped.height) * monitor.scale_factor).round() as i64;
            let max_x = i64::from(monitor.x) + (i64::from(monitor.width) - phys_w).max(0);
            let max_y = i64::from(monitor.y) + (i64::from(monitor.height) - phys_h).max(0);
            let pos_x = i64::from(saved_x).clamp(i64::from(monitor.x), max_x) as i32;
            let pos_y = i64::from(saved_y).clamp(i64::from(monitor.y), max_y) as i32;
            return Some(RestoredWindowPlacement {
                size: WindowSize {
                    width: clamped.width,
                    height: clamped.height,
                    x: Some(pos_x),
                    y: Some(pos_y),
                },
                position: Some((pos_x, pos_y)),
            });
        }
    }

    let size = clamp_to_work_area(
        WindowSize {
            width: validated.width,
            height: validated.height,
            x: None,
            y: None,
        },
        fallback_work_area,
    );
    Some(RestoredWindowPlacement {
        size,
        position: None,
    })
}

fn monitor_work_area_logical(window: &WebviewWindow) -> Option<(u32, u32)> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let scale_factor = monitor.scale_factor();
    if !scale_factor.is_finite() || scale_factor <= 0.0 {
        return None;
    }
    let physical = monitor.work_area().size;
    Some((
        (f64::from(physical.width) / scale_factor).floor() as u32,
        (f64::from(physical.height) / scale_factor).floor() as u32,
    ))
}

fn monitor_placement(monitor: &Monitor) -> MonitorPlacement {
    let area = monitor.work_area();
    MonitorPlacement {
        x: area.position.x,
        y: area.position.y,
        width: area.size.width,
        height: area.size.height,
        scale_factor: monitor.scale_factor(),
    }
}

pub fn restore_window_size(window: &WebviewWindow, saved: WindowSize) -> Option<WindowSize> {
    let fallback = monitor_work_area_logical(window);
    let _ = resolve_startup_size(saved, fallback)?;
    let monitors: Vec<MonitorPlacement> = window
        .available_monitors()
        .ok()
        .unwrap_or_default()
        .iter()
        .map(monitor_placement)
        .collect();
    let placement = resolve_window_placement(saved, &monitors, fallback)?;
    if let Some((x, y)) = placement.position {
        let _ = window.set_position(PhysicalPosition::new(x, y));
        window
            .set_size(LogicalSize::new(
                f64::from(placement.size.width),
                f64::from(placement.size.height),
            ))
            .ok()?;
        // Re-apply physical position after DPI-aware sizing so edge clamping holds cleanly.
        let _ = window.set_position(PhysicalPosition::new(x, y));
    } else {
        window
            .set_size(LogicalSize::new(
                f64::from(placement.size.width),
                f64::from(placement.size.height),
            ))
            .ok()?;
        let _ = window.center();
    }
    Some(placement.size)
}

pub fn capture_normal_window_size(
    window: &WebviewWindow,
    physical_size: PhysicalSize<u32>,
    scale_factor: Option<f64>,
) -> Option<WindowSize> {
    let minimized = window.is_minimized().ok()?;
    let maximized = window.is_maximized().ok()?;
    let fullscreen = window.is_fullscreen().ok()?;
    if !should_capture_window_size(minimized, maximized, fullscreen) {
        return None;
    }
    let mut size = logical_size_from_physical(
        physical_size,
        scale_factor.or_else(|| window.scale_factor().ok())?,
    )?;
    if let Ok(pos) = window.outer_position() {
        let (x, y) = sanitize_coord(Some(pos.x), Some(pos.y));
        size.x = x;
        size.y = y;
    }
    Some(size)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_physical_dimensions_to_logical_across_dpi() {
        assert_eq!(
            logical_size_from_physical(
                PhysicalSize {
                    width: 2_560,
                    height: 1_600,
                },
                2.0,
            ),
            Some(WindowSize {
                width: 1_280,
                height: 800,
                x: None,
                y: None,
            })
        );
        assert_eq!(
            logical_size_from_physical(
                PhysicalSize {
                    width: 1_280,
                    height: 800,
                },
                0.0,
            ),
            None
        );
    }

    #[test]
    fn rejects_corrupt_or_below_minimum_persisted_sizes() {
        assert_eq!(
            validate_persisted_size(WindowSize {
                width: 559,
                height: 520,
                x: None,
                y: None,
            }),
            None
        );
        assert_eq!(
            validate_persisted_size(WindowSize {
                width: 560,
                height: 519,
                x: None,
                y: None,
            }),
            None
        );
        assert_eq!(
            validate_persisted_size(WindowSize {
                width: MAX_PERSISTED_DIMENSION + 1,
                height: 800,
                x: None,
                y: None,
            }),
            None
        );
        // Out-of-bounds minimized Windows coordinates (-32000) are stripped without losing size.
        assert_eq!(
            validate_persisted_size(WindowSize {
                width: 720,
                height: 900,
                x: Some(-32_000),
                y: Some(-32_000),
            }),
            Some(WindowSize {
                width: 720,
                height: 900,
                x: None,
                y: None,
            })
        );
    }

    #[test]
    fn accepts_the_minimum_secondary_display_size() {
        let minimum = WindowSize {
            width: 560,
            height: 520,
            x: None,
            y: None,
        };
        assert_eq!(validate_persisted_size(minimum), Some(minimum));
        assert_eq!(
            resolve_startup_size(minimum, Some((560, 520))),
            Some(minimum)
        );
        assert_eq!(
            logical_size_from_physical(
                PhysicalSize {
                    width: 1_120,
                    height: 1_040,
                },
                2.0,
            ),
            Some(minimum)
        );
    }

    #[test]
    fn clamps_a_previous_monitor_size_to_the_current_work_area() {
        assert_eq!(
            clamp_to_work_area(
                WindowSize {
                    width: 3_840,
                    height: 2_160,
                    x: None,
                    y: None,
                },
                Some((1_920, 1_040)),
            ),
            WindowSize {
                width: 1_920,
                height: 1_040,
                x: None,
                y: None,
            }
        );
        assert_eq!(
            clamp_to_work_area(
                WindowSize {
                    width: 1_280,
                    height: 800,
                    x: None,
                    y: None,
                },
                Some((480, 400)),
            ),
            WindowSize {
                width: MIN_WINDOW_WIDTH,
                height: MIN_WINDOW_HEIGHT,
                x: None,
                y: None,
            }
        );
    }

    #[test]
    fn resolves_only_safe_startup_sizes_before_first_show() {
        assert_eq!(
            resolve_startup_size(
                WindowSize {
                    width: 2_560,
                    height: 1_440,
                    x: None,
                    y: None,
                },
                Some((1_920, 1_040)),
            ),
            Some(WindowSize {
                width: 1_920,
                height: 1_040,
                x: None,
                y: None,
            })
        );
        assert_eq!(
            resolve_startup_size(
                WindowSize {
                    width: 640,
                    height: 480,
                    x: None,
                    y: None,
                },
                Some((1_920, 1_040)),
            ),
            None
        );
    }

    #[test]
    fn restores_secondary_monitor_position_and_falls_back_when_unplugged() {
        let primary = MonitorPlacement {
            x: 0,
            y: 0,
            width: 2_560,
            height: 1_400,
            scale_factor: 1.0,
        };
        let secondary_portrait = MonitorPlacement {
            x: 2_560,
            y: 0,
            width: 1_080,
            height: 1_880,
            scale_factor: 1.5,
        };
        // Saved on vertical secondary screen (1.5x DPI -> 720 logical width = 1080 physical px)
        let saved = WindowSize {
            width: 640,
            height: 1_100,
            x: Some(2_620),
            y: Some(120),
        };
        let on_secondary =
            resolve_window_placement(saved, &[primary, secondary_portrait], Some((2_560, 1_400)))
                .unwrap();
        assert_eq!(on_secondary.position, Some((2_620, 120)));
        assert_eq!(on_secondary.size.width, 640);
        assert_eq!(on_secondary.size.height, 1_100);

        // Unplug secondary screen: falls back to centered on primary work area
        let unplugged = resolve_window_placement(saved, &[primary], Some((2_560, 1_400))).unwrap();
        assert_eq!(unplugged.position, None);
        assert_eq!(unplugged.size.x, None);
        assert_eq!(unplugged.size.width, 640);
        assert_eq!(unplugged.size.height, 1_100);
    }

    #[test]
    fn only_normal_windows_are_capture_candidates() {
        assert!(should_capture_window_size(false, false, false));
        assert!(!should_capture_window_size(true, false, false));
        assert!(!should_capture_window_size(false, true, false));
        assert!(!should_capture_window_size(false, false, true));
    }
}
