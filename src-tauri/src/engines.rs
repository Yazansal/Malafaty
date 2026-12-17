use super::*;
use std::{
    ffi::{OsStr, OsString},
    io::{BufRead, BufReader},
    process::{Child, ChildStdout, Command, Stdio},
    time::Duration,
};

fn args(list: &[&str]) -> Vec<OsString> {
    list.iter().map(OsString::from).collect()
}
fn path_arg(path: &Path) -> OsString {
    path.as_os_str().to_owned()
}
static ENGINE_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let root = clean_windows_path(&dir).join("engines");
    #[cfg(target_os = "linux")]
    let root = if std::env::current_exe().is_ok_and(|exe| exe == Path::new("/usr/bin/malafaty")) {
        PathBuf::from("/usr/lib/malafaty-v3/engines")
    } else {
        root
    };
    let _ = ENGINE_DIR.set(root);
}

pub(super) fn engine_root() -> Option<&'static Path> {
    ENGINE_DIR.get().map(PathBuf::as_path)
}

fn python() -> &'static str {
    if cfg!(windows) {
        "python"
    } else {
        "python3"
    }
}

fn program(name: &str) -> PathBuf {
    // The Fedora RPM installs native wheels built for this interpreter.
    #[cfg(target_os = "linux")]
    if name == python() && engine_root().is_some_and(|root| root.join("site-packages").is_dir()) {
        return PathBuf::from("/usr/bin/python3.14");
    }
    #[cfg(windows)]
    {
        let bundled = engine_root().and_then(|root| match name {
            "python" => Some(root.join("python").join("python.exe")),
            "tesseract" => Some(root.join("tesseract").join("tesseract.exe")),
            "pandoc" => Some(root.join("pandoc/pandoc.exe")),
            "magick" => Some(root.join("imagemagick/magick.exe")),
            _ => None,
        });
        if let Some(path) = bundled.filter(|file| file.is_file()) {
            return path;
        }
        // A setup process may have inherited an older PATH.
        if matches!(name, "pandoc" | "magick") {
            for base in ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"] {
                let Some(root) = std::env::var_os(base).map(PathBuf::from) else {
                    continue;
                };
                if name == "pandoc" {
                    let path = root.join("Pandoc/pandoc.exe");
                    if path.is_file() {
                        return path;
                    }
                } else if base != "LOCALAPPDATA" {
                    if let Ok(items) = fs::read_dir(root) {
                        if let Some(path) = items
                            .flatten()
                            .filter(|entry| {
                                entry
                                    .file_name()
                                    .to_string_lossy()
                                    .starts_with("ImageMagick-")
                            })
                            .map(|entry| entry.path().join("magick.exe"))
                            .filter(|path| path.is_file())
                            .max()
                        {
                            return path;
                        }
                    }
                }
            }
        }
        if name == "tesseract" {
            let relative = "Tesseract-OCR\\tesseract.exe";
            for prefix in ["ProgramFiles", "ProgramFiles(x86)"] {
                if let Some(root) = std::env::var_os(prefix) {
                    let path = PathBuf::from(root).join(relative);
                    if path.is_file() {
                        return path;
                    }
                }
            }
        }
        if name == "python" {
            if let Some(root) = std::env::var_os("LOCALAPPDATA") {
                let path = PathBuf::from(root)
                    .join("Python")
                    .join("bin")
                    .join("python.exe");
                if path.is_file() {
                    return path;
                }
            }
        }
    }
    PathBuf::from(name)
}

fn command(name: &str) -> Command {
    let mut cmd = Command::new(program(name));
    if name == "pdfinfo" {
        cmd.env("LC_ALL", "C");
    }
    if name == python() {
        cmd.env_remove("PYTHONHOME")
            .env_remove("PYTHONPATH")
            .env("PYTHONNOUSERSITE", "1")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .env("PYTHONIOENCODING", "utf-8");
        cmd.env("MALAFATY_TESSERACT", program("tesseract"));
        if let Some(libs) = engine_root()
            .map(|root| root.join("site-packages"))
            .filter(|path| path.is_dir())
        {
            cmd.env("PYTHONPATH", libs);
        }
    }
    if name == "tesseract" || name == python() {
        if let Some(data) = engine_root()
            .map(|root| root.join("tesseract").join("tessdata"))
            .filter(|path| path.is_dir())
        {
            cmd.env("TESSDATA_PREFIX", data);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn capture(name: &str, arguments: &[OsString], cancel: &AtomicBool) -> Result<Vec<u8>, String> {
    if cancel.load(Ordering::Acquire) {
        return Err("Cancelled".into());
    }
    let result = tempfile::tempfile().map_err(err)?;
    let errors = tempfile::tempfile().map_err(err)?;
    let mut process = command(name)
        .args(arguments)
        .stdin(Stdio::null())
        .stdout(result.try_clone().map_err(err)?)
        .stderr(errors.try_clone().map_err(err)?)
        .spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                match name {
                    "magick" if cfg!(windows) => "Install ImageMagick in Settings > Local engines, then retry.".into(),
                    "pandoc" if cfg!(windows) => "Install Pandoc in Settings > Local engines, then retry.".into(),
                    "python" | "python3" | "tesseract" => "A bundled PDF or OCR engine is missing. Reinstall this version of Malafaty.".into(),
                    _ => format!("Required conversion tool {name} is missing. Reinstall Malafaty to restore it.")
                }
            }
            else { format!("{name}: {e}") }
        })?;
    let status = loop {
        if cancel.load(Ordering::Acquire) {
            let _ = process.kill();
            let _ = process.wait();
            return Err("Cancelled".into());
        }
        if let Some(status) = process.try_wait().map_err(err)? {
            break status;
        }
        std::thread::sleep(Duration::from_millis(35));
    };
    use std::io::{Read, Seek, SeekFrom};
    let mut data = Vec::new();
    if !status.success() {
        let mut errors = errors;
        errors.seek(SeekFrom::Start(0)).map_err(err)?;
        errors.take(1200).read_to_end(&mut data).map_err(err)?;
        let details = String::from_utf8_lossy(&data);
        let details = details.trim();
        if name == python() && details.contains("No module named") {
            return Err("The PDF engine is incomplete. Reinstall Malafaty to restore its bundled libraries.".into());
        }
        return Err(if details.is_empty() {
            format!("{name} exited with {status}.")
        } else {
            details.to_owned()
        });
    }
    let mut result = result;
    result.seek(SeekFrom::Start(0)).map_err(err)?;
    result.read_to_end(&mut data).map_err(err)?;
    Ok(data)
}

