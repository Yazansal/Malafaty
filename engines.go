package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
)

//go:embed engine_adapter.py
var pythonAdapter string

//go:embed pdf_word.py
var pythonWordAdapter string

type Engine struct {
	ID, Name, License, URL string
	Commands, VersionArgs  []string
	Profiles               []string
}

var engines = []Engine{
	{"builtin", "Go standard library", "BSD-3-Clause", "https://go.dev/LICENSE", nil, nil, []string{"minimal"}},
	{"python", "Python conversion packages", "See THIRD_PARTY_NOTICES.md", "https://www.python.org/", []string{"python3", "python"}, []string{"--version"}, []string{"minimal", "standard", "full"}},
	{"libreoffice", "LibreOffice", "MPL-2.0 / LGPL-3.0-or-later", "https://www.libreoffice.org/download/", []string{"soffice.com", "soffice", "libreoffice"}, []string{"--version"}, []string{"minimal"}},
	{"word", "Microsoft Word (Windows)", "Proprietary, existing installation", "https://www.microsoft.com/microsoft-365/word", nil, nil, nil},
	{"excel", "Microsoft Excel (Windows)", "Proprietary, existing installation", "https://www.microsoft.com/microsoft-365/excel", nil, nil, nil},
	{"powerpoint", "Microsoft PowerPoint (Windows)", "Proprietary, existing installation", "https://www.microsoft.com/microsoft-365/powerpoint", nil, nil, nil},
	{"pdftocairo", "Poppler · pdftocairo", "GPL-2.0-or-later", "https://poppler.freedesktop.org/", []string{"pdftocairo"}, []string{"-v"}, []string{"standard"}},
	{"pdftoppm", "Poppler · pdftoppm", "GPL-2.0-or-later", "https://poppler.freedesktop.org/", []string{"pdftoppm"}, []string{"-v"}, []string{"standard"}},
	{"tesseract", "Tesseract", "Apache-2.0", "https://github.com/tesseract-ocr/tesseract", []string{"tesseract"}, []string{"--version"}, []string{"standard"}},
	{"ffmpeg", "FFmpeg", "LGPL-2.1-or-later or GPL, build dependent", "https://ffmpeg.org/download.html", []string{"ffmpeg"}, []string{"-version"}, []string{"standard"}},
	{"ffprobe", "FFprobe", "LGPL-2.1-or-later or GPL, build dependent", "https://ffmpeg.org/download.html", []string{"ffprobe"}, []string{"-version"}, []string{"standard"}},
	{"7zip", "7-Zip", "LGPL-2.1-or-later, BSD and unRAR terms, build dependent", "https://www.7-zip.org/", []string{"7zz", "7z"}, []string{"i"}, []string{"standard"}},
	{"pandoc", "Pandoc", "GPL-2.0-or-later", "https://pandoc.org/installing.html", []string{"pandoc"}, []string{"--version"}, []string{"full"}},
}

type EngineStatus struct {
	Path    string `json:"path"`
	Version string `json:"version,omitempty"`
	Bytes   int64  `json:"executable_bytes,omitempty"`
}
type EngineSet struct {
	Found  map[string]EngineStatus `json:"engines"`
	Python map[string]string       `json:"python_packages"`
	OCR    []string                `json:"ocr_languages"`
	Codecs []string                `json:"ffmpeg_encoders"`
}

func (s EngineSet) Allows(r Route) bool {
	if r.Engine != "builtin" && s.Found[r.Engine].Path == "" {
		return false
	}
	for _, req := range r.Requires {
		if s.Found[req].Path == "" && s.Python[req] == "" {
			return false
		}
	}
	if r.Adapter == "ocr" && !(slices.Contains(s.OCR, "eng") || slices.Contains(s.OCR, "ara")) {
		return false
	}
	if r.Adapter == "media" {
		for _, encoder := range mediaEncoders(r.Dest) {
			if !slices.Contains(s.Codecs, encoder) {
				return false
			}
		}
	}
	if (r.Adapter == "pdf-render" && r.Dest == "webp") || r.Adapter == "webp" || (r.Adapter == "image-pdf" && r.Source == "webp") {
		return s.Python["pillow_webp"] != ""
	}
	return true
}

