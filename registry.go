package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
)

type Label struct {
	EN string `json:"en"`
	AR string `json:"ar"`
}

func (l Label) Local(lang string) string {
	if lang == "ar" {
		return l.AR
	}
	return l.EN
}

type Format struct {
	Label
	MIME string
	Icon string
}

var formats = map[string]Format{
	"pdf":     {Label{"PDF (.pdf)", "بي دي إف (.pdf)"}, "application/pdf", "application-pdf"},
	"docx":    {Label{"Word (.docx)", "وورد (.docx)"}, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "x-office-document"},
	"doc":     {Label{"Word (.doc)", "وورد (.doc)"}, "application/msword", "x-office-document"},
	"odt":     {Label{"Writer (.odt)", "رايتر (.odt)"}, "application/vnd.oasis.opendocument.text", "x-office-document"},
	"xlsx":    {Label{"Excel (.xlsx)", "إكسل (.xlsx)"}, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "x-office-spreadsheet"},
	"pptx":    {Label{"PowerPoint (.pptx)", "باوربوينت (.pptx)"}, "application/vnd.openxmlformats-officedocument.presentationml.presentation", "x-office-presentation"},
	"png":     {Label{"PNG (.png)", "صورة PNG (.png)"}, "image/png", "image-x-generic"},
	"jpg":     {Label{"JPEG (.jpg)", "صورة JPEG (.jpg)"}, "image/jpeg", "image-x-generic"},
	"gif":     {Label{"GIF (.gif)", "صورة GIF (.gif)"}, "image/gif", "image-x-generic"},
	"webp":    {Label{"WebP (.webp)", "صورة WebP (.webp)"}, "image/webp", "image-x-generic"},
	"svg":     {Label{"SVG (.svg)", "صورة SVG (.svg)"}, "image/svg+xml", "image-x-generic"},
	"html":    {Label{"HTML (.html)", "صفحة ويب (.html)"}, "text/html", "text-html"},
	"md":      {Label{"Markdown (.md)", "ماركداون (.md)"}, "text/markdown", "text-x-generic"},
	"txt":     {Label{"Text (.txt)", "نص (.txt)"}, "text/plain", "text-x-generic"},
	"epub":    {Label{"EPUB (.epub)", "كتاب EPUB (.epub)"}, "application/epub+zip", "x-office-document"},
	"csv":     {Label{"CSV (.csv)", "جدول CSV (.csv)"}, "text/csv", "x-office-spreadsheet"},
	"tsv":     {Label{"TSV (.tsv)", "جدول TSV (.tsv)"}, "text/tab-separated-values", "x-office-spreadsheet"},
	"json":    {Label{"JSON (.json)", "بيانات JSON (.json)"}, "application/json", "text-x-generic"},
	"parquet": {Label{"Parquet (.parquet)", "بيانات Parquet (.parquet)"}, "application/vnd.apache.parquet", "x-office-spreadsheet"},
	"zip":     {Label{"ZIP (.zip)", "أرشيف ZIP (.zip)"}, "application/zip", "package-x-generic"},
	"7z":      {Label{"7-Zip (.7z)", "أرشيف 7-Zip (.7z)"}, "application/x-7z-compressed", "package-x-generic"},
	"wav":     {Label{"WAV (.wav)", "صوت WAV (.wav)"}, "audio/x-wav", "audio-x-generic"},
	"mp3":     {Label{"MP3 (.mp3)", "صوت MP3 (.mp3)"}, "audio/mpeg", "audio-x-generic"},
	"flac":    {Label{"FLAC (.flac)", "صوت FLAC (.flac)"}, "audio/flac", "audio-x-generic"},
	"mp4":     {Label{"MP4 (.mp4)", "فيديو MP4 (.mp4)"}, "video/mp4", "video-x-generic"},
	"webm":    {Label{"WebM (.webm)", "فيديو WebM (.webm)"}, "video/webm", "video-x-generic"},
	"ttf":     {Label{"TrueType (.ttf)", "خط TrueType (.ttf)"}, "font/ttf", "font-x-generic"},
	"woff":    {Label{"WOFF (.woff)", "خط WOFF (.woff)"}, "font/woff", "font-x-generic"},
	"obj":     {Label{"Wavefront (.obj)", "نموذج Wavefront (.obj)"}, "model/obj", "applications-graphics"},
	"stl":     {Label{"STL (.stl)", "نموذج STL (.stl)"}, "model/stl", "applications-graphics"},
	"ply":     {Label{"PLY (.ply)", "نموذج PLY (.ply)"}, "model/ply", "applications-graphics"},
	"step":    {Label{"STEP (.step)", "ملف STEP (.step)"}, "model/step", "applications-graphics"},
}