fn once(name: &str, args: &[OsString]) -> Result<Vec<u8>, String> {
    capture(name, args, &AtomicBool::new(false))
}

const PDF_ENGINE: &str = include_str!("../engine/pdf_tools.py");

struct PdfReaderWorker {
    child: Child,
    output: BufReader<ChildStdout>,
    errors: fs::File,
    _directory: tempfile::TempDir,
}

impl PdfReaderWorker {
    fn start() -> Result<Self, String> {
        let directory = tempfile::tempdir().map_err(err)?;
        let script = directory.path().join("reader.py");
        fs::write(&script, PDF_ENGINE).map_err(err)?;
        let errors = tempfile::tempfile().map_err(err)?;
        let mut child = command(python())
            .arg(script)
            .arg("--reader")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(errors.try_clone().map_err(err)?)
            .spawn()
            .map_err(err)?;
        let output = BufReader::new(
            child
                .stdout
                .take()
                .ok_or("PDF reader output is unavailable.")?,
        );
        Ok(Self {
            child,
            output,
            errors,
            _directory: directory,
        })
    }

    fn call(&mut self, request: &serde_json::Value) -> Result<ReaderResponse, String> {
        let input = self
            .child
            .stdin
            .as_mut()
            .ok_or("PDF reader input is unavailable.")?;
        serde_json::to_writer(&mut *input, request).map_err(err)?;
        input
            .write_all(b"\n")
            .and_then(|_| input.flush())
            .map_err(err)?;
        let mut line = String::new();
        if self.output.read_line(&mut line).map_err(err)? == 0 {
            use std::io::{Read, Seek, SeekFrom};
            let size = self.errors.metadata().map_err(err)?.len();
            self.errors
                .seek(SeekFrom::Start(size.saturating_sub(4096)))
                .map_err(err)?;
            let mut bytes = Vec::new();
            (&self.errors)
                .take(4096)
                .read_to_end(&mut bytes)
                .map_err(err)?;
            let details = String::from_utf8_lossy(&bytes);
            return Err(format!(
                "The PDF reader stopped. {}",
                details
                    .lines()
                    .last()
                    .unwrap_or("Check the installed PDF runtime.")
            ));
        }
        serde_json::from_str(&line).map_err(err)
    }
}

impl Drop for PdfReaderWorker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Deserialize)]
struct ReaderResponse {
    value: Option<serde_json::Value>,
    error: Option<String>,
}

static PDF_READER: Mutex<Option<PdfReaderWorker>> = Mutex::new(None);

fn reader_request<T: serde::de::DeserializeOwned>(request: serde_json::Value) -> Result<T, String> {
    let mut worker = PDF_READER.lock().map_err(err)?;
    if worker.is_none() {
        *worker = Some(PdfReaderWorker::start()?);
    }
    let response = worker.as_mut().expect("PDF worker started").call(&request);
    match response {
        Ok(ReaderResponse {
            value: Some(value), ..
        }) => serde_json::from_value(value).map_err(err),
        Ok(response) => Err(response
            .error
            .unwrap_or_else(|| "The PDF reader returned no data.".into())),
        Err(error) => {
            *worker = None;
            Err(error)
        }
    }
}

#[cfg(any(target_os = "linux", test))]
mod poppler;

pub fn reader_sizes(path: &Path) -> Result<Vec<(f64, f64)>, String> {
    pdf(path)?;
    let result = reader_request(serde_json::json!({"operation":"info", "input":path}));
    #[cfg(target_os = "linux")]
    let result =
        result.or_else(|error| poppler::sizes(path).map_err(|other| format!("{error}\n{other}")));
    result
}

