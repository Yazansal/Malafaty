use super::{err, validate_input, AppHandle, Manager, Mutex, Path, PathBuf, State};
use serde::{Deserialize, Serialize};
use std::{ffi::OsString, time::Duration};
use tauri::Emitter;

const RELEASES: &str = "https://github.com/Yazansal/Malafaty/releases";
const API: &str = "https://api.github.com/repos/Yazansal/Malafaty/releases?per_page=30";
const TARGETS: &[&str] = &[
    "pdf", "docx", "xlsx", "txt", "png", "jpg", "webp", "md", "html",
];

#[derive(Default)]
pub struct Launches(Mutex<Vec<Launch>>);

#[derive(Serialize)]
pub struct Launch {
    files: Vec<PathBuf>,
    convert: bool,
    target: Option<String>,
}

pub fn restore(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

// The webview already uses a custom title bar. Windows 11 also draws its
// own rounded frame outside the webview, which CSS cannot reach.
#[tauri::command]
pub fn set_borderless(window: tauri::Window, enabled: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::E_INVALIDARG;
        use windows_sys::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_DEFAULT, DWMWA_COLOR_NONE,
            DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DEFAULT, DWMWCP_DONOTROUND,
        };
        let hwnd = window.hwnd().map_err(err)?.0;
        let corners = if enabled {
            DWMWCP_DONOTROUND
        } else {
            DWMWCP_DEFAULT
        };
        let border = if enabled {
            DWMWA_COLOR_NONE
        } else {
            DWMWA_COLOR_DEFAULT
        };
        for (attribute, value) in [
            (DWMWA_WINDOW_CORNER_PREFERENCE, corners as u32),
            (DWMWA_BORDER_COLOR, border),
        ] {
            // SAFETY: both attributes take one 32-bit value. DWM reads it
            // synchronously. Older Windows versions lack these attributes.
            let status = unsafe {
                DwmSetWindowAttribute(hwnd, attribute as u32, std::ptr::from_ref(&value).cast(), 4)
            };
            if status < 0 && status != E_INVALIDARG {
                return Err(format!("Window appearance update failed ({status:#x})."));
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (window, enabled);
    Ok(())
}

#[tauri::command]
pub fn enable_explorer_menus() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::collections::HashMap;
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};

        #[derive(Deserialize)]
        struct Menus {
            formats: HashMap<String, Vec<String>>,
            retired: Vec<String>,
            titles: HashMap<String, String>,
        }
        let menus: Menus =
            serde_json::from_str(include_str!("../integration/generated/formats.json"))
                .map_err(err)?;
        let executable = super::clean_windows_path(&std::env::current_exe().map_err(err)?);
        let pdf_icon = executable.with_file_name("icons").join("pdf.ico");
        let command = format!("\"{}\" --open -- \"%1\"", executable.display());
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let classes = user.create_subkey("Software\\Classes").map_err(err)?.0;
        let set = |path: &str, name: &str, value: &str| -> Result<(), String> {
            let (key, _) = classes.create_subkey(path).map_err(err)?;
            key.set_value(name, &value).map_err(err)
        };
        // Keep the existing registration IDs so older installations and the
        // user's chosen file handlers survive changes to the display name.
        let document_id = "Malafaty.V3.Document";
        let pdf_id = "Malafaty.V3.PDF";
        let app = r"Applications\malafaty-v3.exe";
        for (id, title, icon) in [
            (document_id, "Malafaty", &executable),
            (pdf_id, "Malafaty PDF Document", &pdf_icon),
        ] {
            set(id, "", title)?;
            set(&format!(r"{id}\Application"), "ApplicationName", "Malafaty")?;
            set(
                &format!(r"{id}\DefaultIcon"),
                "",
                &format!("\"{}\",0", icon.display()),
            )?;
            set(&format!(r"{id}\shell\open\command"), "", &command)?;
        }
        set(app, "FriendlyAppName", "Malafaty")?;
        set(&format!(r"{app}\shell\open\command"), "", &command)?;
        let capabilities = format!(r"{app}\Capabilities");
        set(&capabilities, "ApplicationName", "Malafaty")?;
        set(
            &capabilities,
            "ApplicationDescription",
            "Offline PDF toolbox and file converter",
        )?;
        set(&format!(r"{capabilities}\FileAssociations"), ".pdf", pdf_id)?;
        user.create_subkey(r"Software\RegisteredApplications")
            .map_err(err)?
            .0
            .set_value("Malafaty V3", &format!(r"Software\Classes\{capabilities}"))
            .map_err(err)?;
        let remove_menu = |path: &str| -> Result<(), String> {
            match classes.delete_subkey_all(path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(err(e)),
            }
        };
        for extension in menus.retired {
            let verbs = format!(r"SystemFileAssociations\.{extension}\shell");
            remove_menu(&format!(r"{verbs}\MalafatyV3Open"))?;
            remove_menu(&format!(r"{verbs}\MalafatyV3Convert"))?;
            for (path, value) in [
                (format!(r"{app}\SupportedTypes"), format!(".{extension}")),
                (
                    format!(r".{extension}\OpenWithProgids"),
                    document_id.to_owned(),
                ),
            ] {
                if let Ok(key) = classes.open_subkey_with_flags(path, winreg::enums::KEY_SET_VALUE)
                {
                    let _ = key.delete_value(value);
                }
            }
        }
        for (extension, targets) in menus.formats {
            set(
                &format!(r"{app}\SupportedTypes"),
                &format!(".{extension}"),
                "",
            )?;
            let open_with = format!(r".{extension}\OpenWithProgids");
            if extension == "pdf" {
                set(&open_with, pdf_id, "")?;
                // Discard the previous Open With entry without changing the user's default.
                let key = classes
                    .open_subkey_with_flags(&open_with, winreg::enums::KEY_SET_VALUE)
                    .map_err(err)?;
                let _ = key.delete_value(document_id);
            } else {
                set(&open_with, document_id, "")?;
            }
            let verbs = format!(r"SystemFileAssociations\.{extension}\shell");
            let open = format!(r"{verbs}\MalafatyV3Open");
            set(&open, "MUIVerb", "Open with Malafaty")?;
            set(&format!(r"{open}\command"), "", &command)?;
            let convert = format!(r"{verbs}\MalafatyV3Convert");
            set(&convert, "MUIVerb", "Convert to")?;
            remove_menu(&format!(r"{convert}\ExtendedSubCommandsKey"))?;
            remove_menu(&format!(r"{convert}\shell"))?;
            set(&convert, "SubCommands", "")?;
            for target in targets {
                let name = if target == "choose" {
                    "zz-choose"
                } else {
                    &target
                };
                let action = format!(r"{convert}\shell\{name}");
                set(&action, "MUIVerb", &menus.titles[&target])?;
                set(
                    &format!(r"{action}\command"),
                    "",
                    &format!("\"{}\" --convert {target} -- \"%1\"", executable.display()),
                )?;
            }
        }
        #[link(name = "shell32")]
        extern "system" {
            fn SHChangeNotify(
                event: i32,
                flags: u32,
                item1: *const std::ffi::c_void,
                item2: *const std::ffi::c_void,
            );
        }
        // Refresh Explorer's association cache after all context verbs are registered.
        unsafe { SHChangeNotify(0x08000000, 0, std::ptr::null(), std::ptr::null()) };
        Ok(())
    }
    #[cfg(not(windows))]
    Err("The Fedora package configures file manager menus during installation.".into())
}

