package main

import (
	"archive/zip"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"unicode/utf8"
)

var adapters = map[string]func(context.Context, Operation) error{
	"image": convertImage, "delimited": convertDelimited, "text": convertText,
	"zip": createZip, "unzip": extractZip, "7z": create7zip, "media": convertMedia,
	"office": convertOffice, "microsoft-office": convertMicrosoftOffice, "cairo": convertCairo, "pandoc": convertPandoc,
	"poppler-render": convertPoppler, "image-pdf": pythonConvert,
	"webp": pythonConvert, "sheet": pythonConvert, "pdf-text": pythonConvert, "pdf-render": pythonConvert,
	"pdf-word-rich": pythonConvert, "pdf-word-layout": pythonConvert,
	"pdf-slides": pythonConvert, "epub": pythonConvert, "pdf-tools": pythonConvert, "pdf-images": pythonConvert,
	"pdf-tables": pythonConvert, "ocr": pythonConvert, "parquet": pythonConvert, "font": pythonConvert,
	"trimesh": pythonConvert, "ocp": pythonConvert,
}

func convertImage(_ context.Context, op Operation) error {
	in, err := os.Open(op.Inputs[0])
	if err != nil {
		return err
	}
	defer in.Close()
	cfg, _, err := image.DecodeConfig(in)
	if err != nil {
		return err
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > 64_000_000 {
		return errors.New("image exceeds 64 megapixels")
	}
	if _, err = in.Seek(0, io.SeekStart); err != nil {
		return err
	}
	img, _, err := image.Decode(in)
	if err != nil {
		return err
	}
	out, err := os.Create(op.Output)
	if err != nil {
		return err
	}
	defer out.Close()
	switch op.Route.Dest {
	case "png":
		err = png.Encode(out, img)
	case "gif":
		err = gif.Encode(out, img, nil)
	case "jpg":
		background := image.NewRGBA(img.Bounds())
		draw.Draw(background, img.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
		draw.Draw(background, img.Bounds(), img, img.Bounds().Min, draw.Over)
		err = jpeg.Encode(out, background, &jpeg.Options{Quality: op.Settings.JPEG})
	}
	if err != nil {
		return err
	}
	return out.Close()
}

func convertDelimited(_ context.Context, op Operation) error {
	in, err := os.Open(op.Inputs[0])
	if err != nil {
		return err
	}
	defer in.Close()
	r := csv.NewReader(in)
	if op.Route.Source == "tsv" {
		r.Comma = '\t'
	}
	r.FieldsPerRecord = -1
	out, err := os.Create(op.Output)
	if err != nil {
		return err
	}
	defer out.Close()
	if op.Route.Dest == "json" {
		encoder := json.NewEncoder(out)
		if _, err = io.WriteString(out, "[\n"); err != nil {
			return err
		}
		first := true
		for {
			row, e := r.Read()
			if e == io.EOF {
				break
			}
			if e != nil {
				return e
			}
			if !first {
				if _, e = io.WriteString(out, ",\n"); e != nil {
					return e
				}
			}
			first = false
			if e = encoder.Encode(row); e != nil {
				return e
			}
		}
		if _, err = io.WriteString(out, "]\n"); err != nil {
			return err
		}
		return out.Close()
	}
	w := csv.NewWriter(out)
	if op.Route.Dest == "tsv" {
		w.Comma = '\t'
	}
	for {
		row, e := r.Read()
		if e == io.EOF {
			break
		}
		if e != nil {
			return e
		}
		if e = w.Write(row); e != nil {
			return e
		}
	}
	w.Flush()
	if err = w.Error(); err != nil {
		return err
	}
	return out.Close()
}

func convertText(_ context.Context, op Operation) error {
	data, err := os.ReadFile(op.Inputs[0])
	if err != nil {
		return err
	}
	if !utf8.Valid(data) {
		return errors.New("expected UTF-8 text")
	}
	return os.WriteFile(op.Output, []byte("<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>Converted text</title></head><body><pre dir=\"auto\">"+html.EscapeString(string(data))+"</pre></body></html>\n"), 0600)
}

func createZip(ctx context.Context, op Operation) error {
	out, err := os.Create(op.Output)
	if err != nil {
		return err
	}
	defer out.Close()
	w := zip.NewWriter(out)
	seen := make(map[string]bool)
	for _, path := range op.Inputs {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		base := filepath.Base(path)
		if seen[strings.ToLower(base)] {
			return fmt.Errorf("duplicate archive filename: %s", base)
		}
		seen[strings.ToLower(base)] = true
		in, e := os.Open(path)
		if e != nil {
			return e
		}
		part, e := w.Create(base)
		if e == nil {
			_, e = io.Copy(part, in)
		}
		in.Close()
		if e != nil {
			return e
		}
	}
	if err = w.Close(); err != nil {
		return err
	}
	return out.Close()
}

func extractZip(ctx context.Context, op Operation) error {
	in, err := zip.OpenReader(op.Inputs[0])
	if err != nil {
		return err
	}
	defer in.Close()
	const byteLimit = 4 << 30
	if len(in.File) > 10000 {
		return errors.New("archive exceeds 10,000 entries")
	}
	if err = os.Mkdir(op.Output, 0700); err != nil {
		return err
	}
	var extracted uint64
	for _, f := range in.File {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		n := strings.TrimSuffix(f.Name, "/")
		if strings.ContainsAny(n, "\\:\x00") || !portableArchivePath(n) {
			return fmt.Errorf("unsafe archive path: %q", n)
		}
		dst := filepath.Join(op.Output, filepath.FromSlash(n))
		if f.FileInfo().IsDir() {
			if err = os.MkdirAll(dst, 0700); err != nil {
				return err
			}
			continue
		}
		if !f.Mode().IsRegular() || f.UncompressedSize64 > byteLimit-extracted {
			return fmt.Errorf("unsafe or oversized archive entry: %q", n)
		}
		if err = os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
			return err
		}
		count, e := extractEntry(f, dst, int64(byteLimit-extracted))
		if e != nil {
			return e
		}
		extracted += uint64(count)
	}
	return nil
}

func portableArchivePath(n string) bool {
	if n == "" || !filepath.IsLocal(filepath.FromSlash(n)) {
		return false
	}
	for _, component := range strings.Split(n, "/") {
		if component == "" || component == "." || component == ".." || strings.TrimRight(component, " .") != component {
			return false
		}
		name := strings.ToUpper(strings.SplitN(component, ".", 2)[0])
		switch name {
		case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$":
			return false
		}
		if len(name) == 4 && (strings.HasPrefix(name, "COM") || strings.HasPrefix(name, "LPT")) && name[3] >= '0' && name[3] <= '9' {
			return false
		}
	}
	return true
}

func extractEntry(f *zip.File, path string, limit int64) (int64, error) {
	rc, err := f.Open()
	if err != nil {
		return 0, err
	}
	defer rc.Close()
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return 0, err
	}
	count, copyErr := io.Copy(out, io.LimitReader(rc, limit+1))
	closeErr := out.Close()
	if count > limit {
		return count, errors.New("archive exceeded extraction size limit")
	}
	return count, errors.Join(copyErr, closeErr)
}

