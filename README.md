# Malafaty | ملفاتي

Edit PDFs, convert files, and extract text from scans on **Windows and Fedora**. Malafaty is open source and works in English and Arabic.

Your files stay on your computer. Editing, conversion, and text recognition work offline. At startup, Malafaty checks GitHub for updates and lets you decide when to download one.

**[Download the latest release](https://github.com/Yazansal/Malafaty/releases/latest)** · [Install](#install) · [How it works](#how-malafaty-works) · [Credits](#thanks-to-the-people-behind-the-tools) · [Convert a PDF to Word](#convert-a-pdf-to-word) · [Edit a PDF](#edit-a-pdf) · [Build from source](#build-from-source)

![Malafaty home screen with a file drop area, pinned conversions, recent files, and the PDF tools sidebar](docs/screenshots/home.png)

## How Malafaty works

Drop a scanned invoice onto **Home** and choose **PDF to Word**. The queue sends the job to the desktop backend. Malafaty reads the PDF locally, uses OCR when the page needs it, then writes a Word file to your output folder. Click the completion notification to find it.

The same queue handles other conversions. Follow your file through the diagram, or open the source files below it.

```mermaid
flowchart TD
    app["Drop a file in Malafaty"] --> queue["TypeScript conversion queue"]
    menu["Choose Convert to in your file manager"] --> queue
    queue --> backend["Tauri passes the task to Rust"]
    backend --> kind{"Which conversion?"}
    kind -->|"PDF to Word"| word["Read pages and reconstruct text and tables"]
    word -->|"Scan needs recognition"| ocr["Tesseract reads the printed words"]
    word -->|"Text available"| docx["python-docx writes the Word document"]
    ocr --> docx
    kind -->|"Office document to PDF"| office["LibreOffice renders the document"]
    kind -->|"Image to image"| image["Rust image tools or ImageMagick convert the pixels"]
    docx --> output["Save the result in the output folder"]
    office --> output
    image --> output
    output --> done["Queue shows the completed job"]
```

<details>
<summary>Find a feature in the source code</summary>

| Start here | What lives there |
| --- | --- |
| [Interface](src/app.ts) and [file handling](src/files.ts) | Screens, file selection, conversion queue, and calls to the desktop backend |
| [Rust commands](src-tauri/src/main.rs) and [conversion engines](src-tauri/src/engines.rs) | Receive desktop requests, select a converter, run the job, and save its output |
| [Word export](src-tauri/engine/pdf_word.py) and [spreadsheet export](src-tauri/engine/pdf_tables.py) | Rebuild editable Word content or extract PDF tables into Excel |
| [PDF operations](src-tauri/engine/pdf_tools.py) and [additional editing tools](src-tauri/engine/pdf_extra.py) | Render pages, read and change PDF objects, and apply edits |
| [Desktop integration](src-tauri/src/integration.rs) and [file-manager menus](scripts/shell-menus.mjs) | Open files from the desktop and send quick conversions into the app |
| [Installer workflow](.github/workflows/publish-installers.yml) | Package, verify, and release the Windows installer and Fedora RPM |

</details>

## Install

Open the [latest release](https://github.com/Yazansal/Malafaty/releases/latest) and expand **Assets**. Choose the file for your system.

| System | File to download | How to install |
| --- | --- | --- |
| Windows 10 or 11, 64-bit | `Malafaty-Setup-…-x64.exe` | Run the installer and follow the prompts. It installs for your Windows account. |
| Fedora 44 or 45, x86_64 | `malafaty-…-1.x86_64.rpm` | Open a terminal in the download folder and install the RPM with DNF. |

On Fedora, DNF installs Malafaty and its required system packages in one transaction. Keep the standard Fedora repositories enabled. Replace the filename in this example with the RPM you downloaded.

```sh
sudo dnf install ./malafaty-2.0.10-1.x86_64.rpm
```

On Windows, setup bundles WebView2, PDF tools, OCR, Pandoc and image converters, and checks them before finishing. If a check fails, read `installation-check.txt` in the application folder.

LibreOffice is an optional download offered when you first open Malafaty. Install it to enable Word, Excel and PowerPoint to PDF, conversions between Office formats, and HTML to PDF exports. Setup downloads the signed LibreOffice installer and Windows may request administrator approval. After installation, these conversions work offline. Choose **Later** to skip, or install it anytime from **Settings → Install LibreOffice**. Existing LibreOffice installations are detected automatically. PDF to Word, PDF editing and OCR are available with the main installation.

## Get started

- **Find a tool.** Press <kbd>Ctrl</kbd> + <kbd>K</kbd> and type a tool name, conversion, or recent filename.
- **Convert several files.** Drop them onto **Home**, then choose a pinned conversion. Open **Queue** to follow progress.
- **Find the result.** Click **Open output folder** in the completion notification. You can set a default folder in **Settings**.
- **Switch languages.** Go to **Settings → App language** and choose **English** or **العربية**.

<details>
<summary>View the Arabic interface · واجهة ملفاتي بالعربية</summary>

![واجهة ملفاتي بالعربية مع أدوات PDF والتحويلات المثبّتة والملفات الأخيرة](docs/screenshots/arabic.png)

</details>

### Convert a PDF to Word

1. On **Home**, choose **PDF to Word**. Click **Add more files** and select a PDF.
2. Under **Quality & layout**, choose how you want to use the Word file.

   | Choose | Best for |
   | --- | --- |
   | **Editable text and tables** | Revising paragraphs or working with table cells. Malafaty supports Arabic and mixed-direction text and uses OCR for scanned pages. |
   | **Preserve appearance (page images)** | Keeping the page layout intact for printing or sharing. Each Word page contains an image of the PDF page. |

3. Choose an output folder and click **Convert 1 File**. The default naming pattern turns `Studio report.pdf` into `Studio report_converted.docx`.

![PDF-to-Word conversion with editable text and tables selected and a preview of the input report](docs/screenshots/converter.png)

### Edit a PDF

Open **PDF tools → Edit PDF → Open PDF**. Choose **Highlight** and drag across a line of text, or select **Sign** to draw, type, or import a signature. Click **Save PDF** to save a copy.

Use <kbd>Ctrl</kbd> + <kbd>Z</kbd> to undo and <kbd>Ctrl</kbd> + <kbd>Y</kbd> or <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> to redo. Drag pages in the left panel to reorder them.

![PDF editor with two highlights on a report, the annotation palette, and page controls](docs/screenshots/editor.png)

If you use **Redact**, Malafaty flattens the affected pages when you save. Interactive annotations on those pages become part of the page image.

### More tools

| What you want to do | Where to start |
| --- | --- |
| Search a PDF for a word or phrase | **PDF Viewer** and <kbd>Ctrl</kbd> + <kbd>F</kbd> |
| Combine files, extract pages, or rearrange a document | **Merge PDF**, **Split PDF**, or **Organize Pages** |
| Copy text from a scan in Arabic, English, or French | **OCR PDF** |
| Export selectable PDF tables to a spreadsheet | **PDF to Excel** |
| Add navigation and page labels | **Edit Bookmarks**, **Table of Contents**, **Page Numbers**, or **Header & Footer** |
| Fill out a form or create interactive fields | **Form Filler** or **Form Creator** |
| Prepare a scan for sharing | **Deskew PDF**, **Crop PDF**, **Remove Blank Pages**, or **Compress PDF** |
| Resize images or convert several at once | **Batch Tools** |

Compression keeps the original PDF and saves a separate copy. If compression would increase the file size, Malafaty keeps the original size.

### Convert from the file manager

- **Windows** — Right-click a supported file and choose **Show more options → Convert to**. If the menu is missing, open **Settings → Enable Explorer menus** in Malafaty.
- **Fedora** — Right-click a supported file in GNOME Files or KDE Dolphin. Restart GNOME Files after installation to load the menu extension.

Closing the window minimizes Malafaty so conversions can finish. To exit completely, choose **Settings → Quit Malafaty**.

## Build from source

Malafaty uses Tauri 2, TypeScript, CSS, and Rust. PDFium renders pages, pypdf handles PDF changes, and Tesseract recognizes text.

Install Node.js 24 or newer, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. For PDF and OCR development, install Tesseract with the required language packs and the [Python dependencies](src-tauri/engine/requirements.txt). Run these commands from the repository root with your Python environment active.

```sh
python -m pip install -r src-tauri/engine/requirements.txt
npm ci
npm run typecheck
npm run build
npm run desktop
```

On Fedora, use `python3` if your environment provides that command. For a browser preview of the interface, run `npm run dev`. Use the desktop app to exercise the native conversion engines.

<details>
<summary>Package and publish a release</summary>

Run **Publish Malafaty installers** on `main` from [GitHub Actions](https://github.com/Yazansal/Malafaty/actions/workflows/publish-installers.yml). The [release workflow](.github/workflows/publish-installers.yml) prepares the runtimes, builds the Windows installer and Fedora RPM, and checks the installed RPM on Fedora 44 and 45. Once the jobs pass, it publishes both packages and `SHA256SUMS.txt` under the version in `package.json`.

</details>

<details>
<summary>Build a signed Windows installer locally</summary>

Install the Windows SDK with SignTool. Use a valid code-signing certificate with its private key in the current user's Personal certificate store. Prepare the Python, Tesseract, markup and image runtimes under `src-tauri/engine-runtime` using the Windows steps in the [release workflow](.github/workflows/publish-installers.yml).

Replace the thumbprint and output directory in this PowerShell command.

```powershell
./scripts/build-signed-windows.ps1 -CertificateThumbprint "YOUR_CERTIFICATE_THUMBPRINT" -OutputDirectory "C:\Builds\Malafaty"
```

The [signing script](scripts/build-signed-windows.ps1) validates the certificate chain, signs the required runtime files, builds the NSIS installer, and verifies both the application and installer signatures before copying the installer to the output directory.

</details>

## Thanks to the people behind the tools

A big thank-you to the **Offline Converter contributors**, credited in Malafaty’s [project license](LICENSE) and [PDF-to-Word license notice](src-tauri/engine/PDF_WORD_LICENSE.txt). And to the upstream maintainers who make it possible to open a scan, recognize an Arabic paragraph, and put it into an editable document on your own computer.

<p>
  <a href="https://tauri.app/"><img src="docs/logos/tauri.svg" height="38" alt="Tauri"></a>&nbsp;&nbsp;
  <a href="https://www.typescriptlang.org/"><img src="docs/logos/typescript.svg" height="38" alt="TypeScript"></a>&nbsp;&nbsp;
  <a href="https://rust-lang.org/"><img src="docs/logos/rust.svg" height="38" alt="Rust"></a>&nbsp;&nbsp;
  <a href="https://www.python.org/"><img src="docs/logos/python.svg" height="38" alt="Python"></a>&nbsp;&nbsp;
  <a href="https://github.com/py-pdf/pypdf"><img src="docs/logos/pypdf.png" height="38" alt="pypdf"></a>&nbsp;&nbsp;
  <a href="https://www.libreoffice.org/"><img src="docs/logos/libreoffice.svg" height="38" alt="LibreOffice"></a>&nbsp;&nbsp;
  <a href="https://imagemagick.org/"><img src="docs/logos/imagemagick.png" height="38" alt="ImageMagick"></a>
</p>

| What their work makes possible | Projects |
| --- | --- |
| Run one desktop interface on Windows and Fedora | [Tauri](https://tauri.app/), [Rust](https://rust-lang.org/), [TypeScript](https://www.typescriptlang.org/), and [Python](https://www.python.org/) |
| Display the original PDF and render page images | [PDFium](https://pdfium.googlesource.com/pdfium/) through [pypdfium2](https://github.com/pypdfium2-team/pypdfium2), with [Poppler](https://poppler.freedesktop.org/) as a Fedora fallback |
| Extract characters and table boundaries, then write editable documents | [pdfplumber](https://github.com/jsvine/pdfplumber), [python-docx](https://github.com/python-openxml/python-docx), and [openpyxl](https://openpyxl.readthedocs.io/) |
| Recognize words in scans | [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) and its [trained language data](https://github.com/tesseract-ocr/tessdata_fast) for Arabic, English, and French |
| Rearrange, protect, and annotate PDFs | [pypdf](https://github.com/py-pdf/pypdf), [cryptography](https://cryptography.io/), and [ReportLab](https://www.reportlab.com/opensource/) |
| Render Office documents and convert markup | [LibreOffice](https://www.libreoffice.org/) and [Pandoc](https://pandoc.org/) |
| Resize, decode, and export images | [image](https://github.com/image-rs/image), [ImageMagick](https://imagemagick.org/), [Pillow](https://python-pillow.org/), and [pillow-heif](https://github.com/bigcat88/pillow_heif) |

Logo artwork courtesy of [Devicon](https://github.com/devicons/devicon), [Simple Icons](https://simpleicons.org/), [pypdf](https://github.com/py-pdf/pypdf), and [ImageMagick](https://imagemagick.org/).

## License

Malafaty is available under the [MIT License](LICENSE).
