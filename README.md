# Malafaty | ملفاتي

<p>
  <img src="https://shieldcn.dev/flag/ps.svg?theme=green" alt="Palestine">
  <a href="https://github.com/Yazansal/Malafaty/releases"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/release/Yazansal/Malafaty.svg?variant=default&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/release/Yazansal/Malafaty.svg?variant=default&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Release">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/releases"><img src="docs/logos/windows-setup.svg" alt="Windows x64 installer · NSIS"></a>
  <a href="https://github.com/Yazansal/Malafaty/actions"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/ci/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/ci/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="CI">
  </picture></a>
  <a href="LICENSE"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/license/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/license/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="License">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/stargazers"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/stars/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/stars/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="GitHub Stars">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/graphs/contributors"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/contributors/Yazansal/Malafaty.svg?variant=default&amp;size=sm&amp;mode=dark&amp;theme=emerald&amp;font=inter">
    <img src="https://shieldcn.dev/github/contributors/Yazansal/Malafaty.svg?variant=default&amp;size=sm&amp;mode=light&amp;theme=emerald&amp;font=inter" alt="Contributors">
  </picture></a>
</p>

Edit PDFs, convert documents and images, and extract text from scans on Windows or Fedora. Malafaty works offline in English and Arabic.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png">
  <img src="docs/screenshots/home.png" alt="Malafaty Home with four PDF previews, pinned tools and quick conversions" width="100%">
</picture>

## Get started

