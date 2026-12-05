use super::*;
use std::{ffi::{OsStr, OsString}, process::{Command, Stdio}, time::Duration};

fn args(list: &[&str]) -> Vec<OsString> { list.iter().map(OsString::from).collect() }
fn path_arg(path: &Path) -> OsString { path.as_os_str().to_owned() }
fn option_path(option: &str, path: &Path) -> OsString {
    let mut value = OsString::from(option);
    value.push(path);
    value
}
fn program(name: &str) -> PathBuf {
    #[cfg(windows)]
    if name == "soffice" {
        for prefix in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(root) = std::env::var_os(prefix) {
                let path = PathBuf::from(root).join("LibreOffice").join("program").join("soffice.exe");
                if path.is_file() { return path; }
            }
        }
    }
    #[cfg(windows)]
    if name == "python" {
        if let Some(root) = std::env::var_os("LOCALAPPDATA") {
            let path = PathBuf::from(root).join("Python").join("bin").join("python.exe");
            if path.is_file() { return path; }
        }
    }
    PathBuf::from(name)
}

fn command(name: &str) -> Command {
    let mut cmd = Command::new(program(name));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn capture(name: &str, arguments: &[OsString], cancel: &AtomicBool) -> Result<Vec<u8>, String> {
    if cancel.load(Ordering::Acquire) { return Err("Cancelled".into()); }
    let result = tempfile::tempfile().map_err(err)?;
    let errors = tempfile::tempfile().map_err(err)?;
    let mut process = command(name)
        .args(arguments)
        .stdin(Stdio::null())
        .stdout(result.try_clone().map_err(err)?)
        .stderr(errors.try_clone().map_err(err)?)
        .spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound { format!("{name} is required. Install it locally and add it to PATH.") }
            else { format!("{name}: {e}") }
        })?;
    let status = loop {
        if cancel.load(Ordering::Acquire) {
            let _ = process.kill(); let _ = process.wait();
            return Err("Cancelled".into());
        }
        if let Some(status) = process.try_wait().map_err(err)? { break status; }
        std::thread::sleep(Duration::from_millis(35));
    };
    use std::io::{Read, Seek, SeekFrom};
    let mut data = Vec::new();
    if !status.success() && !(name == "qpdf" && status.code() == Some(3)) {
        if name == "qpdf" && arguments.iter().any(|arg|arg.to_string_lossy().starts_with("--password=")||arg.to_string_lossy().starts_with("--user-password=")) {
            return Err("The PDF password operation failed. Check the password and the installed qpdf version.".into());
        }
        let mut errors = errors;
        errors.seek(SeekFrom::Start(0)).map_err(err)?;
        errors.take(1200).read_to_end(&mut data).map_err(err)?;
        return Err(format!("{name} exited with {}. {}", status, String::from_utf8_lossy(&data).trim()));
    }
    let mut result = result;
    result.seek(SeekFrom::Start(0)).map_err(err)?;
    result.read_to_end(&mut data).map_err(err)?;
    Ok(data)
}

fn once(name: &str, args: &[OsString]) -> Result<Vec<u8>, String> { capture(name, args, &AtomicBool::new(false)) }

pub fn detect() -> Vec<String> {
    let checks = [
        ("qpdf","--version","qpdf"),("soffice","--version","LibreOffice"),
        ("pandoc","--version","Pandoc"),("magick","-version","ImageMagick"),
        ("tesseract","--version","Tesseract"),("pdftoppm","-v","Poppler"),("gs","--version","Ghostscript")
    ];
    checks.iter().filter(|(name, arg, _)| once(name,&args(&[arg])).is_ok()).map(|(_,_,label)| (*label).into()).collect()
}