pub fn reader_preview(path: &Path, page: u32, rotation: u32, limit: u32) -> Result<String, String> {
    pdf(path)?;
    if ![0, 90, 180, 270].contains(&rotation) {
        return Err("Invalid PDF page rotation.".into());
    }
    let limit = limit.clamp(320, 2400);
    let result = reader_request(
        serde_json::json!({"operation":"preview", "input":path, "page":page,
        "rotation":rotation, "limit":limit}),
    );
    #[cfg(target_os = "linux")]
    let result = result.or_else(|error| {
        poppler::preview(path, page, rotation, limit).map_err(|other| format!("{error}\n{other}"))
    });
    result
}

pub fn reader_text_boxes(path: &Path, page: u32, ocr: bool) -> Result<serde_json::Value, String> {
    pdf(path)?;
    if ocr {
        let bytes = pdf_task(
            serde_json::json!({"operation":"scan-geometry","input":path,"page":page}),
            &AtomicBool::new(false),
        )?;
        return serde_json::from_slice(&bytes).map_err(err);
    }
    reader_request(serde_json::json!({"operation":"text-boxes","input":path,"page":page}))
}

fn pdf_task(request: serde_json::Value, cancel: &AtomicBool) -> Result<Vec<u8>, String> {
    let dir = tempfile::tempdir().map_err(err)?;
    let script = dir.path().join("pdf_tools.py");
    let config = dir.path().join("request.json");
    fs::write(&script, PDF_ENGINE).map_err(err)?;
    fs::write(
        dir.path().join("pdf_extra.py"),
        include_str!("../engine/pdf_extra.py"),
    )
    .map_err(err)?;
    serde_json::to_writer(fs::File::create(&config).map_err(err)?, &request).map_err(err)?;
    capture(python(), &[path_arg(&script), path_arg(&config)], cancel)
}

pub fn pdf_tool_info(path: &Path, tool: &str) -> Result<serde_json::Value, String> {
    pdf(path)?;
    let bytes = pdf_task(
        serde_json::json!({"operation":"tool-info","input":path,"tool":tool}),
        &AtomicBool::new(false),
    )?;
    serde_json::from_slice(&bytes).map_err(err)
}

// Render a review page with the same engine and options used by Save.
// Only image bytes leave this scope. The temporary PDF never enters the queue.
pub fn preview_pdf_tool(
    input: &Path,
    tool: &str,
    options: serde_json::Value,
    page: u32,
) -> Result<(u32, u32, String), String> {
    let dir = tempfile::tempdir().map_err(err)?;
    let result = apply_pdf_tool(input, &dir.path().join("review.pdf"), tool, options)?;
    let total = pdf_pages(&result)?;
    let current = page.clamp(1, total);
    Ok((current, total, pdf_page_image(&result, current, 0)?))
}

pub fn apply_pdf_tool(
    input: &Path,
    output: &Path,
    tool: &str,
    options: serde_json::Value,
) -> Result<PathBuf, String> {
    pdf(input)?;
    if !output.is_absolute() || extension(output) != "pdf" || output.exists() {
        return Err("Choose a new PDF filename to protect your existing files.".into());
    }
    let temporary = tempfile::tempdir().map_err(err)?;
    let ready = temporary.path().join("tool.pdf");
    pdf_task(
        serde_json::json!({"operation":"tool-save","input":input,"output":ready,"tool":tool,"options":options}),
        &AtomicBool::new(false),
    )?;
    let folder = output.parent().ok_or("Select an output folder.")?;
    let name = output
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or("Invalid output name.")?;
    save_output(&ready, folder, name, "pdf")
}

const OCR_LANGUAGES: [&str; 3] = ["eng", "ara", "fra"];

pub fn ocr_languages() -> Result<Vec<&'static str>, String> {
    let output = once("tesseract", &args(&["--list-langs"]))?;
    let lines = String::from_utf8_lossy(&output);
    Ok(OCR_LANGUAGES
        .into_iter()
        .filter(|code| lines.lines().any(|line| line.trim() == *code))
        .collect())
}

pub fn detect() -> Vec<String> {
    let mut engines = Vec::new();
    if once(python(), &args(&["-c", "import pypdf, pypdfium2"])).is_ok() {
        engines.push("PDF tools and PDFium".into());
    }
    for (name, label) in [("pandoc", "Pandoc"), ("magick", "ImageMagick")] {
        if component_available(name) {
            engines.push(label.into());
        }
    }
    if once("tesseract", &args(&["--version"])).is_ok() {
        engines.push("Tesseract OCR".into());
    }
    engines
}

fn pdf(path: &Path) -> Result<(), String> {
    if extension(path) != "pdf" {
        return Err("Choose a PDF file.".into());
    }
    Ok(())
}

pub fn pdf_pages(path: &Path) -> Result<u32, String> {
    pdf(path)?;
    let value = pdf_task(
        serde_json::json!({"operation":"count","input":path}),
        &AtomicBool::new(false),
    )?;
    let count: u32 = String::from_utf8_lossy(&value)
        .trim()
        .parse()
        .map_err(err)?;
    if !(1..=10000).contains(&count) {
        return Err("This PDF contains an unsupported number of pages.".into());
    }
    Ok(count)
}

