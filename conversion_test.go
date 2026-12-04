package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func fixture(t *testing.T, path, text string) {
	t.Helper()
	must(t, os.WriteFile(path, []byte(text), 0600))
}

func imageFixtures(t *testing.T, dir string) {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 160, 96))
	for y := 0; y < 96; y++ {
		for x := 0; x < 160; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: uint8(x), G: uint8(y), B: 165, A: 255})
		}
	}
	for name, encoder := range map[string]func(*os.File) error{
		"png": func(f *os.File) error { return png.Encode(f, img) },
		"jpg": func(f *os.File) error { return jpeg.Encode(f, img, nil) },
		"gif": func(f *os.File) error { return gif.Encode(f, img, nil) },
	} {
		f, err := os.Create(filepath.Join(dir, "sample."+name))
		must(t, err)
		must(t, encoder(f))
		must(t, f.Close())
	}
}

func writeZipFixture(t *testing.T, path, name, value string) {
	t.Helper()
	f, err := os.Create(path)
	must(t, err)
	w := zip.NewWriter(f)
	e, err := w.Create(name)
	must(t, err)
	_, err = e.Write([]byte(value))
	must(t, err)
	must(t, w.Close())
	must(t, f.Close())
}

func TestBuiltinRoutes(t *testing.T) {
	dir := t.TempDir()
	imageFixtures(t, dir)
	fixture(t, filepath.Join(dir, "sample.txt"), "A < B & مرحبا")
	fixture(t, filepath.Join(dir, "sample.csv"), "name,value\n\"one,two\",42\nمرحبا,0\n")
	fixture(t, filepath.Join(dir, "sample.tsv"), "name\tvalue\none,two\t42\nمرحبا\t0\n")
	writeZipFixture(t, filepath.Join(dir, "sample.zip"), "nested/file.txt", "archive fixture")
	set := EngineSet{}
	for _, r := range registry() {
		if r.Engine != "builtin" {
			continue
		}
		t.Run(r.Source+"-to-"+r.Dest, func(t *testing.T) {
			src := r.Source
			if src == "*" {
				src = "txt"
			}
			in := filepath.Join(dir, "sample."+src)
			inputs := []string{in}
			if r.Dest == "zip-set" {
				inputs = append(inputs, filepath.Join(dir, "sample.csv"))
			}
			j, err := makeJob(r.Dest, inputs, Settings{}, true)
			must(t, err)
			out, _, err := convertGroup(context.Background(), j, inputs, set, registry())
			must(t, err)
			switch r.Dest {
			case "png", "jpg", "gif":
				file, err := os.Open(out)
				must(t, err)
				defer file.Close()
				img, kind, err := image.Decode(file)
				must(t, err)
				if (kind != r.Dest && !(kind == "jpeg" && r.Dest == "jpg")) || img.Bounds().Dx() != 160 || img.Bounds().Dy() != 96 {
					t.Fatalf("image %s %v", kind, img.Bounds())
				}
			case "csv", "tsv":
				file, err := os.Open(out)
				must(t, err)
				defer file.Close()
				reader := csv.NewReader(file)
				if r.Dest == "tsv" {
					reader.Comma = '\t'
				}
				rows, err := reader.ReadAll()
				must(t, err)
				if len(rows) != 3 || rows[1][0] != "one,two" || rows[2][0] != "مرحبا" {
					t.Fatal(rows)
				}
			case "json":
				data, err := os.ReadFile(out)
				must(t, err)
				var rows [][]string
				must(t, json.Unmarshal(data, &rows))
				if len(rows) != 3 || rows[1][0] != "one,two" || rows[2][0] != "مرحبا" {
					t.Fatal(rows)
				}
			case "html":
				data, err := os.ReadFile(out)
				must(t, err)
				if !bytes.Contains(data, []byte("A &lt; B &amp; مرحبا")) {
					t.Fatal(string(data))
				}
			case "zip", "zip-set":
				z, err := zip.OpenReader(out)
				must(t, err)
				defer z.Close()
				if len(z.File) != len(inputs) || z.File[0].Name != "sample.txt" {
					t.Fatal(z.File)
				}
				content, err := z.Open("sample.txt")
				must(t, err)
				defer content.Close()
				var data bytes.Buffer
				_, err = data.ReadFrom(content)
				must(t, err)
				if data.String() != "A < B & مرحبا" {
					t.Fatal(data.String())
				}
			case "unzip":
				data, err := os.ReadFile(filepath.Join(out, "nested", "file.txt"))
				must(t, err)
				if string(data) != "archive fixture" {
					t.Fatal(string(data))
				}
			}
		})
	}
}

