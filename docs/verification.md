# Testing Malafaty

Run commands from the repository root. The [contributor guide](../CONTRIBUTING.md) covers setup and explains where the frontend, native bridge and document engines live.

## Interface tests

```sh
npm ci
npm run format:check
npm run typecheck
npx playwright install chromium
npm test
```

The [UI test runner](../tests/check-ui.mjs) starts a local server on port 1497 and launches Chromium. It simulates the desktop bridge to check controls, command arguments and error handling without opening personal files or installing components.

| Suite | What it exercises |
| --- | --- |
| [Home](../tests/check-home.mjs) | Recent files, PDF previews, failed opens and quick conversions |
| [Reader](../tests/check-reader.mjs) | Scroll modes, side-by-side PDFs, dock, page thumbnails and separate undo histories |
| [Inline text](../tests/check-inline-text.mjs) | Typing, editing, erasing and saving text on rotated pages |
| [Workspaces](../tests/check-workspaces.mjs) | Conversions, queue, batch, signing, page tools and advanced PDF forms |

## Document tests

Install the [Python dependencies](../src-tauri/engine/requirements.txt) in your test environment. Both scripts generate their own documents in temporary directories.

```sh
python tests/test-pdf-tools.py
python tests/test-pdf-word.py
```

The [PDF suite](../tests/test-pdf-tools.py) runs 16 operations and checks that the original PDF has not changed. The [Word suite](../tests/test-pdf-word.py) checks document content, tables, mixed-direction text, handwriting and layout preservation.

## Desktop checks

After `npm run build` has generated the menu definitions, run `cargo test --locked --manifest-path src-tauri/Cargo.toml` for Rust unit tests.

On Windows, run these commands from the folder containing a portable build with its bundled runtime. The first writes a report. The second processes temporary sample files. Both return exit code zero on success.

```powershell
.\Malafaty.exe --check-install install-check.txt
.\Malafaty.exe --self-test
```

After building the Windows installer, run `./tests/test-v2-upgrade.ps1` in PowerShell. The [migration test](../tests/test-v2-upgrade.ps1) runs the production preinstall hook against a temporary NSIS application and an isolated registry key. It checks clean installs, V2 replacement, coexistence with a newer installation, preservation of existing tools and documents, and failure handling. It never invokes the real V2 uninstaller.

## Windows verification history

### Malafaty 3.0.8

A clean source export passed dependency installation, formatting, TypeScript, the UI suite, the offline HTML preview and both Python suites. The Windows executable built without an installer. With the local engine bundle beside it, the executable passed both desktop checks.

The Windows title, executable metadata, shortcut, tray and file manager labels use Malafaty. The application identifier and file association IDs remain stable to preserve preferences and avoid changing handlers registered by earlier installations.

