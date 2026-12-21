#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engines;
mod integration;
mod tray;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

const DOCUMENTS: &[&str] = &["pdf", "docx", "txt", "md", "markdown", "html", "htm"];
const IMAGES: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "ico", "avif", "heic", "svg",
];

#[derive(Default)]
struct Jobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    operation: String,
    files: Vec<PathBuf>,
    target: Option<String>,
    folder: Option<PathBuf>,
    name: Option<String>,
    ranges: Option<Vec<String>>,
    quality: Option<u8>,
    width: Option<u32>,
    preset: Option<String>,
    password: Option<String>,
    encryption: Option<u16>,
    permissions: Option<Vec<bool>>,
    language: Option<String>,
    pages: Option<Vec<u32>>,
    rotations: Option<Vec<u32>>,
}

#[derive(Default, Serialize)]
struct ResultFiles {
    outputs: Vec<PathBuf>,
    text: Option<String>,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn validate_input(path: &Path) -> Result<PathBuf, String> {
    let ext = extension(path);
    if !path.is_absolute()
        || !(DOCUMENTS.contains(&ext.as_str()) || IMAGES.contains(&ext.as_str()))
        || !path.is_file()
    {
        return Err("Select an existing supported input file.".into());
    }
    fs::canonicalize(path)
        .map(|p| clean_windows_path(&p))
        .map_err(err)
}

#[cfg(windows)]
fn clean_windows_path(path: &Path) -> PathBuf {
    let value = path.to_string_lossy();
    if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{unc}"));
    }
    if let Some(drive) = value.strip_prefix(r"\\?\") {
        return PathBuf::from(drive);
    }
    path.to_path_buf()
}
#[cfg(not(windows))]
fn clean_windows_path(path: &Path) -> PathBuf {
    path.to_path_buf()
}

fn dialog_path(file: tauri_plugin_dialog::FilePath) -> Option<PathBuf> {
    file.into_path().ok()
}

fn folder_files(dir: &Path, keep: &[String], output: &mut Vec<PathBuf>) -> Result<(), String> {
    for item in fs::read_dir(dir).map_err(err)? {
        let item = item.map_err(err)?;
        let ty = item.file_type().map_err(err)?;
        if ty.is_symlink() {
            continue;
        }
        if ty.is_dir() {
            folder_files(&item.path(), keep, output)?;
        } else if ty.is_file() && keep.contains(&extension(&item.path())) {
            output.push(item.path());
        }
        if output.len() > 5_000 {
            return Err(
                "This folder contains over 5,000 supported files. Choose a smaller folder.".into(),
            );
        }
    }
    Ok(())
}

#[tauri::command]
async fn choose_input(
    app: AppHandle,
    folder: bool,
    extensions: Vec<String>,
) -> Result<Vec<PathBuf>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = app.dialog().file();
        if folder {
            let mut files = Vec::new();
            if let Some(dir) = dialog.blocking_pick_folder().and_then(dialog_path) {
                folder_files(&dir, &extensions, &mut files)?;
                files.sort();
            }
            return Ok(files);
        }
        let exts: Vec<_> = extensions.iter().map(String::as_str).collect();
        Ok(dialog
            .add_filter("Supported files", &exts)
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(dialog_path)
            .collect())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn choose_folder(app: AppHandle) -> Option<PathBuf> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .blocking_pick_folder()
            .and_then(dialog_path)
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn choose_save(app: AppHandle, name: String) -> Option<PathBuf> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(name)
            .blocking_save_file()
            .and_then(dialog_path)
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
fn save_text(path: PathBuf, text: String) -> Result<(), String> {
    if !path.is_absolute() || !["html", "txt", "md"].contains(&extension(&path).as_str()) {
        return Err("Choose an HTML, Markdown or text output file.".into());
    }
    fs::write(path, text).map_err(err)
}

#[tauri::command]
fn read_text(path: PathBuf) -> Result<String, String> {
    let path = validate_input(&path)?;
    if fs::metadata(&path).map_err(err)?.len() > 8_000_000 {
        return Err("Text preview is limited to 8 MB.".into());
    }
    fs::read_to_string(path).map_err(err)
}

#[tauri::command]
fn preview_data(path: PathBuf) -> Result<String, String> {
    let path = validate_input(&path)?;
    let mime = match extension(&path).as_str() {
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        _ => return Err("Preview is unavailable for this format.".into()),
    };
    if fs::metadata(&path).map_err(err)?.len() > 48_000_000 {
        return Err("Preview is limited to 48 MB.".into());
    }
    Ok(format!(
        "data:{mime};base64,{}",
        STANDARD.encode(fs::read(path).map_err(err)?)
    ))
}

#[tauri::command]
fn open_result(path: PathBuf, reveal: bool) -> Result<(), String> {
    if !path.is_absolute() || !path.exists() {
        return Err("This output file or folder could not be found.".into());
    }
    if !reveal
        && path.is_file()
        && extension(&path) != "xlsx"
        && !(DOCUMENTS.contains(&extension(&path).as_str())
            || IMAGES.contains(&extension(&path).as_str()))
    {
        return Err("This output format cannot be opened from Malafaty.".into());
    }
    let target = if reveal && path.is_file() {
        path.parent().ok_or("File has no parent folder.")?
    } else {
        &path
    };
    open::that(target).map_err(err)
}

