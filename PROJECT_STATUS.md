# Project status

Malafaty 0.6.0. See [test report](TEST_REPORT.md) for verified results and [conversion matrix](CONVERSION_MATRIX.md) for individual format families.

| Feature | Status |
| --- | --- |
| Registry, loss metadata, staged planning and fallback selection | Implemented. Tested on Windows and headless Fedora. |
| Durable background queue, one-click launcher, batch, collision handling and history | Tested on Windows and headless Fedora. |
| Windows x64 installer and Explorer menu | Setup installs the classic Explorer command for all file types and lists Malafaty in Open with for supported file extensions. The payload has no certificate or MSIX files. |
| Windows desktop workbench | Glass styling for Convert, History and Libraries. The tray launches the window. Explorer’s More formats action loads selected files. |
| PDF toolbox | Five new PDF editing tools in the Windows workbench and the Fedora tray workflow. Edits create copies and preserve the input files. |
| Windows Python bootstrap | Tested with no Python on PATH and no standard installation directory. Malafaty downloaded a checksum-pinned private runtime and installed the recommended libraries. |
| Fedora x86_64 RPM | Built. Installed and verified in a Fedora 44 container. See the test report for the release checks. |
| App updates and removal | Desktop startup checks GitHub for a stable upgrade. Windows uses the verified setup executable and includes a dedicated uninstaller. Fedora uses DNF with desktop polkit authorization. |
| GNOME Nautilus | Native MenuProvider implemented and packaged. Interactive verification pending. |
| KDE Dolphin | Native MIME-specific service menus implemented. Interactive verification pending. |
| Desktop notifications, actionable job details and tray | Implemented for Windows and supported Fedora desktop sessions. Interactive verification pending. |
| English and Arabic menus and desktop dialogs | Implemented. Windows menu labels tested. CLI logs and some loss descriptions are English. |
| Light/dark themes | Native desktop dialog styles implemented. Windows theme behavior needs interactive verification. |
| PDF-to-Word and advanced PDF operations | Editable Word rebuilds text styling, pictures and simple tables. The page-appearance option embeds a full-resolution picture of each page. |
| Windows Office-to-PDF | Native Word, Excel and PowerPoint export passed on Windows. LibreOffice remains available for additional formats and fallback. |
| Word-to-PDF, Office filters, English and Arabic OCR, SVG, Pandoc, font and Parquet | Tested with optional engines in headless Fedora. |
| Basic images, WebP, media, ZIP, 7z creation, tabular data and text | Tested on Windows. |
| OBJ, STL and PLY conversions and STEP-to-STL | Tested with trimesh and OpenCascade in headless Fedora. |
| Engine inventory, discovery, selectable profiles, Python install, removal and update checks | Implemented. System engines remain independently installed. |
| Release checksums and third-party notices | Implemented. Both unsigned packages and Go notices produced. |
| Windows 11 first menu and Explorer selection | Native IExplorerCommand remains in source and its invocation accepts a full shell selection. Fresh installations use **Show more options**. First-menu registration is available to publishers that distribute a trusted signed identity. |
| System engine update checks, RAW, HEIC and extra OCR languages | Not started. |
| Arbitrary source/destination combinations and unregistered formats | Unsupported. |
