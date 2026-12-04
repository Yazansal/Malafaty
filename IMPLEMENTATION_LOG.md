# Implementation log

## Malafaty 0.6.0

- Check for stable GitHub releases on desktop startup and offer Update or Skip. Verify the selected installer against GitHub’s SHA-256 asset digest before opening it.
- Package a Windows uninstaller and expose removal through Start, Installed apps, and the tray. Use Fedora’s package manager for removal from its tray. Keep user conversion files and history.

## Malafaty 0.5.0

- Added a PDF toolbox with rotation, page removal, margin cropping, page numbers and text watermarks. The Windows cards reuse the existing queue and history. Fedora exposes the same tools from the tray.

## Malafaty 0.4.1

- Registered Malafaty in Explorer’s Open with list for supported extensions and added a classic menu action for unrecognized files.

## Malafaty 0.4.0

- Switched the standard Windows setup to a user-scope executable with classic Explorer integration and no certificate installation.
- Added native PDF export from installed Word, Excel and PowerPoint on Windows, with LibreOffice support retained.
- Added editable PDF-to-Word reconstruction with pictures, basic styles and tables, and a separate page-appearance export.
- Added glass styling to the Windows desktop app and kept job history readable while a conversion is writing progress.

## Malafaty 0.3.0

- Replaced the generated logo with the supplied folder-and-hand image and regenerated package icons.
- Added a native Windows desktop window for conversion, history and libraries, with tray activation and English/Arabic labels.
- Replaced the unsupported nested Explorer submenu with a More formats action that passes selected files to the desktop picker.
- Unified dependency installation in setup and the app. Verified the private Python runtime and recommended libraries on Windows without a preinstalled Python in the test environment.

## Malafaty 0.2.0

- Renamed the app and designed a folder-and-arrow logo. Embedded the icon in the setup and app and packaged a standalone PNG.
- Replaced the setup confirmation box with a folder and dependency selection wizard.
- Built a signed Windows 11 menu identity and verified its native handler with a real two-file selection. Added consent for Windows certificate trust and retained the classic menu.

## 2026-12-04

- Created the Go worker, CLI, durable job history and capability-probed conversion registry.
- Integrated Go image, delimited data and ZIP operations, Python image/PDF/Office packages, FFmpeg/FFprobe, 7-Zip and optional external conversion engines.
- Added a lightweight PDF-to-Word text reconstruction route. PDF rendering and text/table extraction use separate maintained libraries.
- Generated classic Explorer registrations, a hidden launcher, WinForms dialogs, and native Linux menu providers and desktop notification hooks.
- Added fixtures and separate Windows and Fedora package smoke tests.
- Built an x64 Windows user-scope setup and an x86_64 Fedora RPM with pinned nFPM. Added local release checksums.
- Fedora tests exposed directory publication and pypdf API compatibility issues. Added the Linux directory reservation fix and used the compatible pypdf API. Fedora runs validated both OCR languages, Office export, Poppler, Parquet, fonts, trimesh and OpenCascade.
- Isolated Pandoc parsing from DOCX and EPUB writing to accommodate distribution builds that read default writer templates from disk. Those outputs omit input images and metadata.
- Re-ran all conversion suites. The Windows package extraction and launcher smoke test passed. The Fedora RPM lifecycle and 93 conversion cases passed with networking disabled.