fn output_folder(app: &AppHandle, folder: Option<PathBuf>) -> Result<PathBuf, String> {
    let path = match folder.filter(|p| !p.as_os_str().is_empty()) {
        Some(path) if path.is_absolute() => path,
        Some(_) => return Err("Choose an absolute output folder.".into()),
        None => app
            .path()
            .document_dir()
            .or_else(|_| app.path().app_data_dir())
            .map_err(err)?
            .join("Malafaty v3")
            .join("Output"),
    };
    fs::create_dir_all(&path).map_err(err)?;
    Ok(path)
}

fn save_output(src: &Path, folder: &Path, requested: &str, ext: &str) -> Result<PathBuf, String> {
    let mut stem = requested.trim().to_string();
    if stem.to_ascii_lowercase().ends_with(&format!(".{ext}")) {
        stem.truncate(stem.len() - ext.len() - 1);
    }
    let clean: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || "\\/:*?\"<>|".contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    let clean = clean.trim_matches(|c| c == '.' || c == ' ');
    let base = if clean.is_empty() { "converted" } else { clean };
    for attempt in 0..10000 {
        let name = if attempt == 0 {
            format!("{base}.{ext}")
        } else {
            format!("{base}_{attempt}.{ext}")
        };
        let output = folder.join(name);
        let mut file = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&output)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(err(e)),
        };
        let result = (|| -> std::io::Result<()> {
            let mut source = fs::File::open(src)?;
            std::io::copy(&mut source, &mut file)?;
            file.flush()
        })();
        drop(file);
        if let Err(e) = result {
            let _ = fs::remove_file(&output);
            return Err(err(e));
        }
        return Ok(output);
    }
    Err("Too many files share the output name.".into())
}

#[tauri::command]
async fn run_task(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    task: Task,
) -> Result<ResultFiles, String> {
    let id = task.id.clone();
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut running = jobs.0.lock().map_err(err)?;
        if running.contains_key(&id) {
            return Err("This task is already running.".into());
        }
        running.insert(id.clone(), flag.clone());
    }
    let result =
        tauri::async_runtime::spawn_blocking(move || engines::run(&app, task, &flag)).await;
    jobs.0.lock().map_err(err)?.remove(&id);
    result.map_err(err)?
}

