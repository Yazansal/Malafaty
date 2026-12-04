package main

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
)

var menuTitle = Label{"Convert To", "تحويل إلى"}
var moreTitle = Label{"More formats", "مزيد من الصيغ"}
var advancedTitle = Label{"Advanced options", "خيارات متقدمة"}

var formatOrder = strings.Fields("docx doc xlsx pptx pdf png jpg webp svg html md txt epub odt gif csv tsv json parquet mp3 wav flac mp4 webm zip 7z ttf woff obj stl ply")
var toolOrder = strings.Fields("docx-layout ocr-word ocr-pdf compress merge split pages images tables rotate remove-pages crop page-numbers watermark unzip zip-set")

type MenuEntry struct {
	ID string `json:"id"`
	Target
	Group   string `json:"group"`
	Warning string `json:"warning,omitempty"`
}

type SourceMenu struct {
	MIME       string      `json:"mime,omitempty"`
	Extensions []string    `json:"extensions"`
	Entries    []MenuEntry `json:"entries"`
}

type Menu struct {
	Title    Label                 `json:"title"`
	More     Label                 `json:"more"`
	Advanced Label                 `json:"advanced"`
	Language string                `json:"language"`
	Sources  map[string]SourceMenu `json:"sources"`
}

func menuEntries(src string, count int, config Config, set EngineSet) []MenuEntry {
	routes := registry()
	var result []MenuEntry
	order := slices.Concat(config.Favorites, formatOrder, toolOrder)
	seen := map[string]bool{}
	for _, id := range order {
		if seen[id] {
			continue
		}
		seen[id] = true
		t, ok := targets[id]
		if !ok || count < max(1, t.Minimum) {
			continue
		}
		plan, ok := choose(src, id, set, routes)
		if !ok {
			continue
		}
		if strings.HasPrefix(id, "ocr-") {
			lang := defaultOCR(set)
			if lang == "" {
				continue
			}
		}
		group := "more"
		if slices.Contains(config.Favorites, id) {
			group = "favorite"
		}
		if t.Tool {
			group = "tool"
		}
		var warnings []string
		if src == "pdf" && id == "docx" {
			t.Label = Label{"Word (.docx) · editable", "وورد (.docx) · قابل للتحرير"}
		}
		for _, r := range plan.Steps {
			if r.Loss != "" {
				warnings = append(warnings, r.Loss)
			}
		}
		result = append(result, MenuEntry{ID: id, Target: t, Group: group, Warning: strings.Join(warnings, " ")})
	}
	return result
}

func buildMenu(config Config, set EngineSet) Menu {
	menu := Menu{Title: menuTitle, More: moreTitle, Advanced: advancedTitle, Language: config.Language, Sources: map[string]SourceMenu{}}
	for id, f := range formats {
		exts := []string{id}
		switch id {
		case "jpg":
			exts = append(exts, "jpeg")
		case "md":
			exts = append(exts, "markdown")
		case "step":
			exts = append(exts, "stp")
		case "html":
			exts = append(exts, "htm")
		}
		menu.Sources[id] = SourceMenu{MIME: f.MIME, Extensions: exts, Entries: menuEntries(id, 64, config, set)}
	}
	menu.Sources["unknown"] = SourceMenu{Entries: menuEntries("unknown", 64, config, set)}
	return menu
}

func buildSelectedMenu(paths []string, c Config, set EngineSet) []MenuEntry {
	if len(paths) == 0 {
		return nil
	}
	common := map[string]bool{}
	var entries []MenuEntry
	for i, path := range paths {
		src := extension(path)
		if detected, err := detect(path); err == nil {
			src = detected
		}
		current := menuEntries(src, len(paths), c, set)
		if i == 0 {
			entries = current
		}
		for _, entry := range current {
			common[entry.ID] = i == 0 || common[entry.ID]
		}
		if i == 0 {
			continue
		}
		exists := map[string]bool{}
		for _, entry := range current {
			exists[entry.ID] = true
		}
		for _, entry := range entries {
			if !exists[entry.ID] {
				common[entry.ID] = false
			}
		}
	}
	result := make([]MenuEntry, 0, len(entries))
	for _, entry := range entries {
		if common[entry.ID] {
			result = append(result, entry)
		}
	}
	return result
}

func defaultOCR(s EngineSet) string {
	english, arabic := slices.Contains(s.OCR, "eng"), slices.Contains(s.OCR, "ara")
	switch {
	case english && arabic:
		return "eng+ara"
	case english:
		return "eng"
	case arabic:
		return "ara"
	}
	return ""
}

func saveMenu(root string, c Config, set EngineSet) error {
	menu := buildMenu(c, set)
	if err := writeJSON(filepath.Join(root, "menus.json"), menu); err != nil {
		return err
	}
	return saveNativeCatalog(root, menu)
}

func validFavorites(values []string) error {
	seen := map[string]bool{}
	if len(values) > 12 {
		return fmt.Errorf("choose up to 12 favorites")
	}
	for _, id := range values {
		if target, ok := targets[id]; !ok || target.Tool || seen[id] {
			return fmt.Errorf("invalid or repeated favorite: %s", id)
		}
		seen[id] = true
	}
	return nil
}
