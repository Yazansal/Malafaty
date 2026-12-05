# Malafaty V2

Malafaty is an offline PDF toolbox and file converter for Windows and Fedora. Its desktop interface is built from the supplied Stitch screens with Tauri, TypeScript, CSS, and Rust.

## Install

Download the installer for your operating system from [GitHub Releases](https://github.com/Yazansal/Malafaty/releases).

- **Windows 10/11 x64** runs the per-user NSIS setup. The installer is unsigned and uses WebView2.
- **Fedora 44 x86_64** installs the RPM with `sudo dnf install ./malafaty-2.0.1-1.x86_64.rpm`.

The installers provide the PDF engine and local OCR through bundled runtimes and Fedora package dependencies. The PDF viewer, merge, split, compression, page editing, password tools, and OCR work offline after installation. English, Arabic and French OCR are available. Office conversion requires LibreOffice, and some specialized image formats require ImageMagick. Older installers are available as separate GitHub releases.

## Develop

Use Node.js 24 or newer and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

```sh
npm install
npm run typecheck
npm run build
npm run desktop
```

For desktop development, install `src-tauri/engine/requirements.txt` into your Python environment and install Tesseract with the desired language packs, or build the runtime from the release workflow. The Windows and Fedora release jobs run the PDF and OCR smoke tests both before and after packaging.

The PDF engine uses PDFium for rendering, pypdf for PDF transformations, and Tesseract for text recognition. PDF-to-Word retains Malafaty's existing PDFium-based adapter. Compression preserves the original file and never writes a larger output. Choose structural compression to preserve image pixels.

Advanced redaction and searchable PDF output are outside the current PDF editor and OCR feature set.