The [README screenshots](../README.md#interface-themes) were captured in a separate Windows WebView2 profile using sample PDFs. Home shows Violet in light mode and Rose in dark mode. The gallery shows all six palettes, including the Arabic layout and the editor with two documents open.

### Settings and About in 3.0.7

The [interface tests](../tests/check-ui.mjs) check the four Settings tabs, keyboard navigation, output naming preview, tray behavior, local engine management, all six themes in both light and dark modes, and saved preferences after reload. They also exercise the About artwork, version, update check, welcome tour, formats, OCR languages and both license texts. The desktop fixture simulates downloads and update checks.

The Windows WebView2 check opened a PDF in a temporary profile, switched Settings to Rose in dark mode, and verified the matching About landscape. It confirmed PDFium, Tesseract and the installed English, Arabic and French language packs. It also checked right-to-left tab navigation after switching the interface to Arabic.

### Editor and Reading mode in 3.0.6

The [reader checks](../tests/check-reader.mjs) run in the desktop fixture and a separate Windows WebView2 profile with two PDFs. They check that the right toolbar fits, the file bar stays aligned when thumbnails open, and neither hover panel changes the PDF's position. They also cover the book button, F11, Esc, independent thumbnail preferences, split view, scrolling, inline text formatting, unsaved annotations and undo history.

### All tools alignment in 3.0.5

The [interface tests](../tests/check-ui.mjs) compare the icon and label positions of all 30 buttons at window widths of 800, 1021 and 1508 pixels in English and Arabic. They also check that hovering over Crop leaves its icon and label in place.

### Inline text and smaller cursors in 3.0.4

The [inline text checks](../tests/check-inline-text.mjs) cover transparent input, line breaks, page-by-page reading, live size and color changes, editing an existing annotation, cancellation, undo, redo, erasing and Arabic on a rotated page. The save test uses Ctrl+S while typing and checks for two lines of ink in the exported overlay. The Windows PDF engine saved that overlay to a test copy and rendered it back at the expected location.

The UI checks decode the 24-pixel pointers. On Windows the pencil and rectangle tools painted at the exact pointer coordinates.

### Title bar and PDF cursors in 3.0.3

The UI tests check the title bar against the desktop icon and all six light and dark palettes. They decode the SVG for each of the 15 editor modes and the signature pad, check that highlight and ink colors stay independent, and exercise grabbing and releasing a page.

An isolated Windows WebView opened two local PDFs and verified that a pencil stroke and a rectangle both painted the selected red at the initial click. The second pane kept its own pointer. The icon loaded from the bundled 256-pixel mask and followed the change from light violet to dark rose.

### Home update in 3.0.2

The [Home checks](../tests/check-home.mjs) exercise the welcome banner, a mixed-folder import, an unsuccessful open, uppercase PDF extensions, persistence across launches, preview requests and clearing the last opened document. The tests check all six icon combinations and compare label positions before and during hover at widths of 800, 1060 and 1530 pixels.

An isolated Windows build displayed two generated PDFs with different first pages. Both Home thumbnails matched independent page-one JPEG renders byte for byte. Reopening a PDF moved it to the front and both previews still matched. Removing both recent entries restored the welcome banner.

### PDF editor update in 3.0.1

The Windows reader test used two generated PDFs with three and 51 pages in an isolated instance. It exercised free scrolling, wheel and keyboard page turns, independent pane navigation, switching focus, and zoom. A pending rotation and a rectangle annotation remained with the correct PDF after switching panes. Undo affected only the active document. The same test checks alignment with the page strip open and closed, shared hover styling on the tab and its close button, and the selected color ring.

The interface was also checked at 800 × 600 with resized thumbnails and in Arabic dark mode. The automated reader checks are in [check-reader.mjs](../tests/check-reader.mjs).

### Initial verification in 3.0.0

The Windows x64 baseline was the local Malafaty v2.0.15 project.

## Tool map

The bottom dock replaces the global navigation sidebar. The PDF page strip remains collapsible and supports page selection and reordering. Press Ctrl+K to search tools, conversions and recent files.

| Location | Functions |
| --- | --- |
| Home | Browse or drop files, import folders, open recent documents, use pinned tools, customize quick conversions |
| All tools → Edit & sign | PDF editor, signing, annotation removal, password protection and unlocking, OCR, stamps |
| All tools → Pages | Merge, split, organize, crop, remove blank pages, deskew |
| All tools → Structure | Table of contents, bookmarks, headers and footers, page numbers, layers, compression |
| All tools → Design & forms | Watermark, background, text color, invert colors, fill forms, create forms |
| All tools → More tools | Converter, batch images, Markdown and HTML, file import, queue and history, recent files |
| Title bar | Back and forward, search, queue, settings, about, window controls |

## Baseline checks

- The code comparison found all 32 original routes, 32 desktop commands, 15 editor tools and six quick conversions. The redesign adds routes for All tools and Recent files and a native command to preview PDF changes.
- The TypeScript check and automated UI tests passed. The UI suite uses a simulated desktop bridge so it can exercise dialogs, tool inputs and command arguments with reproducible results. It includes both languages, the 800 × 600 layout, theme switching, PDF editing, importing, job management and all 16 advanced PDF forms.
- Real document tests passed for all 16 advanced PDF operations and eight PDF-to-Word cases. They ran against the packaged Python environment.
- The Windows executable passed its self-test and required-engine check, including PDF rendering, output preservation, OCR, HEIC, Word and Excel. The runtime check found English, Arabic and French OCR data.
- A separate test ran the final Windows application with a temporary profile. It opened a three-page PDF from the command line, transferred it to the bookmark editor, reopened it from Home, loaded the converter preview and checked all 30 library entries. A second launch converted the PDF to DOCX in the running app. The DOCX passed an archive integrity check and opened with 30 paragraphs. The source PDF stayed byte-for-byte unchanged.

## Baseline limits

The installer was built and its copy was checked against the build output. Installation, removal, live Explorer registration, optional component downloads, hardware camera capture and Fedora were not exercised. The local Windows binaries are unsigned. The checks cover representative workflows and do not establish that every file or operating-system configuration will work.
