# Test report

## Malafaty 0.5.0

- Checked the five new PDF edits against generated documents. Tests verify page rotation, removal, visible crop bounds, selectable numbering and watermark text, and preservation of the original page images.
- Exercised the packaged Windows Toolbox with a local PDF. Selecting the rotation card exposed its settings and completed the edit through the queue.
- Installed the Fedora RPM, checked the desktop action registration, ran the conversion suite with networking disabled, and removed the RPM. Fedora graphical tray testing remains open.

## Malafaty 0.4.1

- Queried the Windows Shell on the installed account. It returned the classic Malafaty menu for both a text file and an unrecognized file extension, and listed Malafaty in Open with for text files. The registration preserved the current text file default app.

## Malafaty 0.4.0

- Checked the Windows setup executable’s payload and verified that installation files can be copied into a chosen folder with spaces. No certificate or MSIX files are in the setup payload. Verified the classic menu plan and invoked the packaged native handler with a two-file selection.
- Opened the WPF format picker with two selected files, searched for HTML and converted both files while viewing history. Rendered and inspected the updated glass styling and checked that the PDF picker distinguishes both Word modes.
- Tested native Microsoft Word, Excel and PowerPoint PDF export with the LibreOffice fallback disabled for those fixtures.
- Verified the editable PDF-to-Word fixture for text, bold styling, font size, font color, embedded picture dimensions and pixels, and table cells. Compared both appearance-preserving page images pixel for pixel with PDFium rendering. Word opened and re-exported the two full-page pictures successfully.
- Installed and verified the Fedora RPM, exercised the optional and built-in conversion fixtures without networking, and checked user menu cleanup and RPM removal.
- The actual Explorer menu click and Fedora desktop menus still need interactive checks on clean user accounts.

## Malafaty 0.3.0 Windows desktop

- Installed the packaged application files into a custom folder and checked the branded setup and Windows icons.
- Verified that the classic and Windows 11 menu definitions expose More formats as an action. The desktop smoke test opened two selected source files, searched for an output format, and produced both HTML files.
- Tested library installation with Python absent from PATH and the normal installation directories. The application downloaded and validated its private Python 3.13.18 runtime and loaded the recommended libraries.
- Rendered and inspected the Convert and Libraries views with the supplied logo. Registering the first Windows 11 menu on a new machine still depends on that machine’s package signing policy.

## Malafaty 0.2.0 Windows release

- Extracted the single setup executable and installed its payload in a user-chosen test folder containing spaces.
- Loaded the native Windows Explorer command and gave it two real shell items. It passed both files to the conversion worker, preserved an existing destination, and produced both expected HTML outputs.
- Installed the recommended profile from PyPI into an isolated Windows environment and verified discovery of the PDF libraries.
- Built and signed the Windows 11 sparse package. Registration with Current User Trusted People returned 0x800B0109 on this Windows 11 build. The installer now offers a separate administrator approval for Local Machine Trusted People. The administrator-approved registration and visible first menu still need verification.

## Windows fixture suite

Go 1.25.6 on Windows x64, Python 3.12.16 with pypdf, PDFium, Pillow, python-docx, python-pptx, pdfplumber and openpyxl, plus FFmpeg/FFprobe 9.0.2, Poppler and 7-Zip 25.01.

- Passed 61 conversion fixture cases, including 14 built-in, 45 optional and two Poppler rendering cases. The fixtures inspect image pixels and dimensions, archived bytes, media codecs, workbook cells, editable Word paragraphs, slide contents, EPUB XML and PDF page contents.
- Worker regression tests covered batch output, existing filename collision, Unicode paths, interrupted jobs, ZIP path traversal rejection, alternative-free route planning and multilingual menu ordering.
- The packaged setup extraction and Explorer launcher passed the smoke test with a Unicode filename containing a percent sign and an ampersand. The fixture confirmed that an existing output file was preserved. The menu plan included the Arabic PDF context menu and expected Word output action.
- Interactive Explorer registration, Windows uninstall, notification actions and theme rendering remain unverified.

## Fedora

Fedora 44 x86_64 container with the network disabled during conversion and package tests.

- Passed 93 conversion fixture cases. Coverage includes LibreOffice Office exports, DOCX-to-PNG via PDF, both Tesseract languages, Poppler SVG and raster exports, Pandoc EPUB and Office interchange, Parquet, TTF/WOFF, OBJ/STL/PLY and STEP-to-STL. Model tests checked face count and dimensions.
- The Arabic OCR PDF contained recognized text. The PDF readers used for validation differed in character order when extracting that text.
- Installed the RPM, checked installed files with RPM verification, generated native menu entries, exercised the packaged background conversion, removed app-owned menu files and uninstalled the RPM.
- Nautilus and Dolphin context menu clicks, tray and desktop notification actions still need verification in graphical sessions.

## Reproduction

`go test -v -timeout 8m ./...` runs the core suite. Set `OFFLINE_CONVERTER_TEST_PYTHON` to a Python interpreter with the fixture packages to include Windows PDF and Fedora system-engine tests. `tests/windows-smoke.ps1` checks the built setup payload. `tests/fedora-smoke.sh` is the Fedora container entry point.