func locate(engine Engine, config Config, root string) string {
	if path := config.Engines[engine.ID]; filepath.IsAbs(path) {
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path
		}
		return ""
	}
	candidates := append([]string{}, engine.Commands...)
	if engine.ID == "python" {
		managed := managedPython(root)
		candidates = append([]string{managed}, candidates...)
	}
	if runtime.GOOS == "windows" {
		for _, base := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)")} {
			if base == "" {
				continue
			}
			switch engine.ID {
			case "7zip":
				candidates = append(candidates, filepath.Join(base, "7-Zip", "7z.exe"))
			case "libreoffice":
				candidates = append(candidates, filepath.Join(base, "LibreOffice", "program", "soffice.com"))
			case "tesseract":
				candidates = append(candidates, filepath.Join(base, "Tesseract-OCR", "tesseract.exe"))
			}
		}
	}
	for _, name := range candidates {
		path, err := exec.LookPath(name)
		if err == nil && filepath.IsAbs(path) && !strings.Contains(strings.ToLower(path), "microsoft\\windowsapps\\python") {
			return path
		}
	}
	return ""
}

func probe(ctx context.Context, config Config, root string) EngineSet {
	s := EngineSet{Found: map[string]EngineStatus{"builtin": {Path: "(built in)", Version: runtime.Version()}}, Python: map[string]string{}}
	probeMicrosoftOffice(s.Found)
	for _, engine := range engines[1:] {
		path := locate(engine, config, root)
		if path == "" {
			continue
		}
		out, err := command(ctx, "", path, engine.VersionArgs...)
		if err != nil {
			continue
		}
		version := strings.Split(strings.TrimSpace(out), "\n")[0]
		status := EngineStatus{Path: path, Version: strings.TrimSpace(version)}
		if info, err := os.Stat(path); err == nil {
			status.Bytes = info.Size()
		}
		s.Found[engine.ID] = status
	}
	if p := s.Found["python"].Path; p != "" {
		if out, err := command(ctx, "", p, "-I", "-c", pythonAdapter, "probe"); err == nil {
			_ = json.Unmarshal([]byte(out), &s.Python)
		}
	}
	if p := s.Found["tesseract"].Path; p != "" {
		out, _ := command(ctx, "", p, "--list-langs")
		for _, line := range strings.Split(out, "\n") {
			lang := strings.TrimSpace(line)
			if lang == "eng" || lang == "ara" {
				s.OCR = append(s.OCR, lang)
			}
		}
	}
	if p := s.Found["ffmpeg"].Path; p != "" {
		out, _ := command(ctx, "", p, "-hide_banner", "-encoders")
		for _, line := range strings.Split(out, "\n") {
			f := strings.Fields(line)
			if len(f) >= 2 && len(f[0]) == 6 && (strings.HasPrefix(f[0], "A") || strings.HasPrefix(f[0], "V")) {
				s.Codecs = append(s.Codecs, f[1])
			}
		}
	}
	return s
}

type cappedBuffer struct{ bytes.Buffer }

func (b *cappedBuffer) Write(p []byte) (int, error) {
	const limit = 1 << 20
	if available := limit - b.Len(); available > 0 {
		b.Buffer.Write(p[:min(available, len(p))])
	}
	return len(p), nil
}

func command(ctx context.Context, dir, path string, args ...string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("engine executable unavailable: %s", string(filepath.Base(path)))
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	c := exec.CommandContext(ctx, path, args...)
	configureChild(c)
	c.Dir = dir
	c.WaitDelay = 2 * time.Second
	var out cappedBuffer
	c.Stdout, c.Stderr = &out, &out
	err := c.Run()
	if err != nil {
		if ctx.Err() != nil {
			return out.String(), ctx.Err()
		}
		return out.String(), fmt.Errorf("%s: %w\n%s", filepath.Base(path), err, strings.TrimSpace(out.String()))
	}
	return out.String(), nil
}

func pythonConvert(ctx context.Context, op Operation) error {
	options, err := json.Marshal(op.Settings)
	if err != nil {
		return err
	}
	script := filepath.Join(filepath.Dir(op.Output), "convert.py")
	adapter := pythonAdapter
	args := []string{"-I", script, op.Route.Adapter, op.Route.Dest, op.Output, string(options), op.Engines.Found["tesseract"].Path}
	if op.Route.Adapter == "pdf-word-rich" || op.Route.Adapter == "pdf-word-layout" {
		adapter = pythonWordAdapter
		args = []string{"-I", script, op.Route.Adapter, op.Output, string(options)}
	}
	if err = os.WriteFile(script, []byte(adapter), 0600); err != nil {
		return err
	}
	args = append(args, op.Inputs...)
	_, err = command(ctx, filepath.Dir(op.Output), op.Engines.Found["python"].Path, args...)
	return err
}

func checkOCR(route Route, settings Settings, engines EngineSet) error {
	if route.Adapter != "ocr" {
		return nil
	}
	for _, lang := range strings.Split(settings.OCR, "+") {
		if !slices.Contains(engines.OCR, lang) {
			return errors.New("missing Tesseract language data: " + lang)
		}
	}
	return nil
}