fn pdf(path: &Path) -> Result<(), String> {
    if extension(path) != "pdf" { return Err("Choose a PDF file.".into()); }
    Ok(())
}
pub fn pdf_pages(path: &Path) -> Result<u32, String> {
    pdf(path)?;
    let data = once("qpdf", &[OsString::from("--show-npages"), path_arg(path)])?;
    let num: u32 = String::from_utf8_lossy(&data).trim().parse().map_err(err)?;
    if num == 0 || num > 10000 { return Err("This PDF contains an unsupported number of pages.".into()); }
    Ok(num)
}
pub fn pdf_page_image(path: &Path, page: u32, rotation: u32) -> Result<String, String> {
    pdf(path)?;
    if page == 0 || page > 10000 { return Err("Invalid page number.".into()); }
    let dir = tempfile::tempdir().map_err(err)?;
    let base = dir.path().join("page");
    let page = page.to_string();
    let mut command = args(&["-f", &page, "-l", &page, "-scale-to", "1500", "-png", "-singlefile"]);
    command.extend([path_arg(path), path_arg(&base)]);
    once("pdftoppm", &command)?;
    let mut image = base.with_extension("png");
    if rotation != 0 {
        let rotated = dir.path().join("rotated.png");
        once("magick", &[path_arg(&image), "-rotate".into(), rotation.to_string().into(), path_arg(&rotated)])?;
        image = rotated;
    }
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(fs::read(image).map_err(err)?)))
}
pub fn find_pdf_text(path: &Path, query: &str) -> Result<Option<usize>, String> {
    pdf(path)?;
    let data = once("pdftotext", &[path_arg(path), "-".into()])?;
    let query = query.to_lowercase();
    Ok(String::from_utf8_lossy(&data).split('\x0c').position(|text|text.to_lowercase().contains(&query)).map(|n|n+1))
}

fn office(in_path: &Path, out_dir: &Path, target: &str, cancel: &AtomicBool) -> Result<PathBuf, String> {
    let profile = tempfile::tempdir().map_err(err)?;
    let profile = tauri::Url::from_directory_path(profile.path()).map_err(|_| "Cannot configure the office engine.")?;
    let args = [OsString::from(format!("-env:UserInstallation={profile}")),"--headless".into(),"--convert-to".into(),target.into(),
        "--outdir".into(),path_arg(out_dir),path_arg(in_path)];
    capture("soffice",&args,cancel)?;
    let output = out_dir.join(in_path.file_name().ok_or("Unknown input file name.")?).with_extension(target);
    if !output.is_file() { return Err("LibreOffice could not convert this file to the selected format.".into()); }
    Ok(output)
}

fn built_in_image(input: &Path, output: &Path, task: &Task) -> Result<(), String> {
    let mut bitmap = image::ImageReader::open(input).map_err(err)?
        .with_guessed_format().map_err(err)?.decode().map_err(err)?;
    let width = task.width.filter(|w| (1..=16000).contains(w)).or_else(|| {
        let percent = task.preset.as_deref()?.strip_suffix('%')?.parse::<u32>().ok()?;
        if !(1..=100).contains(&percent) {
            return None;
        }
        Some((u64::from(bitmap.width()) * u64::from(percent) / 100).max(1) as u32)
    });
    if let Some(width) = width {
        let height = (u64::from(bitmap.height()) * u64::from(width) / u64::from(bitmap.width())).max(1);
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
                    dst[channel] = ((u32::from(src[channel]) * opacity + 255 * (255 - opacity) + 127) / 255) as u8;
                }
            }
        }
        let file = fs::File::create(output).map_err(err)?;
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(file, task.quality.unwrap_or(85).clamp(1, 100));
        return encoder.encode_image(&rgb).map_err(err);
    }
    bitmap.save(output).map_err(err)
}

pub fn self_test() -> Result<(), String> {
    let directory = tempfile::tempdir().map_err(err)?;
    let input = directory.path().join("test.png");
    let processed = directory.path().join("test.jpg");
    image::RgbImage::from_pixel(4, 4, image::Rgb([60u8, 100u8, 140u8]))
        .save(&input).map_err(err)?;
    let task = serde_json::from_value(serde_json::json!({
        "id": "smoke", "operation": "convert", "files": [&input], "target": "jpg", "width": 2
    })).map_err(err)?;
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
    Ok(())
}