type Target struct {
	Label
	Ext       string `json:"ext"`
	Icon      string `json:"icon"`
	Tool      bool   `json:"tool,omitempty"`
	Minimum   int    `json:"minimum,omitempty"`
	Parameter bool   `json:"parameter,omitempty"`
}

var targets = func() map[string]Target {
	result := make(map[string]Target)
	for id, f := range formats {
		result[id] = Target{Label: f.Label, Ext: id, Icon: f.Icon}
	}
	for id, target := range map[string]Target{
		"docx-layout":  {Label{"Word (.docx) · preserve page appearance", "وورد (.docx) · الحفاظ على شكل الصفحات"}, "docx", "x-office-document", true, 0, false},
		"ocr-word":     {Label{"OCR to editable Word", "التعرف الضوئي إلى وورد قابل للتحرير"}, "docx", "x-office-document", true, 0, false},
		"ocr-pdf":      {Label{"OCR to searchable PDF", "التعرف الضوئي إلى PDF قابل للبحث"}, "pdf", "application-pdf", true, 0, false},
		"compress":     {Label{"Compress PDF", "ضغط PDF"}, "pdf", "application-pdf", true, 0, false},
		"merge":        {Label{"Merge PDFs", "دمج ملفات PDF"}, "pdf", "application-pdf", true, 2, false},
		"split":        {Label{"Split PDF", "تقسيم PDF"}, "", "application-pdf", true, 0, false},
		"pages":        {Label{"Extract pages", "استخراج الصفحات"}, "pdf", "application-pdf", true, 0, true},
		"rotate":       {Label{"Rotate pages", "تدوير الصفحات"}, "pdf", "application-pdf", true, 0, false},
		"remove-pages": {Label{"Remove pages", "حذف الصفحات"}, "pdf", "application-pdf", true, 0, true},
		"crop":         {Label{"Crop margins", "قص الهوامش"}, "pdf", "application-pdf", true, 0, false},
		"page-numbers": {Label{"Add page numbers", "إضافة أرقام الصفحات"}, "pdf", "application-pdf", true, 0, false},
		"watermark":    {Label{"Add text watermark", "إضافة علامة مائية نصية"}, "pdf", "application-pdf", true, 0, false},
		"images":       {Label{"Extract images", "استخراج الصور"}, "", "image-x-generic", true, 0, false},
		"tables":       {Label{"Extract tables", "استخراج الجداول"}, "xlsx", "x-office-spreadsheet", true, 0, false},
		"unzip":        {Label{"Extract archive", "فك الأرشيف"}, "", "package-x-generic", true, 0, false},
		"zip-set":      {Label{"Create ZIP from selection", "إنشاء أرشيف ZIP من التحديد"}, "zip", "package-x-generic", true, 2, false},
	} {
		result[id] = target
	}
	return result
}()

