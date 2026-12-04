package main

import (
	"archive/zip"
	"context"
	_ "embed"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

//go:embed office_windows.ps1
var microsoftOfficeScript string

func probeMicrosoftOffice(found map[string]EngineStatus) {
	for _, item := range []struct{ engine, executable string }{
		{"word", "WINWORD.EXE"}, {"excel", "EXCEL.EXE"}, {"powerpoint", "POWERPNT.EXE"},
	} {
		for _, base := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)")} {
			if !filepath.IsAbs(base) {
				continue
			}
			for _, dir := range []string{"root/Office16", "Office16", "Office15"} {
				path := filepath.Join(base, "Microsoft Office", filepath.FromSlash(dir), item.executable)
				if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
					found[item.engine] = EngineStatus{Path: path, Version: filepath.Base(dir), Bytes: info.Size()}
					break
				}
			}
			if found[item.engine].Path != "" {
				break
			}
		}
	}
}

func convertMicrosoftOffice(ctx context.Context, op Operation) error {
	source := op.Inputs[0]
	if err := checkOfficePackage(source); err != nil {
		return err
	}
	stage := filepath.Dir(op.Output)
	script := filepath.Join(stage, "export-office.ps1")
	if err := os.WriteFile(script, []byte(microsoftOfficeScript), 0600); err != nil {
		return err
	}
	system := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	native, cancel := context.WithTimeout(ctx, 75*time.Second)
	defer cancel()
	_, err := command(native, stage, system, "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass",
		"-File", script, "-Engine", op.Route.Engine, "-InputFile", source, "-OutputFile", op.Output)
	if err == nil {
		err = validateResult(op.Output, op.Route)
	}
	if err == nil || ctx.Err() != nil {
		return err
	}
	if op.Engines.Found["libreoffice"].Path == "" {
		return fmt.Errorf("Microsoft Office could not export this document: %w", err)
	}
	if removeErr := os.Remove(op.Output); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
		return errors.Join(err, removeErr)
	}
	if fallback := convertOffice(ctx, op); fallback != nil {
		return errors.Join(err, fallback)
	}
	return nil
}

func checkOfficePackage(path string) error {
	archive, err := zip.OpenReader(path)
	if err != nil {
		return err
	}
	defer archive.Close()
	for _, file := range archive.File {
		name := strings.ToLower(file.Name)
		switch {
		case strings.HasPrefix(name, "xl/querytables/"), name == "xl/connections.xml", strings.HasPrefix(name, "xl/externallinks/"):
			return errors.New("this workbook uses external data connections. Export requires a local copy of the data")
		case strings.HasSuffix(name, ".rels"):
			if err = checkOfficeRelationships(file); err != nil {
				return err
			}
		}
	}
	return nil
}

func checkOfficeRelationships(file *zip.File) error {
	const maxRelationshipBytes = 2 << 20
	if file.UncompressedSize64 > maxRelationshipBytes {
		return errors.New("an Office relationship file is too large")
	}
	input, err := file.Open()
	if err != nil {
		return err
	}
	defer input.Close()
	decoder := xml.NewDecoder(io.LimitReader(input, maxRelationshipBytes+1))
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "Relationship" {
			continue
		}
		var external, hyperlink bool
		for _, attr := range start.Attr {
			if attr.Name.Local == "TargetMode" {
				external = strings.EqualFold(attr.Value, "External")
			}
			if attr.Name.Local == "Type" {
				hyperlink = strings.HasSuffix(attr.Value, "/hyperlink")
			}
		}
		if external && !hyperlink {
			return errors.New("this Office document links to external content. Embed those resources before exporting")
		}
	}
}