fn simple_convert(task:&Task, input:&Path, dir:&Path, index:usize, cancel:&AtomicBool) -> Result<PathBuf,String> {
    let target = task.target.as_deref().ok_or("Select an output format.")?;
    let ext = extension(input);
    let allowed = ["pdf","docx","odt","xlsx","ods","csv","pptx","odp","jpg","png","webp","md","html","txt"];
    if !allowed.contains(&target) || ((ext == target || (ext=="jpeg" && target=="jpg")) && task.operation=="convert") {
        return Err("Choose a different supported output format.".into());
    }
    let out = dir.join(format!("output_{index}.{target}"));
    if ["png","jpg","jpeg","webp","gif","bmp","tif","tiff"].contains(&ext.as_str())
        && ["jpg","png","webp"].contains(&target)
    {
        built_in_image(input, &out, task)?;
        return Ok(out);
    }
    if IMAGES.contains(&ext.as_str()) && ["jpg","png","webp","pdf"].contains(&target) {
        let mut command = vec![path_arg(input)];
        if let Some(width) = task.width.filter(|w|(1..=16000).contains(w)) {
            command.extend(["-resize".into(), format!("{width}x").into()]);
        } else if let Some(percent) = task.preset.as_deref().and_then(|s|s.strip_suffix('%')).and_then(|n|n.parse::<u32>().ok()).filter(|n|(1..=100).contains(n)) {
            command.extend(["-resize".into(), format!("{percent}%").into()]);
        }
        command.extend(["-quality".into(), task.quality.unwrap_or(85).min(100).to_string().into(), path_arg(&out)]);
        capture("magick", &command, cancel)?;
        return Ok(out);
    }
    if ext == "pdf" && target == "txt" {
        capture("pdftotext", &[path_arg(input), path_arg(&out)],cancel)?;
        return Ok(out);
    }
    if ext == "pdf" && ["jpg","png"].contains(&target) {
        let base = out.with_extension("");
        let mode = if target=="jpg" { "-jpeg" } else { "-png" };
        capture("pdftoppm", &[mode.into(), "-singlefile".into(), "-f".into(), "1".into(), path_arg(input),path_arg(&base)],cancel)?;
        return Ok(out);
    }
    if ext == "pdf" && ["docx","xlsx"].contains(&target) {
        let python = if cfg!(windows) { "python" } else { "python3" };
        let script = dir.join(if target=="docx" {"pdf_word.py"} else {"pdf_tables.py"});
        let code = if target=="docx" {include_str!("../engine/pdf_word.py")} else {include_str!("../engine/pdf_tables.py")};
        fs::write(&script, code).map_err(err)?;
        let arguments = if target=="docx" {
            let mut parameters = vec!["-c".into(), "import sys; sys.path.insert(0,sys.argv[1]); from pdf_word import convert_pdf_word; convert_pdf_word(sys.argv[2],sys.argv[3],int(sys.argv[4]),sys.argv[5]=='true')".into(),path_arg(dir),path_arg(input),path_arg(&out)];
            parameters.extend(["144".into(), (task.quality.unwrap_or(85)==95).to_string().into()]);
            parameters
        } else {vec![path_arg(&script),path_arg(input),path_arg(&out)]};
        capture(python,&arguments,cancel)?;
        return Ok(out);
    }
    if ext == "pdf" {
        return Err("This PDF-to-format conversion is unavailable. Choose Word, Excel, text or an image.".into());
    }
    if ["md","markdown","html","htm","txt","docx"].contains(&ext.as_str()) && ["md","html","txt"].contains(&target) {
        let from = match ext.as_str(){ "md"|"markdown"|"txt"=>"markdown","htm"|"html"=>"html",_=>"docx" };
        let to = match target { "md"=>"gfm", "txt"=>"plain", _=>"html" };
        capture("pandoc", &["--from".into(),from.into(),"--to".into(),to.into(), "--standalone".into(),path_arg(input), "-o".into(),path_arg(&out)], cancel)?;
        return Ok(out);
    }
    if IMAGES.contains(&ext.as_str()) { return Err("Choose PNG, JPEG, WebP or PDF output for images.".into()); }
    if ["pdf","docx","odt","xlsx","ods","csv","pptx","odp","html","txt"].contains(&target) {
        let profile = tempfile::tempdir_in(dir).map_err(err)?;
        return office(input,profile.path(),target,cancel).and_then(|file| {
            fs::rename(file,&out).map_err(err)?;
            Ok(out)
        });
    }
    Err("No local engine supports this input/output combination.".into())
}