type Route struct {
	Source       string   `json:"source"`
	Dest         string   `json:"destination"`
	Engine       string   `json:"engine"`
	Alternatives []string `json:"alternatives,omitempty"`
	Requires     []string `json:"dependencies,omitempty"`
	Quality      int      `json:"quality"`
	Cost         int      `json:"relative_cost"`
	Loss         string   `json:"expected_loss,omitempty"`
	Settings     []string `json:"settings,omitempty"`
	Platforms    []string `json:"platforms"`
	Implemented  bool     `json:"implemented"`
	Test         string   `json:"test_coverage"`
	MultiOutput  bool     `json:"multiple_output_files,omitempty"`
	Adapter      string   `json:"adapter"`
}

func registry() []Route {
	var routes []Route
	add := func(srcs, dests, engine, needs, adapter string, quality, cost int, loss, options, coverage string, multi bool) {
		for _, src := range strings.Fields(srcs) {
			for _, dst := range strings.Fields(dests) {
				if src == dst {
					continue
				}
				routes = append(routes, Route{
					Source: src, Dest: dst, Engine: engine, Requires: strings.Fields(needs), Adapter: adapter, Quality: quality, Cost: cost,
					Loss: loss, Settings: strings.Fields(options), Platforms: []string{"windows", "linux"}, Implemented: true, Test: coverage, MultiOutput: multi,
				})
			}
		}
	}
	add("png jpg gif", "png jpg gif", "builtin", "", "image", 88, 1, "Metadata is discarded. JPEG flattens transparency, GIF uses an indexed palette, and animated GIF inputs use only the first frame.", "jpeg-quality", "fixture", false)
	add("png jpg gif webp", "webp", "python", "PIL", "webp", 90, 2, "Metadata is discarded. Animated input uses only the first frame.", "", "fixture", false)
	add("webp", "png jpg gif", "python", "PIL", "webp", 88, 2, "Metadata is discarded. Animated input uses only the first frame. JPEG flattens transparency.", "jpeg-quality", "fixture", false)
	add("csv tsv", "csv tsv json", "builtin", "", "delimited", 96, 1, "JSON output stores rows as arrays of strings, including any header.", "", "fixture", false)
	add("csv tsv", "xlsx", "python", "openpyxl", "sheet", 92, 2, "Input values are stored as strings and no formulas are generated.", "", "fixture", false)
	add("xlsx", "csv tsv", "python", "openpyxl", "sheet", 75, 2, "Exports the first worksheet and cached values. Formulas, formatting and other sheets are omitted.", "", "fixture", false)
	add("txt", "html", "builtin", "", "text", 98, 1, "", "", "fixture", false)
	add("pdf", "txt md html", "python", "pypdf", "pdf-text", 65, 2, "Rebuilds the text. Original formatting, illustrations and reading order may be lost. Scans need OCR.", "", "fixture", false)
	add("pdf", "docx", "python", "pypdf docx", "pdf-text", 60, 2, "Text-only fallback. Install Recommended libraries to recover pictures and formatting.", "", "fallback", false)
	add("pdf", "docx", "python", "pdfplumber pypdfium2 PIL docx", "pdf-word-rich", 90, 4, "Rebuilds editable text, pictures and detected tables. Complex layouts, fonts and some graphics may shift. Use preserve page appearance for the closest visual match.", "dpi", "fixture", false)
	add("pdf", "docx-layout", "python", "pypdfium2 PIL docx", "pdf-word-layout", 97, 5, "Each original page becomes a full-page picture. Layout, visible illustrations and scans are preserved. Text and table cells on these pages are image content.", "dpi", "fixture", false)
	add("pdf", "png jpg webp", "python", "pypdfium2 PIL", "pdf-render", 88, 3, "Rasterizes every page, dropping selectable text and interactive elements.", "dpi jpeg-quality", "fixture", true)
	add("pdf", "png jpg", "pdftoppm", "", "poppler-render", 88, 4, "Rasterizes every page, dropping selectable text and interactive elements.", "dpi jpeg-quality", "dependency suite", true)
	add("png jpg gif webp", "pdf", "python", "PIL", "image-pdf", 90, 2, "Creates a PDF page from the first frame. Transparency is flattened and original image metadata is omitted.", "", "fixture", false)
	add("pdf", "pptx", "python", "pypdfium2 PIL pptx", "pdf-slides", 85, 4, "Creates one slide image per page. Text, fonts, links and animations are not editable.", "dpi", "fixture", false)
	add("pdf", "epub", "python", "pypdf", "epub", 63, 2, "Creates a reflowable text e-book. Layout, images and interactive content are omitted.", "", "fixture", false)
	add("pdf", "compress split pages merge", "python", "pypdf", "pdf-tools", 90, 2, "Rewrites PDF objects. Document-level metadata and interactivity may change. Compression size varies.", "pages", "fixture", false)
	add("pdf", "rotate", "python", "pypdf", "pdf-tools", 95, 2, "Rotates selected pages without rasterizing them. Leave pages blank to rotate the whole PDF.", "pages rotation", "fixture", false)
	add("pdf", "remove-pages", "python", "pypdf", "pdf-tools", 95, 2, "Removes the selected pages. Bookmarks may be omitted.", "pages", "fixture", false)
	add("pdf", "crop", "python", "pypdf", "pdf-tools", 95, 2, "Hides the margins equally on all sides. Content outside the crop is still stored in the PDF.", "pages margin", "fixture", false)
	add("pdf", "page-numbers", "python", "pypdf reportlab", "pdf-tools", 95, 3, "Adds selectable numbers at the bottom center. The numbers may overlap existing footers.", "pages start", "fixture", false)
	add("pdf", "watermark", "python", "pypdf reportlab", "pdf-tools", 95, 3, "Overlays semi-transparent text across each selected page. Supports Western European text.", "pages watermark", "fixture", false)
	for i := range routes {
		if routes[i].Dest == "split" {
			routes[i].MultiOutput = true
		}
	}
	add("pdf", "images", "python", "pypdf PIL", "pdf-images", 95, 2, "Exports embedded raster images. Vector artwork and inline images are omitted.", "", "fixture", true)
	add("pdf", "xlsx tables", "python", "pdfplumber openpyxl", "pdf-tables", 72, 3, "Only tables detected on text pages are exported. Layout, formulas and merged cells may be lost.", "", "fixture", false)
	add("pdf png jpg", "ocr-word ocr-pdf", "python", "pypdf pypdfium2 PIL tesseract", "ocr", 62, 8, "Arabic and English recognition can make errors. Editable Word reconstructs paragraphs without the original layout.", "language dpi", "dependency suite", false)
	for i := range routes {
		if routes[i].Dest == "ocr-word" {
			routes[i].Requires = append(routes[i].Requires, "docx")
		}
	}
	add("docx doc odt xlsx pptx", "pdf", "libreoffice", "", "office", 90, 5, "Font substitutions and layout changes are possible. Macros and animations are omitted.", "", "dependency suite", false)
	for _, item := range []struct{ engine, source string }{{"word", "docx"}, {"excel", "xlsx"}, {"powerpoint", "pptx"}} {
		add(item.source, "pdf", item.engine, "", "microsoft-office", 98, 4, "Uses the installed desktop Office application. Uses installed LibreOffice if the native application cannot export. Interactive content is omitted.", "", "dependency suite", false)
		routes[len(routes)-1].Platforms = []string{"windows"}
	}
	add("docx doc odt", "docx doc odt", "libreoffice", "", "office", 87, 5, "Formatting, fonts, macros and application-specific features may change.", "", "dependency suite", false)
	add("csv tsv", "pdf", "libreoffice", "", "office", 65, 5, "Imports plain tables. Font, page layout and column widths can change.", "", "dependency suite", false)
	add("pdf", "svg", "pdftocairo", "", "cairo", 88, 4, "Exports the first page. Fonts may be converted to paths and some artwork rasterized.", "", "dependency suite", false)
	add("md docx epub", "md docx epub html", "pandoc", "", "pandoc", 80, 4, "Formatting and styles can change. Word and EPUB exports omit images and document metadata. Standalone HTML may refer to assets.", "", "dependency suite", false)
	add("wav mp3 flac mp4 webm", "wav mp3 flac", "ffmpeg", "ffprobe", "media", 90, 3, "Keeps the first audio stream. Metadata is discarded and MP3 encoding is lossy.", "", "fixture", false)
	add("mp4 webm", "mp4 webm", "ffmpeg", "ffprobe", "media", 86, 6, "Keeps the first video and audio streams. Video is re-encoded and subtitles and metadata are discarded.", "", "fixture", false)
	add("csv parquet", "csv parquet", "python", "pyarrow", "parquet", 89, 2, "CSV cannot preserve Parquet schema metadata or nested types.", "", "dependency suite", false)
	add("ttf woff", "ttf woff", "python", "fontTools", "font", 96, 2, "Font tables are preserved where supported. Font licensing restrictions still apply.", "", "dependency suite", false)
	add("obj stl ply", "obj stl ply", "python", "trimesh", "trimesh", 78, 4, "Exports geometry. Materials, texture, colors and scene structure are omitted.", "", "dependency suite", false)
	add("step", "stl", "python", "OCP", "ocp", 80, 5, "Tessellates solids in millimeters. Parametric features and materials are omitted.", "", "dependency suite", false)
	add("zip", "unzip", "builtin", "", "unzip", 100, 2, "Extracts regular files and folders. Special entries and unsafe paths are rejected.", "", "fixture", true)
	for _, r := range []struct{ dest, engine, adapter, coverage string }{
		{"zip", "builtin", "zip", "fixture"}, {"zip-set", "builtin", "zip", "fixture"}, {"7z", "7zip", "7z", "fixture"},
	} {
		add("*", r.dest, r.engine, "", r.adapter, 100, 2, "", "", r.coverage, false)
	}
	for i := range routes {
		for _, other := range routes {
			if routes[i].Source == other.Source && routes[i].Dest == other.Dest && routes[i].Engine != other.Engine {
				routes[i].Alternatives = append(routes[i].Alternatives, other.Engine)
			}
		}
	}
	return routes
}