func create7zip(ctx context.Context, op Operation) error {
	_, err := command(ctx, filepath.Dir(op.Output), op.Engines.Found["7zip"].Path, "a", "-t7z", "-bd", "-y", "--", op.Output, op.Inputs[0])
	return err
}

var demuxers = map[string]string{"wav": "wav", "mp3": "mp3", "flac": "flac", "mp4": "mov", "webm": "matroska,webm"}

func mediaEncoders(dst string) []string {
	switch dst {
	case "wav":
		return []string{"pcm_s16le"}
	case "flac":
		return []string{"flac"}
	case "mp3":
		return []string{"libmp3lame"}
	case "webm":
		return []string{"libvpx-vp9", "libopus"}
	case "mp4":
		return []string{"libx264", "aac"}
	}
	return nil
}

func convertMedia(ctx context.Context, op Operation) error {
	src, dst := op.Route.Source, op.Route.Dest
	encoder := mediaEncoders(dst)
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file,pipe", "-format_whitelist", demuxers[src], "-threads", "2", "-i", op.Inputs[0], "-map_metadata", "-1", "-map_chapters", "-1"}
	if len(encoder) == 1 {
		args = append(args, "-map", "0:a:0", "-vn", "-c:a", encoder[0])
	} else {
		args = append(args, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", encoder[0], "-pix_fmt", "yuv420p", "-c:a", encoder[1])
	}
	args = append(args, "-threads", "2", op.Output)
	_, err := command(ctx, filepath.Dir(op.Output), op.Engines.Found["ffmpeg"].Path, args...)
	if err != nil {
		return err
	}
	field := "a:0"
	if len(encoder) > 1 {
		field = "v:0"
	}
	result, err := command(ctx, "", op.Engines.Found["ffprobe"].Path, "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", field, "-show_entries", "stream=codec_name", "-of", "csv=p=0", op.Output)
	if err == nil && strings.TrimSpace(result) == "" {
		err = errors.New("output has no playable stream")
	}
	return err
}

func convertOffice(ctx context.Context, op Operation) error {
	stage := filepath.Dir(op.Output)
	profile := filepath.Join(stage, "office-profile")
	user := filepath.Join(profile, "user")
	if err := os.MkdirAll(user, 0700); err != nil {
		return err
	}
	settings := `<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item><item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>0</value></prop></item></oor:items>`
	if err := os.WriteFile(filepath.Join(user, "registrymodifications.xcu"), []byte(settings), 0600); err != nil {
		return err
	}
	profilePath := filepath.ToSlash(profile)
	if runtime.GOOS == "windows" {
		profilePath = "/" + profilePath
	}
	uri := (&url.URL{Scheme: "file", Path: profilePath}).String()
	src := op.Inputs[0]
	dst := op.Route.Dest
	filter := map[string]string{"doc": "doc:MS Word 97", "docx": "docx:Office Open XML Text", "odt": "odt:writer8", "pdf": "pdf"}[dst]
	outDir := filepath.Join(stage, "office-output")
	if err := os.Mkdir(outDir, 0700); err != nil {
		return err
	}
	args := []string{"-env:UserInstallation=" + uri, "--headless", "--nologo", "--nodefault", "--norestore"}
	if op.Route.Source == "csv" || op.Route.Source == "tsv" {
		delimiter := "44"
		if op.Route.Source == "tsv" {
			delimiter = "9"
		}
		args = append(args, "--infilter=Text - txt - csv (StarCalc):"+delimiter+",34,76,1")
	}
	args = append(args, "--convert-to", filter, "--outdir", outDir, src)
	if _, err := command(ctx, stage, op.Engines.Found["libreoffice"].Path, args...); err != nil {
		return err
	}
	actual := filepath.Join(outDir, strings.TrimSuffix(filepath.Base(src), filepath.Ext(src))+"."+dst)
	return os.Rename(actual, op.Output)
}

func convertCairo(ctx context.Context, op Operation) error {
	_, err := command(ctx, filepath.Dir(op.Output), op.Engines.Found["pdftocairo"].Path, "-svg", "-f", "1", "-l", "1", op.Inputs[0], op.Output)
	return err
}

func convertPoppler(ctx context.Context, op Operation) error {
	if err := os.Mkdir(op.Output, 0700); err != nil {
		return err
	}
	args := []string{"-r", fmt.Sprint(op.Settings.DPI), "-png"}
	if op.Route.Dest == "jpg" {
		args = []string{"-r", fmt.Sprint(op.Settings.DPI), "-jpeg", "-jpegopt", fmt.Sprintf("quality=%d", op.Settings.JPEG)}
	}
	args = append(args, op.Inputs[0], filepath.Join(op.Output, "page"))
	_, err := command(ctx, filepath.Dir(op.Output), op.Engines.Found["pdftoppm"].Path, args...)
	return err
}

func convertPandoc(ctx context.Context, op Operation) error {
	f := map[string]string{"md": "markdown", "docx": "docx", "html": "html", "epub": "epub"}
	from, to := f[op.Route.Source], f[op.Route.Dest]
	if from == "markdown" {
		from = "markdown-raw_html"
	}
	dir := filepath.Dir(op.Output)
	engine := op.Engines.Found["pandoc"].Path
	input := op.Inputs[0]
	args := []string{"--sandbox"}
	if to == "docx" || to == "epub" {
		// Distribution builds can require on-disk writer templates. Isolate
		// untrusted parsing, then pass only document structure to the writer.
		ast := filepath.Join(dir, "document.json")
		if _, err := command(ctx, dir, engine, "--sandbox", "--data-dir", dir, "--from", from, "--to", "json", "--output", ast, input); err != nil {
			return err
		}
		stat, err := os.Stat(ast)
		if err != nil {
			return err
		}
		if stat.Size() > 64<<20 {
			return errors.New("document structure exceeds 64 MiB")
		}
		data, err := os.ReadFile(ast)
		if err != nil {
			return err
		}
		var document struct {
			Version  []int          `json:"pandoc-api-version"`
			Metadata map[string]any `json:"meta"`
			Blocks   []any          `json:"blocks"`
		}
		if err = json.Unmarshal(data, &document); err != nil {
			return err
		}
		document.Metadata = map[string]any{}
		sanitizePandoc(document.Blocks)
		data, err = json.Marshal(document)
		if err != nil {
			return err
		}
		if err = os.WriteFile(ast, data, 0600); err != nil {
			return err
		}
		input, from, args = ast, "json", nil
	}
	args = append(args, "--data-dir", dir, "--from", from, "--to", to, "--standalone", "--output", op.Output, input)
	_, err := command(ctx, dir, engine, args...)
	return err
}

func sanitizePandoc(value any) {
	switch v := value.(type) {
	case []any:
		for _, child := range v {
			sanitizePandoc(child)
		}
	case map[string]any:
		if kind, _ := v["t"].(string); kind == "Image" {
			v["t"] = "Str"
			v["c"] = ""
		} else if kind == "RawBlock" {
			v["t"] = "Null"
			delete(v, "c")
		} else if kind == "RawInline" {
			v["t"] = "Str"
			v["c"] = ""
		}
		for _, child := range v {
			sanitizePandoc(child)
		}
	}
}

var pageSelector = regexp.MustCompile(`^[1-9][0-9]*(?:-[1-9][0-9]*)?(?:,[1-9][0-9]*(?:-[1-9][0-9]*)?)*$`)