fn render_pdf(
    input: &Path,
    output: &Path,
    page: u32,
    rotation: u32,
    limit: u32,
    cancel: &AtomicBool,
) -> Result<(), String> {
    pdf(input)?;
    if !(1..=10000).contains(&page) || ![0, 90, 180, 270].contains(&rotation) {
        return Err("Invalid page or rotation.".into());
    }
    pdf_task(serde_json::json!({"operation":"render","input":input,"output":output,"page":page,"rotation":rotation,"limit":limit}),cancel).map(drop)
}

pub fn pdf_page_image(path: &Path, page: u32, rotation: u32) -> Result<String, String> {
    let dir = tempfile::tempdir().map_err(err)?;
    let output = dir.path().join("page.png");
    render_pdf(path, &output, page, rotation, 1500, &AtomicBool::new(false))?;
    Ok(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(fs::read(output).map_err(err)?)
    ))
}

fn extract_pdf_text(path: &Path, output: &Path, cancel: &AtomicBool) -> Result<(), String> {
    pdf(path)?;
    pdf_task(
        serde_json::json!({"operation":"text","input":path,"output":output}),
        cancel,
    )
    .map(drop)
}

pub fn find_pdf_text(path: &Path, query: &str) -> Result<Vec<usize>, String> {
    let directory = tempfile::tempdir().map_err(err)?;
    let output = directory.path().join("text.txt");
    extract_pdf_text(path, &output, &AtomicBool::new(false))?;
    let text = fs::read_to_string(output).map_err(err)?;
    let needle = query.to_lowercase();
    Ok(text
        .split('\x0c')
        .enumerate()
        .filter_map(|(index, page)| page.to_lowercase().contains(&needle).then_some(index + 1))
        .collect())
}

pub fn component_available(name: &str) -> bool {
    let (flag, expected) = match name {
        "pandoc" => ("--version", "pandoc"),
        "magick" => ("-version", "ImageMagick"),
        _ => return false,
    };
    once(name, &args(&[flag]))
        .is_ok_and(|output| String::from_utf8_lossy(&output).contains(expected))
}

fn built_in_image(input: &Path, output: &Path, task: &Task) -> Result<(), String> {
    let mut bitmap = image::ImageReader::open(input)
        .map_err(err)?
        .with_guessed_format()
        .map_err(err)?
        .decode()
        .map_err(err)?;
    let width = task.width.filter(|w| (1..=16000).contains(w)).or_else(|| {
        let percent = task
            .preset
            .as_deref()?
            .strip_suffix('%')?
            .parse::<u32>()
            .ok()?;
        if !(1..=100).contains(&percent) {
            return None;
        }
        Some((u64::from(bitmap.width()) * u64::from(percent) / 100).max(1) as u32)
    });
    if let Some(width) = width {
        let height =
            (u64::from(bitmap.height()) * u64::from(width) / u64::from(bitmap.width())).max(1);
        if u64::from(width) * height > 80_000_000 || height > 32000 {
            return Err("The resized image would be too large.".into());
        }
        bitmap = bitmap.resize_exact(width, height as u32, image::imageops::FilterType::Lanczos3);
    }
    if extension(output) == "jpg" {
        let mut rgb = bitmap.to_rgb8();
        if let Some(alpha) = bitmap.as_rgba8() {
            for (dst, src) in rgb.pixels_mut().zip(alpha.pixels()) {
                let opacity = u32::from(src[3]);
                for channel in 0..3 {
                    dst[channel] =
                        ((u32::from(src[channel]) * opacity + 255 * (255 - opacity) + 127) / 255)
                            as u8;
                }
            }
        }
        let file = fs::File::create(output).map_err(err)?;
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(
            file,
            task.quality.unwrap_or(85).clamp(1, 100),
        );
        return encoder.encode_image(&rgb).map_err(err);
    }
    bitmap.save(output).map_err(err)
}

pub fn installation_issues() -> Vec<String> {
    let mut issues = Vec::new();
    #[cfg(windows)]
    if let Err(error) = tauri::webview_version() {
        issues.push(format!("Microsoft Edge WebView2: {error}"));
    }
    #[cfg(windows)]
    if let Some(root) = engine_root() {
        for (label, relative) in [
            ("Python", "python/python.exe"),
            ("PDF libraries", "site-packages/pypdf/__init__.py"),
            ("Tesseract", "tesseract/tesseract.exe"),
        ] {
            if !root.join(relative).is_file() {
                issues.push(format!("Bundled {label} is missing."));
            }
        }
    }
    let probes: &[(&str, &str, &[&str])] = &[
        ("PDF and HEIC libraries", python(), &["-c", "import pypdf, pypdfium2, pdfplumber, docx, openpyxl, reportlab, cryptography, pillow_heif; from PIL import Image; pillow_heif.libheif_info()"]),
        #[cfg(not(windows))]
        ("Pandoc", "pandoc", &["--version"]),
        #[cfg(not(windows))]
        ("ImageMagick", "magick", &["-version"]),
        #[cfg(target_os = "linux")]
        ("PDF fallback reader", "pdfinfo", &["-v"]),
        #[cfg(target_os = "linux")]
        ("PDF fallback renderer", "pdftoppm", &["-v"]),
    ];
    for (label, executable, options) in probes {
        if let Err(error) = once(executable, &args(options)) {
            issues.push(format!("{label}: {error}"));
        }
    }
    match ocr_languages() {
        Ok(languages) => {
            for language in OCR_LANGUAGES {
                if !languages.contains(&language) {
                    issues.push(format!("Tesseract language data is missing: {language}."));
                }
            }
        }
        Err(error) => issues.push(format!("Tesseract: {error}")),
    }
    issues
}