type Plan struct {
	Steps []Route `json:"steps"`
	Score int     `json:"score"`
}

func choose(src, dst string, engine EngineSet, routes []Route) (Plan, bool) {
	var best Plan
	var visit func(string, []Route, map[string]bool, int)
	visit = func(current string, path []Route, seen map[string]bool, score int) {
		if len(path) >= 3 {
			return
		}
		for _, r := range routes {
			if !r.Implemented || !slices.Contains(r.Platforms, runtime.GOOS) || !engine.Allows(r) ||
				(r.Source != current && (r.Source != "*" || r.Dest != dst)) || seen[r.Dest] {
				continue
			}
			next := append(slices.Clone(path), r)
			if r.Dest == dst {
				score := score + 100 - r.Quality + r.Cost + len(path)*16
				if len(best.Steps) == 0 || score < best.Score {
					best = Plan{next, score}
				}
				continue
			}
			if targets[r.Dest].Tool || r.MultiOutput || r.Dest == "zip" || r.Dest == "7z" {
				continue
			}
			seen[r.Dest] = true
			visit(r.Dest, next, seen, score+100-r.Quality+r.Cost)
			delete(seen, r.Dest)
		}
	}
	// Keep search scoped to meaningful endpoint pairs, even if a mathematical path exists.
	if src == dst || !permitPair(src, dst, routes) {
		return Plan{}, false
	}
	visit(src, nil, map[string]bool{src: true}, 0)
	return best, len(best.Steps) != 0
}