func TestRejectUnsafeArchiveAndPreserveInputs(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "bad.zip")
	writeZipFixture(t, source, "../../outside.txt", "outside")
	j, err := makeJob("unzip", []string{source}, Settings{}, true)
	must(t, err)
	if _, _, err = convertGroup(context.Background(), j, j.Inputs, EngineSet{}, registry()); err == nil {
		t.Fatal("expected archive rejection")
	}
	files, err := os.ReadDir(dir)
	must(t, err)
	if len(files) != 1 || files[0].Name() != "bad.zip" {
		t.Fatal(files)
	}
}

func TestWorkerBatchCollisionAndInterruptedJob(t *testing.T) {
	root, dir := t.TempDir(), t.TempDir()
	source := filepath.Join(dir, "notes %temp% — مرحبا.txt")
	second := filepath.Join(dir, "also.txt")
	already := strings.TrimSuffix(source, ".txt") + ".html"
	fixture(t, source, "first document")
	fixture(t, second, "second document")
	fixture(t, already, "prior output")
	old, err := makeJob("html", []string{source}, Settings{}, true)
	must(t, err)
	old.Status = "running"
	must(t, writeJSON(jobPath(root, old.ID), old))
	next, err := makeJob("html", []string{source, second}, Settings{}, true)
	must(t, err)
	must(t, writeJSON(jobPath(root, next.ID), next))
	must(t, worker(context.Background(), root, 35*time.Millisecond))
	old, err = readJob(root, old.ID)
	must(t, err)
	if old.Status != "interrupted" {
		t.Fatal(old)
	}
	next, err = readJob(root, next.ID)
	must(t, err)
	if next.Status != "completed" || len(next.Outputs) != 2 || !strings.Contains(next.Outputs[0], "(2).html") {
		t.Fatal(next)
	}
	data, err := os.ReadFile(already)
	must(t, err)
	if string(data) != "prior output" {
		t.Fatal(string(data))
	}
}

func TestRegistrySelectsMeaningfulPaths(t *testing.T) {
	set := EngineSet{Found: map[string]EngineStatus{"python": {Path: "/test/python"}, "libreoffice": {Path: "/test/lo"}}, Python: map[string]string{"pypdf": "1", "pypdfium2": "1", "PIL": "1", "docx": "1"}}
	routes := registry()
	tests := []struct {
		source, target string
		steps          int
	}{{"docx", "png", 2}, {"pdf", "doc", 2}, {"pdf", "docx", 1}, {"png", "docx", 0}, {"pdf", "svg", 0}}
	for _, test := range tests {
		plan, _ := choose(test.source, test.target, set, routes)
		if len(plan.Steps) != test.steps {
			t.Fatalf("%s to %s: %+v", test.source, test.target, plan)
		}
	}
	c := Config{Language: "ar", Favorites: []string{"jpg", "png", "docx"}}
	single := buildSelectedMenu([]string{"one.pdf"}, c, set)
	pair := buildSelectedMenu([]string{"one.pdf", "two.pdf"}, c, set)
	mixed := buildSelectedMenu([]string{"one.pdf", "two.png"}, c, set)
	hasMerge := func(list []MenuEntry) bool {
		return slices.ContainsFunc(list, func(e MenuEntry) bool { return e.ID == "merge" })
	}
	if len(single) < 3 || single[0].ID != "jpg" || single[0].AR == "" || hasMerge(single) || !hasMerge(pair) || hasMerge(mixed) {
		t.Fatalf("menu availability: %v %v %v", single, pair, mixed)
	}
}

