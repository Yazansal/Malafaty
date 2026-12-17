# Contributing to Malafaty

Malafaty runs a TypeScript interface inside a Tauri desktop window. Rust handles native commands, files and background jobs. Python handles PDF processing and document exports. The interface also runs in a browser for work on layouts and translations.

## Run the interface

From the repository root, use Node.js 24 or later and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by the server. The default is `http://127.0.0.1:1430`. Append `#tools` or `#settings` to open a workspace directly. The server builds once at startup. After editing a source file, run `npm run build` in a second terminal and reload.

Use `npm run preview` to generate a standalone `Malafaty-Preview.html` for offline UI review. It includes the templates, scripts, fonts and app icon. The browser can preview the UI without the desktop processing engines.

## Run the desktop app

1. Install Rust stable and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). Run `npm ci` if you skipped the browser setup.
2. Install Python and the [engine dependencies](src-tauri/engine/requirements.txt). Use the Python environment that will run the application. The packaging workflow uses Python 3.13 on Windows and 3.14 on Fedora.
3. Install Tesseract with the language packs you need. The app supports `eng`, `ara` and `fra`. Pandoc handles markup and DOCX input. ImageMagick adds SVG and AVIF conversion. Fedora also uses Poppler as a PDF fallback.

```sh
python -m pip install -r src-tauri/engine/requirements.txt
npm run desktop
```

Open **Settings → Local engines** to check what the app found. For missing Python packages, check which interpreter [the engine launcher](src-tauri/src/engines.rs) selects. A bundled runtime takes precedence over the system installation.

## Where to make a change

| Task | Start here |
| --- | --- |
| Add a tool, rename it or change a quick conversion | [Tool catalog](src/catalog.ts), then `bindView` in [the app entry point](src/app.ts) |
| Change a workspace layout | [Screen templates](public/screens/), [shared layout](public/folio.css) and [workspace styles](public/workspaces.css) |
| Change theme colors, Settings or About | [Appearance styles](public/appearance.css) and [landscape artwork](src/landscapes.ts) |
| Localize a label or change an icon | [English and Arabic strings](src/i18n.ts) and [SVG icons](src/icons.ts) |
| Change PDF navigation, scrolling or layout | [Reader input](src/reader-view.ts), [toolbar layout](src/reader-layout.ts), [page ordering](src/page-order.ts) and [reader styles](public/reader.css) |
| Work on annotations | [Canvas drawing and hit testing](src/pdf-canvas.ts), [text entry](src/pdf-text.ts), [selection and signatures](src/pdf-marks.ts) and [cursors](src/pdf-cursors.ts) |
| Add or change an advanced PDF operation | [Tool forms](src/pdf-tools-ui.ts), [Rust commands](src-tauri/src/main.rs) and [PDF operations](src-tauri/engine/pdf_extra.py) |
| Change export quality | [Word export](src-tauri/engine/pdf_word.py), [Excel export](src-tauri/engine/pdf_tables.py) and [other PDF operations](src-tauri/engine/pdf_tools.py) |
| Change desktop menus, file opening or tray behavior | [Shell menu generator](scripts/shell-menus.mjs), [desktop integration](src-tauri/src/integration.rs) and [tray](src-tauri/src/tray.rs) |
| Customize Windows setup | [Wizard and optional tools](src-tauri/integration/components.nsh), [landscape artwork](scripts/installer-art.mjs) and [installer icon](scripts/setup-icon.mjs) |
| Verify a change | [Test suites](tests/) and [coverage notes](docs/verification.md) |

### Follow a file through the app

1. [The frontend build](scripts/frontend.mjs) copies `public/`, emits JavaScript from `src/` and generates the desktop menu definitions. Imports in TypeScript use the emitted `.js` filenames.
2. [The app entry point](src/app.ts) starts in `bootstrap`. Navigation calls `render`, which loads the screen template and connects controls through `bindView`.
3. For a conversion, `enqueue` creates a task. `nextJob` passes it to [`execute`](src/files.ts). In a desktop window this calls the [`run_task` command](src-tauri/src/main.rs).
4. [The Rust engine dispatcher](src-tauri/src/engines.rs) selects the converter. A PDF-to-Word job runs [`convert_pdf_word`](src-tauri/engine/pdf_word.py). The resulting paths return to the queue for display.

The PDF editor has a separate save path. Each tab owns its page snapshots and undo history. `savePages` renders annotations for export and sends the edited pages to the desktop bridge. If you change a mark, check both its appearance on screen and the saved copy.

## Before submitting a change

```sh
npm run format:check
npm run typecheck
npx playwright install chromium
npm test
```

Use `npm run format` to format TypeScript, HTML, CSS and JavaScript. For Rust use `cargo fmt --manifest-path src-tauri/Cargo.toml`. Python files use Ruff with a line length of 110. Run the [document tests](docs/verification.md#document-tests) for engine changes.

For UI changes, try English and Arabic at the minimum 800 × 600 window size and at a wider desktop size. Use sample documents when sharing screenshots. For a bug fix, include the steps to reproduce it and the test that covers it.

## Portable builds and releases

- `npm run desktop:portable` builds the desktop executable without making an installer. Windows output is `src-tauri/target/release/malafaty.exe`.
- To update the wizard artwork, run `npm run installer:art` on Windows with Playwright Chromium installed. Commit the two generated bitmaps in `src-tauri/icons/`. Regular builds reuse those bitmaps and generate the rounded installer icon from the original tray logo.
- For a self-contained Windows build, prepare the Python, site-packages and Tesseract directories under `src-tauri/engine-runtime/` **before** building. Follow the Windows staging steps in the [packaging workflow](.github/workflows/publish-installers.yml). The [runtime packager](scripts/package-runtime.mjs) copies the required engines beside the executable. Keep the `engines` and `icons` directories with the app.
- The same workflow describes Fedora RPM dependencies and release checks. The publish workflow uses a manual trigger. For a release, keep the versions in [package.json](package.json), [Cargo.toml](src-tauri/Cargo.toml) and [tauri.conf.json](src-tauri/tauri.conf.json) in sync and refresh both lockfiles.

Edit the source files. The build recreates `dist/`, `src-tauri/target/`, Tauri schemas and `src-tauri/integration/generated/`. Local engines, Windows copies, personal output, logs and signing keys stay outside Git through [the ignore rules](.gitignore).
