# Malafaty 0.6.0

Malafaty converts local files through native file-manager menus and a per-user background queue. [PROJECT_STATUS.md](PROJECT_STATUS.md) records platform and feature verification.

## Windows

Run **Malafaty-Setup-0.6.0.exe**. Choose an installation folder and select your conversion libraries. The recommended profile adds PDF, Word, spreadsheet and WebP tools. Malafaty downloads and verifies a private Python runtime when needed. **Core only** skips Python and library downloads, and you can add them later from **Libraries** in the app.

Setup installs for your Windows account and registers file conversions in Explorer without changing certificate trust or your default apps. This release is unsigned, so Windows may show an unrecognized publisher warning. Right-click a supported file and choose **Open with** → **Malafaty** to open the conversion picker. **Malafaty · Convert To** is in the classic menu for all regular files. On Windows 11, open it through **Show more options**. A standalone entry in the first Windows 11 menu requires a trusted signed app identity. [Microsoft’s Explorer integration documentation](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/integrate-packaged-app-with-file-explorer)

Click the Malafaty tray icon or open **Malafaty** from Start to open the desktop window. Use **Convert** to add and convert files, **History** to follow jobs, and **Libraries** to add formats later. **More formats** in Explorer opens the format picker with the selected files already loaded. Exit the tray before updating an older release. Uninstall removes the menu registration and any certificate an older installer recorded as its own. Conversion history and separately installed engines stay on the computer.

### Updates and removal

On startup, Malafaty checks for a newer stable release on GitHub. Choose **Update** to download the release installer and verify its SHA-256 digest before opening setup, or **Skip** to keep using your version. The app checks again at the next startup. If GitHub is unreachable, Malafaty keeps working offline.

To remove the Windows app, choose **Uninstall Malafaty** from Start or the tray, or use **Settings → Apps → Installed apps**. The uninstaller removes the app and Explorer entries and keeps your files, conversion history, and libraries.

Malafaty uses the installed desktop editions of Word, Excel and PowerPoint for their respective DOCX, XLSX and PPTX exports to PDF. LibreOffice is optional and extends conversion to additional Office formats, with fallback support when a native export fails. The Windows installer offers it as a separate opt-in download. Fedora uses LibreOffice for Office exports.

### PDF toolbox

Choose **Toolbox** in the Windows app or **PDF toolbox** in Malafaty’s Fedora tray menu. Rotate pages, remove pages, crop equal margins, add page numbers, or stamp a text watermark. Choose one or more PDFs. Every edit saves a new file beside its original. Enter pages as `1,3-5`. Leave the range empty to edit all pages where applicable.

Install the **Recommended** libraries for all five tools, including if you upgraded from 0.4.1. Cropping hides content beyond the visible margins, which can still be recovered from the PDF. Watermarks accept Western European text. Page numbers start at the number you enter and follow the selected pages in document order.

### PDF to Word

- **Word (.docx) · editable** rebuilds text with font styling, embeds pictures, and reconstructs simple ruled tables. Complex typography, overlapping elements, and layouts may shift. Image-only pages appear as pictures.
- **Word (.docx) · preserve page appearance** inserts a high-resolution image of each complete page to retain its visible layout, artwork, and scan. The content of these pages is editable as pictures in Word.

## Fedora

Install the x86_64 RPM with DNF. Run `offline-converter integrate` as your desktop user to prepare the file-manager menus. Nautilus 43+ needs `nautilus-python`; restart Nautilus or sign out and back in after first installation. Dolphin reads per-user service menus. KDE needs an application indicator host for the tray. GNOME needs an extension providing AppIndicator support. Zenity provides advanced dialogs and libnotify provides notifications. Run `offline-converter unintegrate` as the same desktop user before removing the RPM to clear user-level menu files. Conversion history stays in the user's state directory.

The Fedora tray checks for updates on startup and has an **Uninstall Malafaty** action. Update and uninstall use Fedora’s package manager and can prompt for administrator authorization through polkit. The uninstall action also clears the current desktop user’s file-manager entries.

## Engines and use

The core binary provides PNG/JPEG/GIF conversion, CSV/TSV/JSON conversion, ZIP operations and UTF-8 text-to-HTML without optional engines. Python packages provide most PDF tools, including both Word conversion modes. Other system packages are discovered via PATH and common Windows install locations. Python installations can be specified explicitly with `settings engine python ABSOLUTE_EXECUTABLE`.

```text
offline-converter engines
offline-converter engines profile minimal
offline-converter engines install minimal --yes
offline-converter engines refresh
offline-converter engines updates --yes
offline-converter convert --to docx --wait -- source.pdf
offline-converter convert --to docx-layout --wait -- source.pdf
offline-converter convert --to pages --pages 1,3-5 -- source.pdf
offline-converter convert --to rotate --rotation 90 --pages 2-3 -- source.pdf
offline-converter convert --to watermark --watermark "Draft" -- source.pdf
offline-converter convert --to merge -- first.pdf second.pdf
offline-converter settings language ar
offline-converter settings favorites docx,pdf,xlsx,pptx,png,jpg,webp,txt
offline-converter history
```

On Windows run these commands with the full path to `Malafaty.exe` in the folder you chose during setup. Format losses are listed by the advanced dialog, recorded in each job, and available in `routes --json`. Image sets, split PDFs and ZIP contents appear in an output directory next to the source. If an output name is used, the app appends a number. The tray file picker supports multiple files and aggregate operations such as merge.

The queue is local to the user and starts on demand. Conversion runs without a network connection once the engines are installed. The optional package installation command connects to PyPI only after confirmation. Third-party engines run with your privileges. See the route matrix for processing limits and the test report for actual coverage.

## Development

Use Go 1.25 or later. `go test ./...` runs the core and detected-engine fixtures. Set `OFFLINE_CONVERTER_TEST_PYTHON` to a Python executable with the project PDF dependencies and ReportLab. On Windows, set `OFFLINE_CONVERTER_TEST_OFFICE=1` to test native export with installed Office desktop apps. Run `packaging/build.ps1 -Nfpm PATH` on Windows with PowerShell 7, Visual Studio C++ tools, the Windows SDK, and nFPM v2.49.0 to produce both packages in `dist/`. The Windows desktop window uses WPF from .NET Framework 4.8. The workflow in `.github/workflows/check.yml` builds and tests both platforms.
