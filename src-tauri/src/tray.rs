use crate::{err, integration, AppHandle, Manager};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter,
};

const TRAY_ID: &str = "malafaty-tray";

struct TrayMenu {
    open: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

// Only create the tray once the webview is listening for requests to quit.
#[tauri::command]
pub fn configure_tray(app: AppHandle, arabic: bool) -> Result<(), String> {
    let (open_label, quit_label) = if arabic {
        ("فتح ملفاتي", "إنهاء ملفاتي")
    } else {
        ("Open Malafaty", "Quit Malafaty")
    };
    if let Some(items) = app.try_state::<TrayMenu>() {
        items.open.set_text(open_label).map_err(err)?;
        return items.quit.set_text(quit_label).map_err(err);
    }

    let open = MenuItem::with_id(&app, "tray-open", open_label, true, None::<&str>).map_err(err)?;
    let quit = MenuItem::with_id(&app, "tray-quit", quit_label, true, None::<&str>).map_err(err)?;
    let menu = Menu::with_items(&app, &[&open, &quit]).map_err(err)?;
    let icon =
        tauri::image::Image::from_bytes(include_bytes!("../icons/setup.ico")).map_err(err)?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Malafaty")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray-open" => integration::restore(app),
            "tray-quit" => {
                // Reuse Settings' confirmation for active or queued jobs.
                if app.emit("malafaty://quit-requested", ()).is_err() {
                    integration::restore(app);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                integration::restore(tray.app_handle());
            }
        })
        .build(&app)
        .map_err(err)?;
    app.manage(TrayMenu { open, quit });
    Ok(())
}

// Some Fedora desktops (including stock GNOME) don't display status icons.
// Leave the window accessible from the taskbar when no host is registered.
#[cfg(target_os = "linux")]
fn has_tray_host() -> bool {
    std::process::Command::new("/usr/bin/gdbus")
        .args([
            "call",
            "--session",
            "--timeout",
            "1",
            "--dest",
            "org.kde.StatusNotifierWatcher",
            "--object-path",
            "/StatusNotifierWatcher",
            "--method",
            "org.freedesktop.DBus.Properties.Get",
            "org.kde.StatusNotifierWatcher",
            "IsStatusNotifierHostRegistered",
        ])
        .output()
        .is_ok_and(|output| {
            output.status.success() && String::from_utf8_lossy(&output.stdout).contains("<true>")
        })
}

pub fn background(window: &tauri::Window) -> tauri::Result<()> {
    let available = window.app_handle().tray_by_id(TRAY_ID).is_some();
    #[cfg(target_os = "linux")]
    let available = available && has_tray_host();
    if available && window.hide().is_ok() {
        return Ok(());
    }
    window.minimize()
}

#[tauri::command]
pub fn minimize_to_tray(window: tauri::Window) -> Result<(), String> {
    background(&window).map_err(err)
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) {
    integration::restore(&app);
}