pub fn receive_launch(app: &AppHandle, arguments: impl IntoIterator<Item = OsString>, cwd: &Path) {
    let mut args = arguments.into_iter().peekable();
    let mut convert = false;
    let mut target = None;
    if args.peek().is_some_and(|arg| arg == "--open") {
        args.next();
    } else if args.peek().is_some_and(|arg| arg == "--convert") {
        args.next();
        convert = true;
        if let Some(format) = args.next().and_then(|arg| arg.into_string().ok()) {
            if format != "choose" && !TARGETS.contains(&format.as_str()) {
                return;
            }
            target = (format != "choose").then_some(format);
        }
    }
    if args.peek().is_some_and(|arg| arg == "--") {
        args.next();
    }
    let files: Vec<_> = args
        .filter_map(|arg| {
            let path = cwd.join(arg);
            validate_input(&path).ok()
        })
        .collect();
    if files.is_empty() {
        if !convert {
            restore(app);
        }
        return;
    }
    restore(app);
    if let Ok(mut pending) = app.state::<Launches>().0.lock() {
        pending.push(Launch {
            files,
            convert,
            target,
        });
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("malafaty://launch", ());
    }
}

#[tauri::command]
pub fn take_launches(pending: State<'_, Launches>) -> Result<Vec<Launch>, String> {
    Ok(std::mem::take(&mut *pending.0.lock().map_err(err)?))
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

#[derive(Serialize)]
pub struct Update {
    version: String,
    url: String,
}

fn trusted_release_url(url: &str) -> bool {
    reqwest::Url::parse(url).ok().is_some_and(|parsed| {
        parsed.scheme() == "https"
            && parsed.host_str() == Some("github.com")
            && parsed.port().is_none()
            && parsed.username().is_empty()
            && parsed.password().is_none()
            && url.starts_with(&format!("{RELEASES}/"))
            && (parsed
                .path()
                .starts_with("/Yazansal/Malafaty/releases/tag/")
                || parsed
                    .path()
                    .starts_with("/Yazansal/Malafaty/releases/download/"))
    })
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<Update>, String> {
    let installed = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(6))
            .user_agent(format!("Malafaty/{installed}"))
            .build()
            .map_err(err)?;
        let releases: Vec<Release> = client
            .get(API)
            .header("Accept", "application/vnd.github+json")
            .send()
            .and_then(reqwest::blocking::Response::error_for_status)
            .and_then(reqwest::blocking::Response::json)
            .map_err(err)?;
        let installed = semver::Version::parse(&installed).map_err(err)?;
        let suffix = if cfg!(windows) { ".exe" } else { ".x86_64.rpm" };
        let latest = releases
            .into_iter()
            .filter_map(|release| {
                let version =
                    semver::Version::parse(release.tag_name.trim_start_matches('v')).ok()?;
                if release.draft || !version.pre.is_empty() || version <= installed {
                    return None;
                }
                let installer = release.assets.into_iter().find(|asset| {
                    let name = asset.name.to_ascii_lowercase();
                    name.starts_with("malafaty")
                        && name.ends_with(suffix)
                        && trusted_release_url(&asset.browser_download_url)
                })?;
                Some((version, installer.browser_download_url))
            })
            .max_by(|a, b| a.0.cmp(&b.0));
        Ok(latest.map(|(version, url)| Update {
            version: version.to_string(),
            url,
        }))
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn open_update(url: String) -> Result<(), String> {
    if !trusted_release_url(&url) {
        return Err("The update link is outside Malafaty's GitHub releases.".into());
    }
    open::that(url).map_err(err)
}

#[tauri::command]
pub fn supports_component_install() -> bool {
    cfg!(windows)
}

#[tauri::command]
pub async fn install_component(component: String) -> Result<(), String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || install_component_sync(&component))
        .await
        .map_err(err)?;
    #[cfg(not(windows))]
    Err(format!(
        "{component} is managed by the package manager on Fedora."
    ))
}