func permitPair(src, dst string, routes []Route) bool {
	for _, r := range routes {
		if (r.Source == src || r.Source == "*") && r.Dest == dst {
			return true
		}
	}
	return slices.Contains([]string{"docx:png", "doc:png", "odt:png", "pdf:doc", "doc:jpg", "docx:jpg", "md:pdf", "epub:pdf", "csv:png", "tsv:png"}, src+":"+dst)
}

func extension(path string) string {
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(path), "."))
	switch ext {
	case "jpeg":
		return "jpg"
	case "markdown":
		return "md"
	case "stp":
		return "step"
	case "htm":
		return "html"
	}
	return ext
}

func detect(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("input must be a regular file")
	}
	var buf [1024]byte
	n, _ := f.Read(buf[:])
	data := buf[:n]
	ext := extension(path)
	switch {
	case bytes.Contains(data, []byte("%PDF-")) && (ext == "pdf" || bytes.HasPrefix(data, []byte("%PDF-"))):
		return "pdf", nil
	case bytes.HasPrefix(data, []byte("PK\x03\x04")), bytes.HasPrefix(data, []byte("PK\x05\x06")):
		reader, err := zip.NewReader(f, info.Size())
		if err != nil {
			return "", err
		}
		for _, part := range reader.File {
			switch part.Name {
			case "word/document.xml":
				return "docx", nil
			case "xl/workbook.xml":
				return "xlsx", nil
			case "ppt/presentation.xml":
				return "pptx", nil
			}
			if part.Name == "mimetype" {
				rc, err := part.Open()
				if err != nil {
					return "", err
				}
				var value [80]byte
				m, _ := rc.Read(value[:])
				rc.Close()
				switch string(value[:m]) {
				case "application/epub+zip":
					return "epub", nil
				case "application/vnd.oasis.opendocument.text":
					return "odt", nil
				}
			}
		}
		return "zip", nil
	}
	switch http.DetectContentType(data) {
	case "image/png":
		return "png", nil
	case "image/jpeg":
		return "jpg", nil
	case "image/gif":
		return "gif", nil
	case "image/webp":
		return "webp", nil
	case "audio/wave":
		return "wav", nil
	case "video/mp4":
		return "mp4", nil
	}
	switch ext {
	case "pdf", "png", "jpg", "gif", "webp", "zip", "docx", "odt", "xlsx", "pptx", "epub":
		return "", fmt.Errorf("contents do not match .%s", ext)
	case "json":
		if n == 0 {
			return "", errors.New("empty JSON input")
		}
		if info.Size() <= int64(n) && !json.Valid(data) {
			return "", errors.New("invalid JSON input")
		}
	}
	if _, ok := formats[ext]; ok {
		return ext, nil
	}
	return "unknown", nil
}

