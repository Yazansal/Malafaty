# Malafaty V2

Malafaty is an offline PDF toolbox and file converter for Windows and Fedora. Its desktop interface is built from the supplied Stitch screens with Tauri, TypeScript, CSS, and Rust.

## Install

Download the installer for your operating system from [GitHub Releases](https://github.com/Yazansal/Malafaty/releases).

- **Windows 10/11 x64** runs the per-user NSIS setup. The installer is unsigned and uses WebView2.
- **Fedora 44/45 x86_64** installs the RPM with `sudo dnf install ./malafaty-2.0.7-1.x86_64.rpm`. DNF also installs the conversion engines and the Python interpreter required by the bundled PDF libraries.

The installers provide the PDF engine and local OCR through bundled runtimes and Fedora package dependencies. The PDF viewer, merge, split, compression, page editing, password tools, and OCR work offline after installation. English, Arabic and French OCR are available. Office conversion requires LibreOffice, and some specialized image formats require ImageMagick. Older installers are available as separate GitHub releases.

## Develop

Use Node.js 24 or newer and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

```sh
npm install
npm run typecheck
npm run build
npm run desktop
```

For desktop development, install `src-tauri/engine/requirements.txt` into your Python environment and install Tesseract with the desired language packs, or build the runtime from the release workflow. Run **Publish Malafaty installers** in GitHub Actions on `main` to build and publish both installers.

### Build a signed Windows installer locally

Use the Tauri Windows build prerequisites, the Windows SDK with SignTool, and an active code-signing certificate in the current user's Personal certificate store. Put the Windows Python and Tesseract runtime under `src-tauri/engine-runtime` before building.

```powershell
./scripts/build-signed-windows.ps1 -CertificateThumbprint <thumbprint> -OutputDirectory <output-directory>
```

The script validates the certificate chain, signs the runtime files that need a signature, builds the NSIS installer, and verifies the application and installer signatures before copying the installer to the output directory.

The PDF engine uses PDFium for rendering, pypdf for PDF transformations, and Tesseract for text recognition. PDF-to-Word defaults to editable text and tables with original page positions, table colors and graphics. It supports Arabic and mixed-direction text, runs OCR on scanned pages, and can reconstruct ruled tables from scans. Choose **Preserve appearance (page images)** for a Word copy that keeps the original page appearance.

On Windows, choose **Open with → Malafaty** or open **Show more options → Convert to**. On Fedora, Malafaty adds file menus to GNOME Files and KDE Dolphin. A new GNOME Files session loads the installed menu extension. Click a completed conversion notification to open its output folder. At startup, Malafaty checks GitHub Releases for a newer installer and offers a download.

The PDF editor supports continuous scrolling, page insertion, rotation, reordering, annotations, and undo/redo. Select Highlight to choose a color. Pages with a redaction are flattened when exported and the redacted copy removes interactive annotations. Compression preserves the original file and never writes a larger output.
