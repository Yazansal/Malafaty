package main

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestSystemEngineFixtures(t *testing.T) {
	python := os.Getenv("OFFLINE_CONVERTER_TEST_PYTHON")
	if python == "" {
		t.Skip("set OFFLINE_CONVERTER_TEST_PYTHON for fixture validation")
	}
	root := t.TempDir()
	if !filepath.IsAbs(python) {
		t.Fatal("test Python must be an absolute executable path")
	}
	ctx := context.Background()
	config := Config{Engines: map[string]string{"python": python}}
	set := probe(ctx, config, root)
	tool, err := filepath.Abs(filepath.Join("tests", "fixtures.py"))
	must(t, err)
	imageFixtures(t, root)
	fixture(t, filepath.Join(root, "sample.csv"), "Name,Value\nAlpha,42\n")
	fixture(t, filepath.Join(root, "sample.tsv"), "Name\tValue\nAlpha\t42\n")
	fixture(t, filepath.Join(root, "sample.md"), "# Editable fixture\n\nOffline engine test.\n")
	_, err = command(ctx, root, python, "-I", tool, "make", root)
	must(t, err)

	routes := registry()
	run := func(src, dst, adapter, path, language string) (string, error) {
		relevant := slices.DeleteFunc(slices.Clone(routes), func(r Route) bool { return r.Adapter != adapter })
		j, err := makeJob(dst, []string{path}, Settings{OCR: language, DPI: 150}, true)
		if err != nil {
			return "", err
		}
		out, _, err := convertGroup(ctx, j, j.Inputs, set, relevant)
		return out, err
	}
	runTest := func(name, src, dst, adapter, path, lang string) string {
		t.Helper()
		var output string
		t.Run(name, func(t *testing.T) {
			var err error
			output, err = run(src, dst, adapter, path, lang)
			must(t, err)
			_, err = command(ctx, root, python, "-I", tool, "system-verify", adapter, src, dst, output, lang)
			must(t, err)
		})
		return output
	}

	inputs := map[string]string{}
	for _, fmt := range []string{"pdf", "docx", "xlsx", "pptx", "csv", "tsv", "md"} {
		inputs[fmt] = filepath.Join(root, "sample."+fmt)
	}
	if os.Getenv("OFFLINE_CONVERTER_TEST_OFFICE") == "1" {
		libreOffice, hasLibreOffice := set.Found["libreoffice"]
		// Verify the native exporter itself, without accepting a LibreOffice fallback.
		delete(set.Found, "libreoffice")
		for _, sample := range []struct{ source, engine string }{{"docx", "word"}, {"xlsx", "excel"}, {"pptx", "powerpoint"}} {
			if set.Found[sample.engine].Path == "" {
				continue
			}
			runTest("native-office-"+sample.source+"-to-pdf", sample.source, "pdf", "microsoft-office", inputs[sample.source], "")
		}
		if hasLibreOffice {
			set.Found["libreoffice"] = libreOffice
		}
	} else {
		for _, engine := range []string{"word", "excel", "powerpoint"} {
			delete(set.Found, engine)
		}
	}
	if set.Found["libreoffice"].Path != "" {
		inputs["doc"] = runTest("office-docx-to-doc", "docx", "doc", "office", inputs["docx"], "")
		inputs["odt"] = runTest("office-docx-to-odt", "docx", "odt", "office", inputs["docx"], "")
		for _, src := range []string{"docx", "doc", "odt", "xlsx", "pptx", "csv", "tsv"} {
			if inputs[src] != "" {
				runTest("office-"+src+"-to-pdf", src, "pdf", "office", inputs[src], "")
			}
		}
		for _, src := range []string{"doc", "odt"} {
			for _, dst := range []string{"docx", "doc", "odt"} {
				if src != dst && inputs[src] != "" {
					runTest("office-"+src+"-to-"+dst, src, dst, "office", inputs[src], "")
				}
			}
		}
		t.Run("multistage-docx-to-png", func(t *testing.T) {
			j, e := makeJob("png", []string{inputs["docx"]}, Settings{}, true)
			must(t, e)
			out, _, e := convertGroup(ctx, j, j.Inputs, set, routes)
			must(t, e)
			entries, e := os.ReadDir(out)
			must(t, e)
			if len(entries) != 1 || filepath.Ext(entries[0].Name()) != ".png" {
				t.Fatal(entries)
			}
		})
	}
	if set.Found["pdftocairo"].Path != "" {
		runTest("poppler-pdf-to-svg", "pdf", "svg", "cairo", inputs["pdf"], "")
	}
	if set.Found["pdftoppm"].Path != "" {
		for _, dst := range []string{"png", "jpg"} {
			runTest("poppler-pdf-to-"+dst, "pdf", dst, "poppler-render", inputs["pdf"], "")
		}
	}
	if set.Found["pandoc"].Path != "" {
		inputs["epub"] = runTest("pandoc-md-to-epub", "md", "epub", "pandoc", inputs["md"], "")
		for _, src := range []string{"md", "epub", "docx"} {
			if inputs[src] == "" {
				continue
			}
			for _, dst := range []string{"md", "docx", "epub", "html"} {
				if src == dst || src == "md" && dst == "epub" {
					continue
				}
				runTest("pandoc-"+src+"-to-"+dst, src, dst, "pandoc", inputs[src], "")
			}
		}
	}
	if set.Python["pyarrow"] != "" {
		out := runTest("csv-to-parquet", "csv", "parquet", "parquet", inputs["csv"], "")
		if out != "" {
			runTest("parquet-to-csv", "parquet", "csv", "parquet", out, "")
		}
	}
	if set.Python["fontTools"] != "" {
		fonts, _ := filepath.Glob("/usr/share/fonts/*/DejaVuSans.ttf")
		if len(fonts) > 0 {
			data, err := os.ReadFile(fonts[0])
			must(t, err)
			source := filepath.Join(root, "sample.ttf")
			must(t, os.WriteFile(source, data, 0600))
			out := runTest("ttf-to-woff", "ttf", "woff", "font", source, "")
			if out != "" {
				runTest("woff-to-ttf", "woff", "ttf", "font", out, "")
			}
		}
	}
	if len(set.OCR) > 0 {
		_, err = command(ctx, root, python, "-I", tool, "make-ocr", root, strings.Join(set.OCR, "+"))
		must(t, err)
		for _, lang := range set.OCR {
			for _, src := range []string{"png", "jpg", "pdf"} {
				scan := filepath.Join(root, "scan-"+lang+"."+src)
				for _, dst := range []string{"ocr-word", "ocr-pdf"} {
					runTest("tesseract-"+lang+"-"+src+"-to-"+dst, src, dst, "ocr", scan, lang)
				}
			}
		}
	}
	if set.Python["trimesh"] != "" {
		extra := "mesh"
		if set.Python["OCP"] != "" {
			extra = "cad"
		}
		_, err = command(ctx, root, python, "-I", tool, "make-mesh", root, extra)
		must(t, err)
		for _, src := range []string{"obj", "stl", "ply"} {
			for _, dst := range []string{"obj", "stl", "ply"} {
				if src != dst {
					runTest("mesh-"+src+"-to-"+dst, src, dst, "trimesh", filepath.Join(root, "sample."+src), "")
				}
			}
		}
		if set.Python["OCP"] != "" {
			runTest("cad-step-to-stl", "step", "stl", "ocp", filepath.Join(root, "sample.step"), "")
		}
	}
}