#[tauri::command]
fn cancel_task(jobs: State<'_, Jobs>, id: String) -> Result<(), String> {
    if let Some(job) = jobs.0.lock().map_err(err)?.get(&id) {
        job.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
async fn pdf_pages(path: PathBuf) -> Result<u32, String> {
    tauri::async_runtime::spawn_blocking(move || engines::pdf_pages(&validate_input(&path)?))
        .await
        .map_err(err)?
}

#[tauri::command]
async fn pdf_page_image(path: PathBuf, page: u32, rotation: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::pdf_page_image(&validate_input(&path)?, page, rotation)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn pdf_reader_sizes(path: PathBuf) -> Result<Vec<(f64, f64)>, String> {
    tauri::async_runtime::spawn_blocking(move || engines::reader_sizes(&validate_input(&path)?))
        .await
        .map_err(err)?
}

#[tauri::command]
async fn pdf_reader_preview(
    path: PathBuf,
    page: u32,
    rotation: u32,
    limit: u32,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::reader_preview(&validate_input(&path)?, page, rotation, limit)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn pdf_reader_text_boxes(
    path: PathBuf,
    page: u32,
    ocr: bool,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::reader_text_boxes(&validate_input(&path)?, page, ocr)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn pdf_tool_info(path: PathBuf, tool: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::pdf_tool_info(&validate_input(&path)?, &tool)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn preview_pdf_tool(
    path: PathBuf,
    tool: String,
    options: serde_json::Value,
    page: u32,
) -> Result<(u32, u32, String), String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::preview_pdf_tool(&validate_input(&path)?, &tool, options, page)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn apply_pdf_tool(
    path: PathBuf,
    output: PathBuf,
    tool: String,
    options: serde_json::Value,
) -> Result<PathBuf, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::apply_pdf_tool(&validate_input(&path)?, &output, &tool, options)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn find_pdf_text(path: PathBuf, query: String) -> Result<Vec<usize>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::find_pdf_text(&validate_input(&path)?, &query)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn detect_engines() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(engines::detect)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn ocr_languages() -> Result<Vec<&'static str>, String> {
    tauri::async_runtime::spawn_blocking(engines::ocr_languages)
        .await
        .map_err(err)?
}

#[derive(Deserialize)]
struct Overlay {
    page: u32,
    data: String,
}

#[derive(Deserialize, Serialize)]
struct PdfEdit {
    source: Option<PathBuf>,
    number: u32,
    rotation: u32,
    width: f64,
    height: f64,
    overlay: Option<String>,
    #[serde(default)]
    vectors: Vec<serde_json::Value>,
    redact: bool,
}

#[tauri::command]
async fn pick_pdf_pages(app: AppHandle) -> Option<PathBuf> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("PDF", &["pdf"])
            .blocking_pick_file()
            .and_then(dialog_path)
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn save_pdf_edits(output: PathBuf, mut edits: Vec<PdfEdit>) -> Result<PathBuf, String> {
    tauri::async_runtime::spawn_blocking(move || engines::save_pdf_edits(&output, &mut edits))
        .await
        .map_err(err)?
}

#[tauri::command]
async fn save_annotated_pdf(
    path: PathBuf,
    output: PathBuf,
    pages: Vec<u32>,
    rotations: Vec<u32>,
    overlays: Vec<Overlay>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        engines::save_annotated(
            &validate_input(&path)?,
            &output,
            &pages,
            &rotations,
            overlays,
        )
    })
    .await
    .map_err(err)?
}

#[tauri::command]
fn quit_application(app: AppHandle) {
    app.exit(0);
}

fn main() {
    let context = tauri::generate_context!();
    let mut args = std::env::args_os().skip(1);
    let command = args.next();
    #[cfg(windows)]
    if command.as_deref() == Some(std::ffi::OsStr::new("--prepare-runtime")) {
        let result = (|| -> Result<bool, String> {
            let dir = tauri::utils::platform::resource_dir(
                context.package_info(),
                &tauri::Env::default(),
            )
            .map_err(err)?;
            let archive = args.next().map(PathBuf::from);
            integration::prepare_runtime(
                &clean_windows_path(&dir).join("engines"),
                archive.as_deref(),
            )
        })();
        std::process::exit(match result {
            Ok(true) => 0,
            Ok(false) => 10,
            Err(_) => 1,
        });
    }
    #[cfg(windows)]
    if command.as_deref() == Some(std::ffi::OsStr::new("--install-component")) {
        let result =
            tauri::utils::platform::resource_dir(context.package_info(), &tauri::Env::default())
                .map_err(err)
                .and_then(|path| {
                    engines::set_resource_dir(path);
                    let component = args.next().ok_or("Missing component.")?;
                    integration::install_component_sync(&component.to_string_lossy())
                });
        if let Err(error) = result {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    if command.as_deref() == Some(std::ffi::OsStr::new("--check-install")) {
        let result = (|| -> Result<bool, String> {
            let path = tauri::utils::platform::resource_dir(
                context.package_info(),
                &tauri::Env::default(),
            )
            .map_err(err)?;
            engines::set_resource_dir(path);
            let issues = engines::installation_issues();
            let ok = issues.is_empty();
            let report = if ok {
                "All required engines passed.\n".to_owned()
            } else {
                issues.join("\n") + "\n"
            };
            if let Some(report_path) = args.next() {
                fs::write(report_path, &report).map_err(err)?;
            }
            print!("{report}");
            Ok(ok)
        })();
        match result {
            Ok(true) => return,
            Ok(false) => std::process::exit(1),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(2);
            }
        }
    }
    if command.as_deref() == Some(std::ffi::OsStr::new("--self-test")) {
        let result = (|| -> Result<(), String> {
            let path = tauri::utils::platform::resource_dir(
                context.package_info(),
                &tauri::Env::default(),
            )
            .map_err(err)?;
            engines::set_resource_dir(path);
            engines::self_test()?;
            if let Some(marker) = std::env::var_os("MALAFATY_SMOKE_FILE") {
                fs::write(marker, "ok\n").map_err(err)?;
            }
            Ok(())
        })();
        if let Err(error) = result {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            integration::receive_launch(
                app,
                args.into_iter().skip(1).map(Into::into),
                Path::new(&cwd),
            );
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(Jobs::default())
        .manage(integration::Launches::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Linux handles close through the editor's quit confirmation.
                if !cfg!(target_os = "linux")
                    && window.label() == "main"
                    && tray::background(window).is_ok()
                {
                    api.prevent_close();
                }
            }
        })
        .setup(|app| {
            if let Ok(path) = app.path().resource_dir() {
                engines::set_resource_dir(path);
            }
            if let Ok(cwd) = std::env::current_dir() {
                integration::receive_launch(app.handle(), std::env::args_os().skip(1), &cwd);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            choose_input,
            choose_folder,
            choose_save,
            save_text,
            read_text,
            preview_data,
            open_result,
            run_task,
            cancel_task,
            pdf_pages,
            pdf_page_image,
            pdf_reader_sizes,
            pdf_reader_preview,
            pdf_reader_text_boxes,
            find_pdf_text,
            pdf_tool_info,
            preview_pdf_tool,
            apply_pdf_tool,
            quit_application,
            tray::configure_tray,
            tray::minimize_to_tray,
            tray::show_main_window,
            detect_engines,
            ocr_languages,
            save_annotated_pdf,
            pick_pdf_pages,
            save_pdf_edits,
            integration::take_launches,
            integration::check_update,
            integration::open_update,
            integration::supports_component_install,
            integration::install_component,
            integration::enable_explorer_menus,
            integration::set_borderless
        ])
        .run(context)
        .expect("error while running Malafaty");
}
