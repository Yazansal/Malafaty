# Malafaty V2

Malafaty is an offline-first PDF toolbox and file converter. The desktop UI uses the supplied Stitch screens, with a shared title bar, right sidebar, command palette, and local file and job state.

## Open the preview

Open `Malafaty-V2-Preview.html` in a desktop browser. Browse Files and drag-and-drop work with local files. PNG, JPEG and WebP conversion, basic text conversions, and Markdown preview and export run in the browser. PDF preview depends on the browser's PDF viewer. Add `?sample=1` before the URL hash to see the supplied sample states.

Build the frontend with Node.js 24 or later.

```powershell
npm run build
node scripts/frontend.mjs --preview
```

## Run the desktop development build

Install the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for Windows or Fedora, followed by Node.js 24 or later.

```powershell
npm install
npm run typecheck
npm run desktop
```

Use `npm run desktop:build -- --bundles nsis` on Windows or `npm run desktop:build -- --bundles rpm` on Fedora. The release workflow builds x64 installers and checks that each installed executable can convert an image while preserving existing files.

### Local engines

| Task | Local engine |
| --- | --- |
| Merge, split, organize and protect PDFs | qpdf |
| PDF page preview, search and text export | Poppler |
| Common image conversion and resizing | Built in. ImageMagick extends format support and SVG/image-to-PDF conversion. |
| Office documents and Markdown-to-PDF export | LibreOffice |
| Markdown and HTML conversions | Pandoc |
| Scan-to-text OCR | Tesseract and its desired language packs, plus Poppler for PDF input |
| PDF compression presets | Ghostscript for image downsampling, qpdf for lossless compression |
| PDF annotations and blank pages | Python with PyMuPDF |
| PDF to Word | Existing Malafaty adapter with pypdfium2, python-docx, Pillow and pdfplumber |
| PDF to Excel tables | Python with PyMuPDF and openpyxl |

Install the optional engines for the workflows you need and put their executables on PATH. The PDF toolbox UI and conversion routes are implemented. Advanced redaction, searchable OCR exports, some merge and metadata options, and native Explorer integration still need work. PDF format support depends on each engine, and scan and document fidelity still need testing.

The reference uses Inter and Material Symbols. This build uses the locally available Inter typeface when present, a fallback UI font otherwise, and local vector icons so the UI can open offline.

