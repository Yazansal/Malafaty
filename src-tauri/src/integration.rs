use super::{err, validate_input, AppHandle, Manager, Mutex, Path, PathBuf, State};
use serde::{Deserialize, Serialize};
use std::{ffi::OsString, time::Duration};
use tauri::Emitter;

const RELEASES: &str = "https://github.com/Yazansal/Malafaty/releases";
const API: &str = "https://api.github.com/repos/Yazansal/Malafaty/releases?per_page=30";
const TARGETS: &[&str] = &["pdf", "docx", "xlsx", "txt", "png", "jpg", "webp", "md", "html", "odt", "ods", "pptx", "odp", "csv"];

#[derive(Default)]
pub struct Launches(Mutex<Vec<Launch>>);

#[derive(Serialize)]
pub struct Launch {
    files: Vec<PathBuf>,
    convert: bool,
    target: Option<String>,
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
    let files: Vec<_> = args.filter_map(|arg| {
        let path = cwd.join(arg);
        validate_input(&path).ok()
    }).collect();
    if files.is_empty() {
        return;
    }
    if let Ok(mut pending) = app.state::<Launches>().0.lock() {
        pending.push(Launch { files, convert, target });
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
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
        parsed.scheme() == "https" && parsed.host_str() == Some("github.com")
            && parsed.port().is_none() && parsed.username().is_empty() && parsed.password().is_none()
            && url.starts_with(&format!("{RELEASES}/"))
            && (parsed.path().starts_with("/Yazansal/Malafaty/releases/tag/")
                || parsed.path().starts_with("/Yazansal/Malafaty/releases/download/"))
    })
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<Update>, String> {
    let installed = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(6))
            .user_agent(format!("Malafaty/{installed}")).build().map_err(err)?;
        let releases: Vec<Release> = client.get(API).header("Accept", "application/vnd.github+json")
            .send().and_then(reqwest::blocking::Response::error_for_status)
            .and_then(reqwest::blocking::Response::json).map_err(err)?;
        let installed = semver::Version::parse(&installed).map_err(err)?;
        let suffix = if cfg!(windows) { ".exe" } else { ".x86_64.rpm" };
        let latest = releases.into_iter().filter_map(|release| {
            let version = semver::Version::parse(release.tag_name.trim_start_matches('v')).ok()?;
            if release.draft || !version.pre.is_empty() || version <= installed {
                return None;
            }
            let installer = release.assets.into_iter().find(|asset| {
                let name = asset.name.to_ascii_lowercase();
                name.starts_with("malafaty") && name.ends_with(suffix) && trusted_release_url(&asset.browser_download_url)
            })?;
            Some((version, installer.browser_download_url))
        }).max_by(|a, b| a.0.cmp(&b.0));
        Ok(latest.map(|(version, url)| Update { version: version.to_string(), url }))
    }).await.map_err(err)?
}

#[tauri::command]
pub fn open_update(url: String) -> Result<(), String> {
    if !trusted_release_url(&url) {
        return Err("The update link is outside Malafaty's GitHub releases.".into());
    }
    open::that(url).map_err(err)
}