pub fn self_test() -> Result<(), String> {
    let directory = tempfile::tempdir().map_err(err)?;
    let input = directory.path().join("test.png");
    let processed = directory.path().join("test.jpg");
    image::RgbImage::from_pixel(4, 4, image::Rgb([60u8, 100u8, 140u8]))
        .save(&input)
        .map_err(err)?;
    let task = serde_json::from_value(serde_json::json!({
        "id": "smoke", "operation": "convert", "files": [&input], "target": "jpg", "width": 2
    }))
    .map_err(err)?;
    built_in_image(&input, &processed, &task)?;
    let bitmap = image::open(&processed).map_err(err)?;
    if bitmap.width() != 2 || bitmap.height() != 2 {
        return Err("Converted dimensions did not match.".into());
    }
    let one = save_output(&processed, directory.path(), "copy", "jpg")?;
    let two = save_output(&processed, directory.path(), "copy", "jpg")?;
    if one == two || !input.is_file() || !one.is_file() || !two.is_file() {
        return Err("Output creation did not preserve existing files.".into());
    }
    let cancel = AtomicBool::new(false);
    pdf_task(
        serde_json::json!({"operation":"self-test","directory":directory.path()}),
        &cancel,
    )?;
    let pdf = directory.path().join("original.pdf");
    if reader_sizes(&pdf)?.len() != 2 {
        return Err("Installed PDF reader could not read the fixture.".into());
    }
    let preview = reader_preview(&pdf, 1, 0, 850)?;
    if !preview.starts_with("data:image/jpeg;base64,") || preview.len() < 500 {
        return Err("Installed PDF viewer returned an empty page preview.".into());
    }
    for target in ["docx", "xlsx"] {
        let conversion = serde_json::from_value(serde_json::json!({
            "id":"pdf-export", "operation":"convert", "files":[&pdf], "target":target
        }))
        .map_err(err)?;
        let output = simple_convert(&conversion, &pdf, directory.path(), 0, &cancel)?;
        if fs::metadata(output).map_err(err)?.len() == 0 {
            return Err(format!("Empty {target} export."));
        }
    }
    if !cfg!(windows) || component_available("pandoc") {
        let markdown = directory.path().join("sample.md");
        fs::write(&markdown, "# Malafaty markup smoke test").map_err(err)?;
        let html = once("pandoc", &[path_arg(&markdown), "-t".into(), "html".into()])?;
        if !String::from_utf8_lossy(&html).contains("<h1") {
            return Err("Pandoc did not convert the Markdown heading.".into());
        }
    }
    if !cfg!(windows) || component_available("magick") {
        let svg = directory.path().join("sample.svg");
        let png = directory.path().join("vector.png");
        fs::write(&svg, r#"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>"#).map_err(err)?;
        once("magick", &[path_arg(&svg), path_arg(&png)])?;
        image::open(&png).map_err(err)?;
    }
    let heic = directory.path().join("sample.heic");
    let heic_fixture = "from PIL import Image; from pillow_heif import register_heif_opener; import sys; register_heif_opener(); Image.new('RGB', (32, 32), 'red').save(sys.argv[1], format='HEIF')";
    once(
        python(),
        &["-c".into(), heic_fixture.into(), path_arg(&heic)],
    )?;
    let heic_conversion = serde_json::from_value(serde_json::json!({
        "id":"heic-export", "operation":"convert", "files":[&heic], "target":"png"
    }))
    .map_err(err)?;
    let converted_heic = simple_convert(&heic_conversion, &heic, directory.path(), 1, &cancel)?;
    image::open(converted_heic).map_err(err)?;
    let cropped = directory.path().join("cropped.pdf");
    apply_pdf_tool(
        &pdf,
        &cropped,
        "crop",
        serde_json::json!({"left":12,"right":12,"top":12,"bottom":12}),
    )?;
    let (page, total, review) = preview_pdf_tool(
        &pdf,
        "numbers",
        serde_json::json!({
            "start":1,"position":"bottom-center","size":12,"text":"{page}","color":"#343740"
        }),
        2,
    )?;
    if page != 2 || total != 2 || !review.starts_with("data:image/png;base64,") {
        return Err("The PDF review did not render the selected page.".into());
    }
    let recognized = recognize(&directory.path().join("page.png"), "eng", None, 0, &cancel)?;
    if !recognized.to_lowercase().contains("ocr test 12345") {
        return Err(format!(
            "OCR self-test returned unexpected text: {recognized}"
        ));
    }
    Ok(())
}

fn simple_convert(
    task: &Task,
    input: &Path,
    dir: &Path,
    index: usize,
    cancel: &AtomicBool,
) -> Result<PathBuf, String> {
    let target = task.target.as_deref().ok_or("Select an output format.")?;
    let ext = extension(input);
    let allowed = [
        "pdf", "docx", "xlsx", "jpg", "png", "webp", "md", "html", "txt",
    ];
    if !allowed.contains(&target)
        || ((ext == target || (ext == "jpeg" && target == "jpg")) && task.operation == "convert")
    {
        return Err("Choose a different supported output format.".into());
    }
    let out = dir.join(format!("output_{index}.{target}"));
    // Fedora's ImageMagick may lack an HEVC decoder. Use the bundled HEIF
    // decoder for HEIC and rasterize SVG/AVIF before handing them to the PDF engine.
    let normalized = dir.join(format!("image_{index}.png"));
    let (input, ext) = match ext.as_str() {
        "heic" => {
            pdf_task(
                serde_json::json!({"operation":"heic-png","input":input,"output":normalized}),
                cancel,
            )?;
            (normalized.as_path(), "png".to_owned())
        }
        "svg" | "avif" if target == "pdf" => {
            capture(
                "magick",
                &[path_arg(input), "-flatten".into(), path_arg(&normalized)],
                cancel,
            )?;
            (normalized.as_path(), "png".to_owned())
        }
        _ => (input, ext),
    };
    if ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff"].contains(&ext.as_str())
        && ["jpg", "png", "webp"].contains(&target)
    {
        built_in_image(input, &out, task)?;
        return Ok(out);
    }
    if IMAGES.contains(&ext.as_str()) && ["jpg", "png", "webp"].contains(&target) {
        let mut command = vec![path_arg(input)];
        if let Some(width) = task.width.filter(|w| (1..=16000).contains(w)) {
            command.extend(["-resize".into(), format!("{width}x").into()]);
        } else if let Some(percent) = task
            .preset
            .as_deref()
            .and_then(|s| s.strip_suffix('%'))
            .and_then(|n| n.parse::<u32>().ok())
            .filter(|n| (1..=100).contains(n))
        {
            command.extend(["-resize".into(), format!("{percent}%").into()]);
        }
        command.extend([
            "-quality".into(),
            task.quality.unwrap_or(85).min(100).to_string().into(),
            path_arg(&out),
        ]);
        capture("magick", &command, cancel)?;
        return Ok(out);
    }
    if ext == "pdf" && target == "txt" {
        extract_pdf_text(input, &out, cancel)?;
        return Ok(out);
    }
    if ext == "pdf" && ["jpg", "png"].contains(&target) {
        render_pdf(input, &out, 1, 0, 2200, cancel)?;
        return Ok(out);
    }
    if IMAGES.contains(&ext.as_str()) && target == "pdf" {
        pdf_task(
            serde_json::json!({"operation":"image-pdf","input":input,"output":out}),
            cancel,
        )?;
        return Ok(out);
    }

    if ext == "pdf" && ["docx", "xlsx"].contains(&target) {
        let script = dir.join(if target == "docx" {
            "pdf_word.py"
        } else {
            "pdf_tables.py"
        });
        let code = if target == "docx" {
            include_str!("../engine/pdf_word.py")
        } else {
            include_str!("../engine/pdf_tables.py")
        };
        fs::write(&script, code).map_err(err)?;
        let arguments = if target == "docx" {
            let mut parameters = vec!["-c".into(), "import sys; sys.path.insert(0,sys.argv[1]); from pdf_word import convert_pdf_word; convert_pdf_word(sys.argv[2],sys.argv[3],int(sys.argv[4]),sys.argv[5]=='true')".into(),path_arg(dir),path_arg(input),path_arg(&out)];
            parameters.extend([
                "144".into(),
                task.preset
                    .as_deref()
                    .map(|preset| preset == "word-layout")
                    .unwrap_or(task.quality == Some(95))
                    .to_string()
                    .into(),
            ]);
            parameters
        } else {
            vec![path_arg(&script), path_arg(input), path_arg(&out)]
        };
        capture(python(), &arguments, cancel)?;
        return Ok(out);
    }
    if ext == "pdf" {
        return Err(
            "This PDF-to-format conversion is unavailable. Choose Word, Excel, text or an image."
                .into(),
        );
    }
    if ["md", "markdown", "html", "htm", "txt", "docx"].contains(&ext.as_str())
        && ["md", "html", "txt"].contains(&target)
    {
        let from = match ext.as_str() {
            "md" | "markdown" | "txt" => "markdown",
            "htm" | "html" => "html",
            _ => "docx",
        };
        let to = match target {
            "md" => "gfm",
            "txt" => "plain",
            _ => "html",
        };
        capture(
            "pandoc",
            &[
                "--from".into(),
                from.into(),
                "--to".into(),
                to.into(),
                "--standalone".into(),
                path_arg(input),
                "-o".into(),
                path_arg(&out),
            ],
            cancel,
        )?;
        return Ok(out);
    }
    if IMAGES.contains(&ext.as_str()) {
        return Err("Choose PNG, JPEG, WebP or PDF output for images.".into());
    }
    Err("No local engine supports this input/output combination.".into())
}

fn valid_range(text: &str) -> bool {
    !text.is_empty()
        && text.split(',').all(|part| {
            let chunk: Vec<_> = part.trim().split('-').collect();
            (1..=2).contains(&chunk.len())
                && chunk
                    .iter()
                    .all(|n| n.trim().parse::<u32>().map(|v| v > 0).unwrap_or(false))
        })
}
fn page_command(
    items: &[(&Path, String)],
    output: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    pdf_task(
        serde_json::json!({"operation":"merge","inputs":items,"output":output}),
        cancel,
    )
    .map(drop)
}

fn apply_pages(
    input: &Path,
    output: &Path,
    pages: &[u32],
    rotations: &[u32],
    overlays: HashMap<u32, String>,
    cancel: &AtomicBool,
) -> Result<(), String> {
    pdf(input)?;
    if pages.is_empty()
        || pages.len() != rotations.len()
        || rotations.iter().any(|r| ![0, 90, 180, 270].contains(r))
    {
        return Err("Choose at least one page and valid rotations.".into());
    }
    pdf_task(
        serde_json::json!({"operation":"organize","input":input,"output":output,
        "pages":pages,"rotations":rotations,"overlays":overlays}),
        cancel,
    )
    .map(drop)
}

pub fn save_pdf_edits(output: &Path, edits: &mut [PdfEdit]) -> Result<PathBuf, String> {
    if !output.is_absolute() || extension(output) != "pdf" || output.exists() {
        return Err("Choose a new PDF filename to protect your existing files.".into());
    }
    if edits.is_empty() {
        return Err("Keep at least one page.".into());
    }
    let mut sources = HashMap::new();
    for edit in edits.iter_mut() {
        if ![0, 90, 180, 270].contains(&edit.rotation)
            || !(1.0..=200_000.0).contains(&edit.width)
            || !(1.0..=200_000.0).contains(&edit.height)
            || (edit.redact && edit.overlay.is_none())
        {
            return Err("Invalid PDF page edit.".into());
        }
        if let Some(source) = &mut edit.source {
            if !sources.contains_key(source) {
                let validated = validate_input(source)?;
                pdf(&validated)?;
                sources.insert(source.clone(), validated);
            }
            *source = sources[source].clone();
        }
    }
    let temporary = tempfile::tempdir().map_err(err)?;
    let ready = temporary.path().join("edited.pdf");
    pdf_task(
        serde_json::json!({"operation":"edit","output":ready,"edits":edits}),
        &AtomicBool::new(false),
    )?;
    let folder = output.parent().ok_or("Select an output folder.")?;
    let name = output
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or("Invalid output name.")?;
    save_output(&ready, folder, name, "pdf")
}

pub fn save_annotated(
    input: &Path,
    output: &Path,
    pages: &[u32],
    rotations: &[u32],
    overlays: Vec<Overlay>,
) -> Result<(), String> {
    if !output.is_absolute() || extension(output) != "pdf" || output.exists() {
        return Err("Choose a new PDF filename to protect your existing files.".into());
    }
    let dir = tempfile::tempdir().map_err(err)?;
    let ready = dir.path().join("edited.pdf");
    apply_pages(
        input,
        &ready,
        pages,
        rotations,
        overlays.into_iter().map(|o| (o.page, o.data)).collect(),
        &AtomicBool::new(false),
    )?;
    let folder = output.parent().ok_or("Select an output folder.")?;
    let name = output
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or("Invalid output name.")?;
    save_output(&ready, folder, name, "pdf").map(drop)
}

fn protect(task: &Task, input: &Path, output: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let mut random = [0u8; 24];
    getrandom::fill(&mut random).map_err(err)?;
    pdf_task(serde_json::json!({"operation":"protect","mode":task.operation,"input":input,"output":output,
        "password":task.password,"owner":STANDARD.encode(random),
        "bits":task.encryption,"permissions":task.permissions}),cancel).map(drop)
}

fn compress(input: &Path, output: &Path, preset: &str, cancel: &AtomicBool) -> Result<(), String> {
    pdf_task(
        serde_json::json!({"operation":"compress","input":input,"output":output,"preset":preset}),
        cancel,
    )
    .map(drop)
}

fn recognize(
    input: &Path,
    language: &str,
    page: Option<u32>,
    rotation: u32,
    cancel: &AtomicBool,
) -> Result<String, String> {
    if !["eng", "ara", "eng+ara", "fra"].contains(&language) {
        return Err("Choose a supported OCR language.".into());
    }
    let dir = tempfile::tempdir().map_err(err)?;
    let picture = dir.path().join("scan.png");
    let mut output = Vec::new();
    let count = if extension(input) == "pdf" {
        pdf_pages(input)?
    } else {
        0
    };
    let selection = match page {
        Some(page) if (1..=count).contains(&page) => page..=page,
        Some(_) => return Err("OCR page is outside the PDF.".into()),
        None => 1..=count.max(1),
    };
    for number in selection {
        let path = if count > 0 {
            render_pdf(input, &picture, number, rotation, 2400, cancel)?;
            &picture
        } else {
            input
        };
        let data = capture(
            "tesseract",
            &[
                path_arg(path),
                "stdout".into(),
                "-l".into(),
                language.into(),
            ],
            cancel,
        )?;
        output.push(String::from_utf8_lossy(&data).trim().to_string());
    }
    Ok(output.join("\n\n"))
}

pub fn run(app: &AppHandle, task: Task, cancel: &AtomicBool) -> Result<ResultFiles, String> {
    let files = task
        .files
        .iter()
        .map(|path| validate_input(path))
        .collect::<Result<Vec<_>, _>>()?;
    let input = files.first().ok_or("Add at least one input file.")?;
    if task.operation == "ocr-pdf" {
        if extension(input) != "pdf" && !IMAGES.contains(&extension(input).as_str()) {
            return Err("Choose a PDF or an image for OCR.".into());
        }
        let text = recognize(
            input,
            task.language.as_deref().unwrap_or("eng"),
            task.pages.as_ref().and_then(|pages| pages.first()).copied(),
            task.rotations
                .as_ref()
                .and_then(|rotations| rotations.first())
                .copied()
                .unwrap_or(0),
            cancel,
        )?;
        return Ok(ResultFiles {
            outputs: Vec::new(),
            text: Some(text),
        });
    }
    let folder = output_folder(app, task.folder.clone())?;
    let dir = tempfile::tempdir().map_err(err)?;
    let single = dir.path().join("result.pdf");
    let file_stem = |path: &Path| {
        path.file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    };
    let mut converted: Vec<(PathBuf, String, String)> = Vec::new();
    match task.operation.as_str() {
        "convert" | "batch" => {
            let target = task.target.as_deref().ok_or("Select an output format.")?;
            for (index, file) in files.iter().enumerate() {
                let out = simple_convert(&task, file, dir.path(), index, cancel)?;
                let name = task
                    .name
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("{filename}_converted")
                    .replace("{filename}", &file_stem(file));
                converted.push((out, name, target.to_string()));
            }
        }
        "merge-pdf" => {
            if files.len() < 2 {
                return Err("Add at least two PDFs.".into());
            }
            let ranges = task.ranges.as_deref().unwrap_or(&[]);
            let ordered = files
                .iter()
                .enumerate()
                .map(|(i, path)| {
                    pdf(path)?;
                    let range = ranges.get(i).map(|v| v.trim()).unwrap_or("");
                    if !range.is_empty() && !valid_range(range) {
                        return Err("Use a valid page range, such as 1-3.".to_string());
                    }
                    Ok((path.as_path(), range.to_string()))
                })
                .collect::<Result<Vec<_>, _>>()?;
            page_command(&ordered, &single, cancel)?;
            converted.push((
                single,
                task.name.unwrap_or("Merged.pdf".into()),
                "pdf".into(),
            ));
        }
        "split-pdf" => {
            pdf(input)?;
            let ranges = task.ranges.unwrap_or_default();
            if ranges.is_empty()
                || ranges.len() > 1000
                || ranges.iter().any(|range| !valid_range(range))
            {
                return Err("Enter up to 1,000 valid page ranges.".into());
            }
            for (index, range) in ranges.into_iter().enumerate() {
                let out = dir.path().join(format!("split-{index}.pdf"));
                page_command(&[(input, range)], &out, cancel)?;
                converted.push((
                    out,
                    format!("{}_part_{}", file_stem(input), index + 1),
                    "pdf".into(),
                ));
            }
        }
        "compress-pdf" => {
            for (index, path) in files.iter().enumerate() {
                pdf(path)?;
                let out = dir.path().join(format!("compressed-{index}.pdf"));
                compress(
                    path,
                    &out,
                    task.preset.as_deref().unwrap_or("recommended"),
                    cancel,
                )?;
                converted.push((out, format!("{}_compressed", file_stem(path)), "pdf".into()));
            }
        }
        "organize-pages" => {
            apply_pages(
                input,
                &single,
                task.pages.as_deref().unwrap_or(&[]),
                task.rotations.as_deref().unwrap_or(&[]),
                HashMap::new(),
                cancel,
            )?;
            converted.push((single, format!("{}_edited", file_stem(input)), "pdf".into()));
        }
        "protect" | "unlock" => {
            pdf(input)?;
            protect(&task, input, &single, cancel)?;
            converted.push((
                single,
                format!(
                    "{}_{}",
                    file_stem(input),
                    if task.operation == "unlock" {
                        "unlocked"
                    } else {
                        "protected"
                    }
                ),
                "pdf".into(),
            ));
        }
        _ => return Err("Unknown operation.".into()),
    }
    if cancel.load(Ordering::Acquire) {
        return Err("Cancelled".into());
    }
    let mut result = ResultFiles::default();
    for (temp, name, ext) in converted {
        match save_output(&temp, &folder, &name, &ext) {
            Ok(path) => result.outputs.push(path),
            Err(e) => {
                for output in result.outputs {
                    let _ = fs::remove_file(output);
                }
                return Err(e);
            }
        }
    }
    Ok(result)
}