func TestOptionalFixtures(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	config := Config{Engines: map[string]string{"python": os.Getenv("OFFLINE_CONVERTER_TEST_PYTHON")}}
	set := probe(ctx, config, dir)
	goDir, err := os.Getwd()
	must(t, err)
	tool := filepath.Join(goDir, "tests", "fixtures.py")
	imageFixtures(t, dir)
	fixture(t, filepath.Join(dir, "sample.csv"), "name,value\nalpha,42\nإختبار,7\n")
	fixture(t, filepath.Join(dir, "sample.tsv"), "name\tvalue\nalpha\t42\nإختبار\t7\n")
	fixture(t, filepath.Join(dir, "sample.txt"), "archive payload")
	if config.Engines["python"] != "" {
		_, err = command(ctx, dir, config.Engines["python"], "-I", tool, "make", dir)
		must(t, err)
	}
	ffmpeg := set.Found["ffmpeg"].Path
	if ffmpeg != "" {
		for _, format := range []string{"wav", "mp3", "flac", "mp4", "webm"} {
			enc := mediaEncoders(format)
			args := []string{"-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000"}
			if len(enc) == 2 {
				args = append(args, "-f", "lavfi", "-i", "color=c=blue:s=160x96:r=12", "-c:v", enc[0], "-c:a", enc[1])
			} else {
				args = append(args, "-c:a", enc[0])
			}
			args = append(args, "-t", "0.4", "-threads", "2", filepath.Join(dir, "sample."+format))
			_, err = command(ctx, dir, ffmpeg, args...)
			must(t, err)
		}
	}
	count := 0
	for _, r := range registry() {
		if r.Test != "fixture" || r.Engine == "builtin" || !set.Allows(r) {
			continue
		}
		if r.Engine == "python" && config.Engines["python"] == "" {
			continue
		}
		src := r.Source
		if src == "*" {
			src = "txt"
		}
		input := filepath.Join(dir, "sample."+src)
		t.Run(r.Source+"-to-"+r.Dest, func(t *testing.T) {
			inputs := []string{input}
			if r.Dest == "merge" {
				inputs = append(inputs, filepath.Join(dir, "second.pdf"))
			}
			j, err := makeJob(r.Dest, inputs, Settings{Pages: "2", DPI: 100, Rotation: 270, Margin: 24, Start: 10, Watermark: "Café fixture"}, true)
			must(t, err)
			output, _, err := convertGroup(ctx, j, inputs, set, registry())
			must(t, err)
			switch r.Engine {
			case "python":
				_, err = command(ctx, dir, config.Engines["python"], "-I", tool, "verify", r.Source, r.Dest, output)
				must(t, err)
			case "7zip":
				result, err := command(ctx, dir, set.Found["7zip"].Path, "x", "-so", "--", output)
				must(t, err)
				if !strings.Contains(result, "archive payload") {
					t.Fatal(result)
				}
			case "ffmpeg":
				probe := set.Found["ffprobe"].Path
				contents, err := command(ctx, dir, probe, "-v", "error", "-show_streams", "-of", "json", output)
				must(t, err)
				var metadata struct {
					Streams []struct {
						Type  string `json:"codec_type"`
						Codec string `json:"codec_name"`
					} `json:"streams"`
				}
				must(t, json.Unmarshal([]byte(contents), &metadata))
				want := map[string]string{"wav": "pcm_s16le", "mp3": "mp3", "flac": "flac", "mp4": "h264", "webm": "vp9"}[r.Dest]
				if !slices.ContainsFunc(metadata.Streams, func(s struct {
					Type  string `json:"codec_type"`
					Codec string `json:"codec_name"`
				}) bool {
					return s.Codec == want
				}) {
					t.Fatalf("missing codec %s: %s", want, contents)
				}
			}
		})
		count++
	}
	if count == 0 {
		t.Skip("optional engine fixtures need configured Python, FFmpeg or 7-Zip")
	}
	t.Logf("%d optional routes exercised on %s", count, runtime.GOOS)
}

func TestMenuOrderAndUnsupportedDestination(t *testing.T) {
	c := Config{Favorites: []string{"png", "jpg"}}
	menu := buildMenu(c, EngineSet{})
	found := menu.Sources["gif"]
	if len(found.Entries) < 2 || found.Entries[0].ID != "png" || found.Entries[1].ID != "jpg" {
		t.Fatalf("%+v", found)
	}
	for _, e := range menu.Sources["pdf"].Entries {
		if strings.HasPrefix(e.ID, "ocr") || slices.Contains([]string{"docx", "pages", "pdf", "svg"}, e.ID) {
			t.Fatal(fmt.Sprint(e))
		}
	}
}
