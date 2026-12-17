use super::{args, err, once, path_arg, Path, STANDARD};
use base64::Engine as _;
use image::codecs::jpeg::JpegEncoder;

pub(super) fn sizes(path: &Path) -> Result<Vec<(f64, f64)>, String> {
    let mut options = args(&["-f", "1", "-l", "2147483647"]);
    options.push(path_arg(path));
    let info = once("pdfinfo", &options)?;
    let mut pages = Vec::new();
    for line in String::from_utf8_lossy(&info).lines() {
        let Some((label, value)) = line.split_once(':') else {
            continue;
        };
        let mut fields = label.split_whitespace();
        if fields.next() != Some("Page") {
            continue;
        }
        let field = fields.last();
        match field {
            Some("size") => {
                let mut dimensions = value.split_whitespace();
                let width: f64 = dimensions.next().unwrap_or("").parse().map_err(err)?;
                let height: f64 = dimensions.nth(1).unwrap_or("").parse().map_err(err)?;
                if !(width > 0.0 && height > 0.0) {
                    return Err("Invalid PDF page size.".into());
                }
                pages.push((width, height));
            }
            Some("rot") if matches!(value.trim(), "90" | "270") => {
                if let Some((width, height)) = pages.last_mut() {
                    std::mem::swap(width, height);
                }
            }
            _ => {}
        }
    }
    if pages.is_empty() {
        return Err("Poppler found no PDF pages.".into());
    }
    Ok(pages)
}

pub(super) fn preview(path: &Path, page: u32, rotation: u32, limit: u32) -> Result<String, String> {
    let page = page.to_string();
    let mut options = args(&[
        "-cropbox",
        "-f",
        &page,
        "-l",
        &page,
        "-singlefile",
        "-jpeg",
        "-scale-to",
        &limit.to_string(),
    ]);
    options.push(path_arg(path));
    // With no output prefix pdftoppm writes the JPEG to stdout.
    let mut jpeg = once("pdftoppm", &options)?;
    if rotation != 0 {
        let bitmap = image::load_from_memory(&jpeg).map_err(err)?;
        let rotated = match rotation {
            90 => bitmap.rotate90(),
            180 => bitmap.rotate180(),
            270 => bitmap.rotate270(),
            _ => return Err("Invalid PDF page rotation.".into()),
        };
        jpeg.clear();
        JpegEncoder::new_with_quality(&mut jpeg, 85)
            .encode_image(&rotated)
            .map_err(err)?;
    }
    if !jpeg.starts_with(&[0xff, 0xd8]) {
        return Err("Poppler returned an empty PDF preview.".into());
    }
    Ok(format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crop_and_intrinsic_rotation_match_the_preview() {
        // Use a small, self-contained two-page fixture and the installed Poppler tools.
        let Ok(_) = std::process::Command::new("pdfinfo").arg("-v").output() else {
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rotated sample.pdf");
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /CropBox [0 0 100 240] /Rotate 90 /Resources << >> >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> >>",
        ];
        let mut pdf = String::from("%PDF-1.4\n");
        let mut offsets = vec![];
        for (i, body) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            pdf.push_str(&format!("{} 0 obj\n{body}\nendobj\n", i + 1));
        }
        let xref = pdf.len();
        pdf.push_str("xref\n0 5\n0000000000 65535 f \n");
        for offset in offsets {
            pdf.push_str(&format!("{offset:010} 00000 n \n"));
        }
        pdf.push_str(&format!(
            "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
        ));
        std::fs::write(&path, pdf).unwrap();
        assert_eq!(sizes(&path).unwrap(), vec![(240., 100.), (300., 200.)]);
        for (rotation, wide) in [(0, true), (90, false), (180, true), (270, false)] {
            let data = preview(&path, 1, rotation, 600).unwrap();
            let jpeg = STANDARD.decode(data.split_once(',').unwrap().1).unwrap();
            let bitmap = image::load_from_memory(&jpeg).unwrap();
            assert_eq!(bitmap.width() > bitmap.height(), wide);
        }
    }
}