fn valid_range(text:&str) -> bool {
    !text.is_empty() && text.split(',').all(|part| {
        let chunk:Vec<_> = part.trim().split('-').collect();
        (1..=2).contains(&chunk.len()) && chunk.iter().all(|n| n.trim().parse::<u32>().map(|v|v>0).unwrap_or(false))
    })
}
fn page_command(items: &[(&Path,String)], output: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let mut command = args(&["--empty","--pages"]);
    for (path,range) in items {
        command.push(path_arg(path));
        command.push(if range.is_empty() { "1-z".into() } else { range.replace(' ',"").into() });
    }
    command.extend(["--".into(),path_arg(output)]);
    capture("qpdf",&command,cancel).map(drop)
}

const PAGE_EDIT:&str = r#"
import sys, json, base64, fitz
src, dst, spec = sys.argv[1:]
with open(spec, encoding='utf-8') as f:
    cfg = json.load(f)
doc = fitz.open(src)
out = fitz.open()
for number, rotation in zip(cfg['pages'], cfg['rotations']):
    if number == 0:
        out.new_page()
    else:
        if number < 1 or number > len(doc): raise ValueError("Page out of range")
        out.insert_pdf(doc, from_page=number-1, to_page=number-1)
        page = out[-1]
        if str(number) in cfg['overlays']:
            page.insert_image(page.rect * page.derotation_matrix, stream=base64.b64decode(cfg['overlays'][str(number)]), overlay=True)
        page.set_rotation((page.rotation + rotation)%360)
out.save(dst, deflate=True)
"#;

fn apply_pages(input:&Path,output:&Path,pages:&[u32],rotations:&[u32],overlays:HashMap<u32,String>,cancel:&AtomicBool) -> Result<(),String> {
    pdf(input)?;
    if pages.is_empty() || pages.len()!=rotations.len() || rotations.iter().any(|r| ![0,90,180,270].contains(r)) {
        return Err("Choose at least one page and valid rotations.".into());
    }
    if pages.contains(&0) || !overlays.is_empty() {
        let config = tempfile::NamedTempFile::new().map_err(err)?;
        serde_json::to_writer(config.as_file(),&serde_json::json!({"pages":pages,"rotations":rotations,"overlays":overlays})).map_err(err)?;
        let py = if cfg!(windows) { "python" } else { "python3" };
        return capture(py,&["-c".into(),PAGE_EDIT.into(),path_arg(input),path_arg(output),path_arg(config.path())],cancel).map(drop);
    }
    let dir = tempfile::tempdir().map_err(err)?;
    let ordered = dir.path().join("ordered.pdf");
    let range = pages.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    page_command(&[(input,range)],&ordered,cancel)?;
    let mut command = vec![path_arg(&ordered)];
    for (index,value) in rotations.iter().enumerate().filter(|(_,v)| **v != 0) {
        command.push(format!("--rotate=+{value}:{}",index+1).into());
    }
    command.push(path_arg(output));
    capture("qpdf",&command,cancel).map(drop)
}

pub fn save_annotated(input:&Path,output:&Path,pages:&[u32],rotations:&[u32],overlays:Vec<Overlay>) -> Result<(),String> {
    if !output.is_absolute() || extension(output)!="pdf" || output.exists() {return Err("Choose a new PDF filename to protect your existing files.".into());}
    let dir = tempfile::tempdir().map_err(err)?;
    let ready = dir.path().join("edited.pdf");
    apply_pages(input,&ready,pages,rotations,overlays.into_iter().map(|o|(o.page,o.data)).collect(),&AtomicBool::new(false))?;
    let folder = output.parent().ok_or("Select an output folder.")?;
    let name = output.file_name().and_then(OsStr::to_str).ok_or("Invalid output name.")?;
    save_output(&ready,folder,name,"pdf").map(drop)
}