#[cfg(windows)]
pub fn install_component_sync(component: &str) -> Result<(), String> {
    use super::engines::{component_available, engine_root};
    use std::os::windows::process::CommandExt;

    let contents = match component {
        "pandoc" | "magick" => include_str!("../integration/install-converter.ps1"),
        _ => return Err("Unknown component.".into()),
    };
    static INSTALLING: Mutex<()> = Mutex::new(());
    let _guard = INSTALLING
        .try_lock()
        .map_err(|_| "Another installation is already running.")?;
    if component_available(component) {
        return Ok(());
    }
    let directory = tempfile::tempdir().map_err(err)?;
    let script = directory.path().join("install-component.ps1");
    std::fs::write(&script, contents).map_err(err)?;
    let powershell =
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows directory is unavailable.")?)
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    // A minimal installer PATH or a parent PowerShell 7 session can hide the Windows
    // PowerShell modules used for downloads and extraction.
    let system_modules = powershell.with_file_name("Modules");
    let mut command = std::process::Command::new(powershell);
    command.env("PSModulePath", system_modules);
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script)
        .creation_flags(0x08000000);
    command
        .args(["-Component", component, "-Runtime"])
        .arg(engine_root().ok_or("Missing engine directory.")?);
    let result = command.output().map_err(err)?;
    if !result.status.success() {
        let message = String::from_utf8_lossy(&result.stderr);
        return Err(if message.trim().is_empty() {
            "Setup failed. Retry in Settings > Manage.".into()
        } else {
            message.trim().to_owned()
        });
    }
    if !component_available(component) {
        return Err("Setup finished but the converter did not respond. Restart Windows if requested, then retry in Settings > Manage.".into());
    }
    Ok(())
}

// Only the compiled manifest supplies names, lengths and hashes. The setup
// package contains the concatenated file contents in the same order.
#[cfg(windows)]
pub fn prepare_runtime(root: &Path, archive: Option<&Path>) -> Result<bool, String> {
    use sha2::{Digest, Sha256};
    use std::{
        fs,
        io::{Read, Write},
    };

    let manifest = include_str!(concat!(env!("OUT_DIR"), "/runtime-manifest.txt"));
    if manifest.is_empty() {
        return Err("No packaged runtime.".into());
    }
    let mut decoder = match archive {
        Some(path) => Some(brotli_decompressor::Decompressor::new(
            fs::File::open(path).map_err(err)?,
            65536,
        )),
        None if !root.is_dir() => return Ok(false),
        None => None,
    };
    let mut bytes = Vec::new();
    for line in manifest.lines() {
        let mut entry = line.splitn(3, '\t');
        let hash = entry.next().unwrap();
        let size: usize = entry.next().unwrap().parse().map_err(err)?;
        let path = root.join(entry.next().unwrap());
        let matches = |data: &[u8]| {
            use std::fmt::Write;
            let mut actual = String::with_capacity(64);
            for byte in Sha256::digest(data) {
                write!(actual, "{byte:02x}").unwrap();
            }
            actual == hash
        };
        let intact = fs::metadata(&path).is_ok_and(|m| m.len() == size as u64)
            && fs::read(&path).is_ok_and(|data| matches(&data));
        if let Some(input) = &mut decoder {
            bytes.resize(size, 0);
            input.read_exact(&mut bytes).map_err(err)?;
            if intact {
                continue;
            }
            if !matches(&bytes) {
                return Err("Damaged runtime archive.".into());
            }
            let parent = path.parent().unwrap();
            fs::create_dir_all(parent).map_err(err)?;
            let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(err)?;
            tmp.write_all(&bytes).map_err(err)?;
            tmp.persist(&path).map_err(err)?;
        } else if !intact {
            // Setup only extracts the archive if any file needs repair.
            return Ok(false);
        }
    }
    Ok(true)
}
