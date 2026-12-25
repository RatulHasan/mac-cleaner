//! The optional menu bar item: a small meter, the free space beside it, and a panel.
//! Opening the panel reads the stored summary and the disk. It never starts a scan.

use crate::disk::Disk;
use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

pub const TRAY_ID: &str = "meter";
pub const PANEL: &str = "panel";
const PANEL_W: f64 = 320.0;
const PANEL_H: f64 = 346.0;

const W: u32 = 52;
const H: u32 = 36;

/// Draw the meter as a template image (black with alpha, so macOS tints it for a light or
/// dark menu bar). Solid: used. Hatched: can be freed. Faint: free.
pub fn meter_icon(disk: Disk, freeable: u64) -> Vec<u8> {
    let total = disk.total.max(1) as f64;
    let used = (disk.used as f64 / total).clamp(0.0, 1.0);
    let can_free = (freeable.min(disk.used) as f64 / total).clamp(0.0, used);
    let (x0, x1, y0, y1, r) = (3.0f64, W as f64 - 3.0, 11.0f64, 25.0f64, 4.5f64);
    let mut px = vec![0u8; (W * H * 4) as usize];
    for y in 0..H {
        for x in 0..W {
            let (fx, fy) = (x as f64 + 0.5, y as f64 + 0.5);
            // Signed distance to the rounded bar.
            let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
            let (hx, hy) = ((x1 - x0) / 2.0 - r, (y1 - y0) / 2.0 - r);
            let (dx, dy) = ((fx - cx).abs() - hx, (fy - cy).abs() - hy);
            let dist = dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - r;
            let cover = (0.5 - dist).clamp(0.0, 1.0);
            if cover == 0.0 {
                continue;
            }
            let t = (fx - x0) / (x1 - x0);
            let outline = dist > -1.6;
            let fill = if outline || t < used - can_free {
                1.0
            } else if t < used {
                if (x + y) % 4 < 2 { 0.95 } else { 0.35 }
            } else {
                0.22
            };
            let i = ((y * W + x) * 4) as usize;
            px[i + 3] = (cover * fill * 255.0) as u8;
        }
    }
    px
}

pub fn title(disk: Disk) -> String {
    let gb = disk.free as f64 / 1e9;
    if gb >= 100.0 {
        format!("{gb:.0} GB")
    } else {
        format!("{gb:.1} GB")
    }
}

pub fn enable(app: &AppHandle) -> tauri::Result<()> {
    if app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }
    if app.get_webview_window(PANEL).is_none() {
        let panel = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html".into()))
            .title("Mac Cleaner")
            .inner_size(PANEL_W, PANEL_H)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .initialization_script("window.__PANEL__ = true;")
            .build()?;
        let handle = panel.clone();
        panel.on_window_event(move |event| {
            // The development demo keeps the panel up so it can be looked at.
            let pinned = cfg!(debug_assertions)
                && std::env::var("MACCLEANER_DEMO").is_ok_and(|d| d.starts_with("panel"));
            if let tauri::WindowEvent::Focused(false) = event
                && !pinned
            {
                let _ = handle.hide();
            }
        });
    }
    TrayIconBuilder::with_id(TRAY_ID)
        .icon_templated(Image::new_owned(meter_icon(Disk::default(), 0), W, H))
        .tooltip("Mac Cleaner")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                rect,
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_panel(tray.app_handle(), rect);
            }
        })
        .build(app)?;
    Ok(())
}

pub fn disable(app: &AppHandle) {
    let _ = app.remove_tray_by_id(TRAY_ID);
    if let Some(panel) = app.get_webview_window(PANEL) {
        let _ = panel.hide();
    }
}

pub fn refresh(app: &AppHandle, disk: Disk, freeable: u64) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let icon = Image::new_owned(meter_icon(disk, freeable), W, H);
        let _ = tray.set_icon_templated(Some(icon));
        let _ = tray.set_title(Some(title(disk)));
    }
}

fn toggle_panel(app: &AppHandle, rect: tauri::Rect) {
    let Some(panel) = app.get_webview_window(PANEL) else {
        return;
    };
    if panel.is_visible().unwrap_or(false) {
        let _ = panel.hide();
        return;
    }
    let scale = panel.scale_factor().unwrap_or(2.0);
    let pos = rect.position.to_physical::<f64>(scale);
    let size = rect.size.to_physical::<f64>(scale);
    let x = pos.x + size.width / 2.0 - PANEL_W * scale / 2.0;
    let y = pos.y + size.height + 6.0 * scale;
    let _ = panel.set_position(PhysicalPosition::new(x.max(8.0), y));
    let _ = panel.show();
    let _ = panel.set_focus();
    // The panel refreshes its numbers when opened. It does not scan.
    let _ = app.emit_to(PANEL, "panel-open", ());
}

/// Development only: show the panel without a click, so it can be looked at.
#[cfg(debug_assertions)]
pub fn show_panel_for_demo(app: &AppHandle) {
    let _ = enable(app);
    if let Some(panel) = app.get_webview_window(PANEL) {
        let _ = panel.set_position(tauri::LogicalPosition::new(760.0, 140.0));
        let _ = panel.show();
        let _ = panel.set_focus();
        let _ = app.emit_to(PANEL, "panel-open", ());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meter_shows_three_levels() {
        let disk = Disk {
            total: 1000,
            used: 600,
            free: 400,
        };
        let px = meter_icon(disk, 200);
        let alpha = |x: u32| px[((18 * W + x) * 4 + 3) as usize];
        let (used, free) = (alpha(10), alpha(45));
        assert!(used > 240, "used is solid: {used}");
        assert!(free < 80 && free > 20, "free is faint: {free}");
        let hatched: Vec<u8> = (24..30).map(alpha).collect();
        assert!(hatched.iter().any(|a| *a > 200) && hatched.iter().any(|a| *a < 120));
        assert_eq!(px[3], 0, "corners are clear");
        assert_eq!(px.len(), (W * H * 4) as usize);
    }

    #[test]
    fn title_reads_like_a_number_of_gigabytes() {
        let d = |free| Disk {
            total: 0,
            used: 0,
            free,
        };
        assert_eq!(title(d(212_400_000_000)), "212 GB");
        assert_eq!(title(d(18_440_000_000)), "18.4 GB");
    }
}