fn protect(task:&Task,input:&Path,output:&Path,cancel:&AtomicBool) -> Result<(),String> {
    let password = task.password.as_deref().unwrap_or("");
    if task.operation == "unlock" {
        if password.is_empty() {
            return capture("qpdf",&["--decrypt".into(),path_arg(input),path_arg(output)],cancel).map(drop);
        }
        let bytes = tempfile::NamedTempFile::new().map_err(err)?;
        fs::write(bytes.path(),password).map_err(err)?;
        return capture("qpdf",&[option_path("--password-file=",bytes.path()),"--decrypt".into(),path_arg(input),path_arg(output)],cancel).map(drop);
    }
    if password.is_empty() { return Err("Add a document password.".into()); }
    let mut random = [0u8; 24];
    getrandom::fill(&mut random).map_err(err)?;
    let owner = STANDARD.encode(random);
    let bits = if task.encryption==Some(128) {128} else {256};
    let permissions = task.permissions.as_deref().unwrap_or(&[]);
    let mut command = vec![path_arg(input),"--encrypt".into(),format!("--user-password={password}").into(),format!("--owner-password={owner}").into(),format!("--bits={bits}").into()];
    if bits == 128 { command.push("--use-aes=y".into()); }
    command.extend(args(&[
        if permissions.first()==Some(&true) {"--print=full"} else {"--print=none"},
        if permissions.get(1)==Some(&true) {"--extract=y"} else {"--extract=n"},
        if permissions.get(2)==Some(&true) {"--annotate=y"} else {"--annotate=n"},
        "--",
    ]));
    command.push(path_arg(output));
    capture("qpdf",&command,cancel).map(drop)
}

fn compress(input:&Path,output:&Path,preset:&str,cancel:&AtomicBool) -> Result<(),String> {
    if preset == "lossless" { return capture("qpdf",&["--stream-data=compress".into(),"--object-streams=generate".into(),"--recompress-flate".into(),path_arg(input),path_arg(output)],cancel).map(drop); }
    let gs = if cfg!(windows) {"gswin64c"} else {"gs"};
    let setting = if preset=="extreme" { "-dPDFSETTINGS=/screen" } else { "-dPDFSETTINGS=/ebook" };
    let mut command=args(&["-sDEVICE=pdfwrite","-dSAFER","-dBATCH","-dNOPAUSE",setting]);
    command.extend([option_path("-sOutputFile=",output),path_arg(input)]);
    capture(gs,&command,cancel).map(drop)
}

fn recognize(input:&Path,language:&str,cancel:&AtomicBool) -> Result<String,String> {
    if !["eng","ara","eng+ara","fra"].contains(&language) { return Err("Choose a supported OCR language.".into()); }
    let mut output=Vec::new();
    let dir=tempfile::tempdir().map_err(err)?;
    let mut paths=vec![input.to_path_buf()];
    if extension(input)=="pdf" {
        let base=dir.path().join("scan");
        capture("pdftoppm",&["-r".into(),"240".into(),"-png".into(),path_arg(input),path_arg(&base)],cancel)?;
        paths=fs::read_dir(dir.path()).map_err(err)?.filter_map(Result::ok).map(|entry|entry.path()).filter(|path|extension(path)=="png").collect();
        paths.sort();
    }
    for path in paths {
        let data=capture("tesseract",&[path_arg(&path),"stdout".into(),"-l".into(),language.into()],cancel)?;
        output.push(String::from_utf8_lossy(&data).trim().to_string());
    }
    Ok(output.join("\n\n"))
}

pub fn export_markdown_pdf(app:&AppHandle,html:&str,folder:Option<PathBuf>) -> Result<(),String> {
    let dir=tempfile::tempdir().map_err(err)?;
    let input=dir.path().join("malafaty-export.html");
    fs::write(&input,html).map_err(err)?;
    let output=office(&input,dir.path(),"pdf",&AtomicBool::new(false))?;
    save_output(&output,&output_folder(app,folder)?,"malafaty-export","pdf").map(drop)
}

