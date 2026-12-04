# Conversion matrix

`offline-converter routes --json` emits the individual route definitions, platforms, engine requirements, quality scores, expected loss, settings and test labels. Add `--available` for this machine's executable routes. Menu catalogs are generated from available engines.

| Input | Output or operation | Engine | Coverage and conditions |
| --- | --- | --- | --- |
| PDF | Editable DOCX | pdfplumber, PDFium, Pillow and python-docx | Rebuilds styled text, pictures and simple ruled tables. Image-only pages become pictures. A lighter pypdf route rebuilds text when the rich stack is unavailable. |
| PDF | DOCX preserving page appearance | PDFium, Pillow and python-docx | Creates one image per original page at the selected DPI. Visible artwork, typography and layout are retained. |
| PDF | TXT, MD, HTML | pypdf | Requires selectable text. Image content is omitted, and reading order can vary. |
| PDF | PNG, JPEG, WebP | PDFium and Pillow. Poppler alternative for PNG/JPEG | Windows and Fedora fixtures with PDFium. Poppler tested on Fedora. Output directory contains one image per page. |
| PDF | PPTX | PDFium, Pillow, python-pptx | Windows fixture. One image per slide. |
| PDF | EPUB | pypdf | Windows fixture. Reflowable text. |
| PDF | XLSX and Extract Tables | pdfplumber and openpyxl | Windows fixture. Best with ruled tables. |
| PDF | Compress, Merge, Split, Extract pages, Extract images | pypdf and Pillow for images | Windows fixtures. Page selections are one-based. Compress may produce a larger file. Vector/inline graphics are omitted from image extraction. |
| PDF | Rotate pages, Remove pages, Crop margins | pypdf | Works on all or selected pages where applicable. Cropping only adjusts visible margins. Removing pages can omit bookmarks. |
| PDF | Add page numbers, Add text watermark | pypdf and ReportLab | Adds selectable text to the visible page. Watermarks accept Western European text. |
| PDF | SVG | Poppler | Fedora fixture. First page only. |
| PDF, PNG, JPEG | Searchable PDF, editable Word OCR | Tesseract, Python PDF and Office packages | Tested on Fedora with English and Arabic models. Arabic PDF text extraction order varies by reader. |
| PNG, JPEG, GIF, WebP | PNG, JPEG, GIF, WebP, PDF | Go, Pillow | Windows image fixtures. Animated inputs use one frame. Image PDF contains an embedded raster page. |
| DOCX, XLSX, PPTX | PDF | Microsoft Word, Excel, PowerPoint respectively | Windows only, using installed desktop Office through COM. Native renderer preserves supported Office content. LibreOffice serves as an optional fallback. |
| DOCX, DOC, ODT, XLSX, PPTX, CSV/TSV | PDF, plus DOCX/DOC/ODT interchange | LibreOffice | Tested on Fedora. Font substitution and feature loss possible. |
| DOCX, DOC, ODT, CSV, TSV | PDF followed by raster images for permitted pairs | LibreOffice + PDFium or Poppler | Multi-stage plan. DOCX-to-PNG fixture tested on Fedora. |
| PDF | DOC via DOCX | Python PDF and Word libraries plus LibreOffice | Multi-stage plan. |
| MD, DOCX, EPUB | Markdown, DOCX, EPUB or HTML | Pandoc | All nine routes tested on Fedora. Word and EPUB exports omit images and document metadata. |
| MD, EPUB | DOCX then PDF | Pandoc and LibreOffice | Multi-stage plan. |
| WAV, MP3, FLAC, MP4, WebM | WAV, MP3, FLAC or MP4/WebM video | FFmpeg and FFprobe | Windows fixture. Requires the corresponding installed encoders. Keeps the first selected stream of each type. |
| Any regular file or selection | ZIP, 7z for single input | Go or 7-Zip | Windows fixture. Standard ZIP, 7z creation only. |
| ZIP | Extract files | Go | Windows fixtures and unsafe path rejection. Limits 10,000 entries and 4 GiB extracted. |
| CSV, TSV | CSV, TSV, JSON, XLSX | Go, openpyxl | Windows fixture. XLSX stores cells as text. JSON stores arrays of strings. |
| XLSX | CSV, TSV | openpyxl | Windows fixture. First worksheet, cached values only. |
| CSV, Parquet | Parquet, CSV | PyArrow | Fedora fixtures. CSV cannot preserve schema. |
| TXT | HTML | Go | Windows fixture. UTF-8 source and escaped markup. |
| TTF, WOFF | WOFF, TTF | FontTools | Fedora fixtures. CFF-flavored WOFF cannot be emitted as TTF. |
| OBJ, STL, PLY | OBJ, STL, PLY | trimesh | Fedora fixtures. Exports triangle geometry without materials, colors or textures. |
| STEP | STL | OpenCascade through CadQuery OCP | Fedora fixture. Tessellates solids into a triangular mesh, with parametric CAD features omitted. |

PDFium caps single rendered pages at 32 megapixels and the document at 500 pages. Native archive extraction rejects special entries and unsafe paths. Exact availability depends on the engine build, the input, and the desktop integration.