[Download Malafaty](https://github.com/Yazansal/Malafaty/releases) · [Build from source](#build-from-source) · [Contributor guide](CONTRIBUTING.md)

Choose the Windows x64 setup file or the Fedora x86_64 RPM from a release. The source ZIP contains the project files. To try the interface in this branch before a release, follow the [preview instructions](#build-from-source).

- **Windows 10 or 11** requires Microsoft Edge WebView2. For a portable copy, keep the `engines` and `icons` folders beside `Malafaty.exe`.
- **Upgrading from Malafaty V2** — save your work and quit both versions from the system tray. Starting with 3.0.9, Windows setup removes the registered V2 copy before installing Malafaty. It reuses local tools and leaves your documents and V2 app data in place.
- **Fedora** uses system packages for tools such as Tesseract, Poppler, Pandoc and ImageMagick.
- **Offline use** means your documents are processed locally. Update checks and downloads of optional tools need internet access. Open **Settings → Local engines** to see what is installed.

## Use Malafaty

Drop a file on **Home**, choose a tool and open the result from the completion notification. Press **Ctrl+K** to find a tool or a recent file. Use the bottom dock to switch workspaces.

| To do this | Where to start |
| --- | --- |
| Resume work | After you open a PDF, **Home** shows its first page. **Recent files** lists other files too. Removing an entry leaves the original on disk. |
| Convert a PDF to Word | Choose **PDF to Word** for editable text and tables. **Preserve appearance** keeps each page as an image. |
| Edit or sign a PDF | Choose **Edit PDF**. Drag page thumbnails to reorder pages. Press **Ctrl+S** to save a copy. |
| Extract text from scans | Use **Scan to text** with the English, Arabic or French language packs. |
| Change the language or theme | Open **Settings → Appearance**. The title bar icon and About illustration follow your theme. |
| Change where files are saved | Open **Settings → Files & output**. Choose **Browse** or change the file name template. |

On Linux, **Close** and **Alt+F4** quit Malafaty. Use **Minimize** to let conversions finish in the background. On Windows, **Close** keeps Malafaty running in the tray. Choose **Quit Malafaty** in the tray menu or **Settings → System** to exit.

### Type on a PDF

Choose **Add Text**, click the page and type in the outlined box. Use the colored circle on the right toolbar to change size and color. Press **Shift+Enter** for another line, **Enter** to finish or **Esc** to cancel. Select **Add Text** again to edit the annotation before export. The saved copy includes the text without the outline.

### Draw on a PDF

Choose **Draw** to open the pen controls. Adjust **Thickness**, pick a swatch or choose a custom color with the picker or a hex code. The sample shows the next stroke. Click the colored circle on the right toolbar to reopen the controls. Lines, arrows and shapes share the pen settings. Earlier strokes keep their original appearance.

### Quick tools

Right-click a PDF page to open the compact wheel. Choose **Add Text**, **Highlighter**, **Pencil**, **Eraser** or **Redact**. Drag the center to move the wheel or press **Esc** to dismiss it. The slider changes pencil thickness, freehand highlight thickness or text size. Eraser and Redact close the wheel so you can work on the page right away.

### PDF reading modes

- **Reading mode** hides the editing tools. Press **F11** or choose the book icon. Hover over the pen to reveal the tools or press **Esc** to leave Reading mode once any open popup is closed.
- **Continuous** scrolls freely. **Page by page** turns one page at a time. Use **Page Up**, **Page Down** or the page number field to navigate. Hold **Ctrl** while scrolling to zoom.
- **Side by side** opens a second PDF. Each pane scrolls independently. The **Editing** badge shows which document receives edits, searches, undo and **Save copy**. Click the other pane to switch. Both tabs stay open when you leave this view.

Hover over or tap the line at the bottom of the editor to reveal the dock.

### Interface themes

Select a screenshot to open it at full size.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/converter.png"><img src="docs/screenshots/converter.png" alt="PDF to Word conversion with Dune Atlas open in the preview pane" width="100%"></a><br>
      <strong>File converter</strong> · Ember, light
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/editor.png"><img src="docs/screenshots/editor.png" alt="Pine Trails and Moonrise side by side with page thumbnails and annotation tools" width="100%"></a><br>
      <strong>PDF editor</strong> · Jade, dark
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/reading-mode.png"><img src="docs/screenshots/reading-mode.png" alt="A landscape page from Moonrise with the editing tools tucked away" width="100%"></a><br>
      <strong>Reading mode</strong> · Graphite, dark
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/arabic.png"><img src="docs/screenshots/arabic.png" alt="Arabic Home screen with right-to-left navigation and quick conversions" width="100%"></a><br>
      <strong>Arabic interface</strong> · Ocean, light
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/settings.png"><img src="docs/screenshots/settings.png" alt="Appearance settings with all six illustrated themes and the mode selector" width="100%"></a><br>
      <strong>Settings</strong> · Violet, light
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/about.png"><img src="docs/screenshots/about.png" alt="About Malafaty with a lighthouse at sunset and links to engine and language information" width="100%"></a><br>
      <strong>About</strong> · Rose, dark
    </td>
  </tr>
</table>

## Build from source

<p>
  <a href="package-lock.json"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Package_mgr-npm-CB3837.svg?variant=branded&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter&amp;logo=npm">
    <img src="https://shieldcn.dev/badge/Package_mgr-npm-CB3837.svg?variant=branded&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter&amp;logo=npm" alt="Package mgr · npm">
  </picture></a>
  <a href="tsconfig.json"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Language-TypeScript-3178C6.svg?variant=branded&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter&amp;logo=typescript">
    <img src="https://shieldcn.dev/badge/Language-TypeScript-3178C6.svg?variant=branded&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter&amp;logo=typescript" alt="Language · TypeScript">
  </picture></a>
  <a href="package.json"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/ESM-only-16a34a.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/badge/ESM-only-16a34a.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="ESM only">
  </picture></a>
  <a href="package.json"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/badge/Private-package-red.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/badge/Private-package-red.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Private package">
  </picture></a>
</p>

For an interface preview, install **Node.js 24 or later** and run these commands from the project root.

```sh
npm ci
npm run dev
```

Open the local address printed in the terminal. For a single offline HTML file, run `npm run preview`. PDF processing, OCR and operating system integrations require the desktop app.

For desktop development, install Rust, the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), Python and Tesseract. Then run the following commands with your Python environment active.

```sh
python -m pip install -r src-tauri/engine/requirements.txt
npm run desktop
```

The [contributor guide](CONTRIBUTING.md) maps the project folders, follows a conversion through TypeScript, Rust and Python, and explains how to build a portable copy.

## Verification

```sh
npx playwright install chromium
npm run typecheck
npm test
```

The UI suite simulates desktop commands. See [testing and coverage](docs/verification.md) for real PDF tests, Windows runtime checks and platform limits.

## Project activity

<p>
  <a href="https://github.com/Yazansal/Malafaty/forks"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/forks/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/forks/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="GitHub Forks">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/watchers"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/watchers/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/watchers/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Watchers">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/branches"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/branches/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/branches/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Branches">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/commits"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/commits/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/commits/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Commits">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/commits"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/last-commit/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/last-commit/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Last commit">
  </picture></a>
</p>

<p>
  <a href="https://github.com/Yazansal/Malafaty/issues?q=is%3Aissue+is%3Aopen"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/open-issues/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/open-issues/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Open issues">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/issues?q=is%3Aissue+is%3Aclosed"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/closed-issues/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/closed-issues/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Closed issues">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/pulls?q=is%3Apr+is%3Aopen"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/open-prs/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/open-prs/Yazansal/Malafaty.svg?variant=secondary&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Open PRs">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/pulls?q=is%3Apr+is%3Aclosed"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/closed-prs/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/closed-prs/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Closed PRs">
  </picture></a>
  <a href="https://github.com/Yazansal/Malafaty/pulls?q=is%3Apr+is%3Amerged"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/github/merged-prs/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=dark&amp;theme=violet&amp;font=inter">
    <img src="https://shieldcn.dev/github/merged-prs/Yazansal/Malafaty.svg?variant=ghost&amp;size=sm&amp;mode=light&amp;theme=violet&amp;font=inter" alt="Merged PRs">
  </picture></a>
</p>

## A huge thank-you to [@wisam6x](https://github.com/wisam6x) ❤️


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