pub fn run(app:&AppHandle,task:Task,cancel:&AtomicBool) -> Result<ResultFiles,String> {
    let files=task.files.iter().map(|path|validate_input(path)).collect::<Result<Vec<_>,_>>()?;
    let input=files.first().ok_or("Add at least one input file.")?;
    if task.operation=="ocr-pdf" {
        if extension(input)!="pdf" && !IMAGES.contains(&extension(input).as_str()) { return Err("Choose a PDF or an image for OCR.".into()); }
        let text=recognize(input,task.language.as_deref().unwrap_or("eng"),cancel)?;
        return Ok(ResultFiles{outputs:Vec::new(),text:Some(text)});
    }
    let folder=output_folder(app,task.folder.clone())?;
    let dir=tempfile::tempdir().map_err(err)?;
    let single=dir.path().join("result.pdf");
    let file_stem=|path:&Path|path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let mut converted:Vec<(PathBuf,String,String)>=Vec::new();
    match task.operation.as_str() {
        "convert"|"batch" => {
            let target=task.target.as_deref().ok_or("Select an output format.")?;
            for (index,file) in files.iter().enumerate() {
                let out=simple_convert(&task,file,dir.path(),index,cancel)?;
                let name=task.name.as_deref().filter(|s|!s.trim().is_empty()).unwrap_or("{filename}_converted").replace("{filename}",&file_stem(file));
                converted.push((out,name,target.to_string()));
            }
        }
        "merge-pdf" => {
            if files.len()<2 {return Err("Add at least two PDFs.".into());}
            let ranges=task.ranges.as_deref().unwrap_or(&[]);
            let ordered=files.iter().enumerate().map(|(i,path)| {
                pdf(path)?;
                let range=ranges.get(i).map(|v|v.trim()).unwrap_or("");
                if !range.is_empty()&&!valid_range(range) {return Err("Use a valid page range, such as 1-3.".to_string());}
                Ok((path.as_path(),range.to_string()))
            }).collect::<Result<Vec<_>,_>>()?;
            page_command(&ordered,&single,cancel)?;
            converted.push((single,task.name.unwrap_or("Merged.pdf".into()),"pdf".into()));
        }
        "split-pdf" => {
            pdf(input)?;
            let ranges=task.ranges.unwrap_or_default();
            if ranges.is_empty() || ranges.len()>1000 || ranges.iter().any(|range| !valid_range(range)) {return Err("Enter up to 1,000 valid page ranges.".into());}
            for (index,range) in ranges.into_iter().enumerate() {
                let out=dir.path().join(format!("split-{index}.pdf"));
                page_command(&[(input,range)],&out,cancel)?;
                converted.push((out,format!("{}_part_{}",file_stem(input),index+1),"pdf".into()));
            }
        }
        "compress-pdf" => {
            for (index,path) in files.iter().enumerate() {
                pdf(path)?;
                let out=dir.path().join(format!("compressed-{index}.pdf"));
                compress(path,&out,task.preset.as_deref().unwrap_or("recommended"),cancel)?;
                converted.push((out,format!("{}_compressed",file_stem(path)),"pdf".into()));
            }
        }
        "organize-pages" => {
            apply_pages(input,&single,task.pages.as_deref().unwrap_or(&[]),task.rotations.as_deref().unwrap_or(&[]),HashMap::new(),cancel)?;
            converted.push((single,format!("{}_edited",file_stem(input)),"pdf".into()));
        }
        "protect"|"unlock" => {
            pdf(input)?;
            protect(&task,input,&single,cancel)?;
            converted.push((single,format!("{}_{}",file_stem(input),if task.operation=="unlock" {"unlocked"}else{"protected"}),"pdf".into()));
        }
        _=>return Err("Unknown operation.".into())
    }
    if cancel.load(Ordering::Acquire) {return Err("Cancelled".into());}
    let mut result=ResultFiles::default();
    for (temp,name,ext) in converted {
        match save_output(&temp,&folder,&name,&ext) {
            Ok(path)=>result.outputs.push(path),
            Err(e)=>{
                for output in result.outputs {let _=fs::remove_file(output);}
                return Err(e);
            }
        }
    }
    Ok(result)
}
