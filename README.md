# Malafaty | ملفاتي

An open-source desktop app for Windows and Fedora. Edit PDFs, convert files, and recognize scanned text offline in an English or Arabic interface.

**[Download Malafaty](https://github.com/Yazansal/Malafaty/releases/latest)**

![Malafaty home screen](docs/screenshots/home.png)

## Install

- **Windows 10 or 11 (x64)** — Run the release installer. PDF tools, OCR and common image conversions are included. Optionally install Pandoc (markup and DOCX input) or ImageMagick (SVG and AVIF) during setup or later in **Settings > Manage**. Only missing optional tools you select and missing WebView2 need internet.
  For upgrades, keep the recommended in-place update and the existing install folder. Setup verifies the bundled PDF and OCR files and replaces only missing or changed files. Run the same installer again to repair an installation.
- **Fedora 44 or 45 (x86_64)** — Download the RPM and run `sudo dnf install ./malafaty-2.0.15-1.x86_64.rpm` from its folder. DNF installs the required dependencies.

## Use it

**Close (×)** hides the window while conversions continue in the background. **Minimize (−)** keeps the window on the taskbar by default. To hide it there too, enable **Minimize to the system tray** in Settings. Open Malafaty from the tray menu or launch it again to restore the window. Choose **Quit Malafaty** in the tray menu or Settings to exit. Fedora desktops without a tray fall back to the taskbar.

Drop a file onto **Home**, choose a tool, and open the saved result from the completion notification. Press **Ctrl+K** to find a tool.

In **Settings > Appearance & language**, choose a color theme and select **Dark**, **Light**, or **Match system**. Turn on **Borderless UI** for square corners and fewer panel borders. The window controls stay on the right in both English and Arabic.

- **PDF to Word** — Export editable text and tables. Malafaty keeps illustrated covers and handwritten notebook pages as images when it detects them. Choose **Preserve appearance** to keep every page as an image.
- **Edit PDF** — Open PDFs in tabs, select and copy text, search, sign, and annotate. Drag the divider to resize page previews or drag a page handle to reorder pages. Save a copy with Ctrl+S.
- **OCR** — Extract Arabic, English, or French text from scans.

[Converter screenshot](docs/screenshots/converter.png) · [PDF editor screenshot](docs/screenshots/editor.png) · [Arabic interface](docs/screenshots/arabic.png)

## Build from source

Install Node.js 24+, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). For PDF and OCR development, install Tesseract and the [Python dependencies](src-tauri/engine/requirements.txt).

```sh
python -m pip install -r src-tauri/engine/requirements.txt
npm ci
npm run desktop
```

For a Windows installer, prepare the Python, PDF and OCR files under `src-tauri/engine-runtime` as shown in the [Windows and Fedora packaging workflow](.github/workflows/publish-installers.yml). The Windows build generates the checksums and matching installer instructions together.

## Thanks to the people behind the tools

A big thank-you to the **Offline Converter contributors**, credited in Malafaty’s [project license](LICENSE) and [PDF-to-Word license notice](src-tauri/engine/PDF_WORD_LICENSE.txt). And to the upstream maintainers who make it possible to open a scan, recognize an Arabic paragraph, and put it into an editable document on your own computer.

<p>
  <a href="https://tauri.app/"><img src="docs/logos/tauri.svg" height="38" alt="Tauri"></a>&nbsp;&nbsp;
  <a href="https://www.typescriptlang.org/"><img src="docs/logos/typescript.svg" height="38" alt="TypeScript"></a>&nbsp;&nbsp;
  <a href="https://rust-lang.org/"><img src="docs/logos/rust.svg" height="38" alt="Rust"></a>&nbsp;&nbsp;
  <a href="https://www.python.org/"><img src="docs/logos/python.svg" height="38" alt="Python"></a>&nbsp;&nbsp;
  <a href="https://github.com/py-pdf/pypdf"><img src="docs/logos/pypdf.png" height="38" alt="pypdf"></a>&nbsp;&nbsp;
  <a href="https://imagemagick.org/"><img src="docs/logos/imagemagick.png" height="38" alt="ImageMagick"></a>
</p>

| What their work makes possible | Projects |
| --- | --- |
| Run one desktop interface on Windows and Fedora | [Tauri](https://tauri.app/), [Rust](https://rust-lang.org/), [TypeScript](https://www.typescriptlang.org/), and [Python](https://www.python.org/) |
| Display the original PDF and render page images | [PDFium](https://pdfium.googlesource.com/pdfium/) through [pypdfium2](https://github.com/pypdfium2-team/pypdfium2), with [Poppler](https://poppler.freedesktop.org/) as a Fedora fallback |
| Extract characters and table boundaries, then write editable documents | [pdfplumber](https://github.com/jsvine/pdfplumber), [python-docx](https://github.com/python-openxml/python-docx), and [openpyxl](https://openpyxl.readthedocs.io/) |
| Recognize words in scans | [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) and its [trained language data](https://github.com/tesseract-ocr/tessdata_fast) for Arabic, English, and French |
| Rearrange, protect, and annotate PDFs | [pypdf](https://github.com/py-pdf/pypdf), [cryptography](https://cryptography.io/), and [ReportLab](https://www.reportlab.com/opensource/) |
| Convert DOCX, Markdown, HTML and plain text to markup or text | [Pandoc](https://pandoc.org/) |
| Resize, decode, and export images | [image](https://github.com/image-rs/image), [ImageMagick](https://imagemagick.org/), [Pillow](https://python-pillow.org/), and [pillow-heif](https://github.com/bigcat88/pillow_heif) |

Logo artwork courtesy of [Devicon](https://github.com/devicons/devicon), [Simple Icons](https://simpleicons.org/), [pypdf](https://github.com/py-pdf/pypdf), and [ImageMagick](https://imagemagick.org/).

The Arabic interface uses [Alexandria](https://github.com/Gue3bara/Alexandria), bundled for offline use under the [SIL Open Font License 1.1](public/fonts/Alexandria-OFL.txt).

## License

Malafaty is available under the [MIT License](LICENSE).