type Settings struct {
	DPI       int    `json:"dpi,omitempty"`
	JPEG      int    `json:"jpeg_quality,omitempty"`
	Pages     string `json:"pages,omitempty"`
	OCR       string `json:"ocr_language,omitempty"`
	Rotation  int    `json:"rotation,omitempty"`
	Margin    int    `json:"margin,omitempty"`
	Start     int    `json:"start,omitempty"`
	Watermark string `json:"watermark,omitempty"`
}

func isPDFTool(target string) bool {
	switch target {
	case "rotate", "remove-pages", "crop", "page-numbers", "watermark":
		return true
	}
	return false
}

func (s Settings) normalized() (Settings, error) {
	if s.DPI == 0 {
		s.DPI = 150
	}
	if s.JPEG == 0 {
		s.JPEG = 90
	}
	if s.OCR == "" {
		s.OCR = "eng+ara"
	}
	if s.DPI < 72 || s.DPI > 400 || s.JPEG < 1 || s.JPEG > 100 {
		return s, errors.New("DPI must be 72–400 and JPEG quality must be 1–100")
	}
	if s.OCR != "eng" && s.OCR != "ara" && s.OCR != "eng+ara" {
		return s, errors.New("OCR language must be eng, ara or eng+ara")
	}
	return s, nil
}

type Operation struct {
	Inputs   []string
	Output   string
	Route    Route
	Settings Settings
	Engines  EngineSet
}

func runRoute(ctx context.Context, op Operation) error {
	return adapters[op.Route.Adapter](ctx, op)
}
