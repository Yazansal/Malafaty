package main

import (
	"context"
	"fmt"
	"html"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

func desktopDir() (string, error) {
	if p := os.Getenv("XDG_DATA_HOME"); filepath.IsAbs(p) {
		return p, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".local", "share"), nil
}

func integrateMenus(root string, _ Config, menu Menu, remove bool) error {
	data, err := desktopDir()
	if err != nil {
		return err
	}
	dir := filepath.Join(data, "kio", "servicemenus", "offline-converter")
	// Dolphin scans the servicemenus directory itself, so keep names there.
	dir = filepath.Dir(dir)
	files, _ := filepath.Glob(filepath.Join(dir, "offline-converter-*.desktop"))
	if remove {
		menu.Sources = nil
	}
	if !remove {
		if err = os.MkdirAll(dir, 0755); err != nil {
			return err
		}
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		exe = desktopExec(exe)
		for id, source := range menu.Sources {
			if source.MIME == "" {
				continue
			}
			for _, group := range []string{"favorite", "tool", "more"} {
				var actions []string
				var sections strings.Builder
				for _, action := range source.Entries {
					if action.Group != group {
						continue
					}
					actions = append(actions, action.ID)
					fmt.Fprintf(&sections, "\n[Desktop Action %s]\nName=%s\nName[ar]=%s\nIcon=%s\nExec=%s submit-shell --to %s -- %%F\n", action.ID, action.EN, action.AR, action.Icon, exe, action.ID)
				}
				if group == "favorite" {
					actions = append(actions, "advanced")
					fmt.Fprintf(&sections, "\n[Desktop Action advanced]\nName=%s\nName[ar]=%s\nIcon=preferences-system\nExec=%s advanced -- %%F\n", menu.Advanced.EN, menu.Advanced.AR, exe)
				}
				// Multi-file-only actions use separate service menu files with a selection limit.
				for _, action := range source.Entries {
					if action.Group != group || action.Minimum < 2 {
						continue
					}
					actions = slices.DeleteFunc(actions, func(id string) bool { return id == action.ID })
					part := fmt.Sprintf("[Desktop Action %s]\nName=%s\nName[ar]=%s\nIcon=%s\nExec=%s submit-shell --to %s -- %%F\n", action.ID, action.EN, action.AR, action.Icon, exe, action.ID)
					body := desktopHeader(menu.Title, source.MIME, []string{action.ID}, action.Minimum) + part
					if err = writeDesktop(filepath.Join(dir, "offline-converter-"+id+"-"+action.ID+".desktop"), body); err != nil {
						return err
					}
				}
				if len(actions) == 0 {
					continue
				}
				title := menu.Title
				if group == "more" {
					title = Label{menu.Title.EN + " · " + menu.More.EN, menu.Title.AR + " · " + menu.More.AR}
				}
				body := desktopHeader(title, source.MIME, actions, 0) + strings.TrimSpace(sections.String()) + "\n"
				if err = writeDesktop(filepath.Join(dir, "offline-converter-"+id+"-"+group+".desktop"), body); err != nil {
					return err
				}
			}
		}
	}
	// Remove only the previous application-owned entries that no longer apply.
	desired := map[string]bool{}
	for id, source := range menu.Sources {
		if source.MIME == "" {
			continue
		}
		desired[id+"-favorite"] = true
		for _, e := range source.Entries {
			if e.Minimum > 1 {
				desired[id+"-"+e.ID] = true
			} else {
				desired[id+"-"+e.Group] = true
			}
		}
	}
	for _, p := range files {
		key := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(p), "offline-converter-"), ".desktop")
		if !desired[key] {
			if err = os.Remove(p); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
	}
	if remove {
		for _, name := range []string{"integrated", "menus.json"} {
			if err = os.Remove(filepath.Join(root, name)); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
		return nil
	}
	return os.WriteFile(filepath.Join(root, "integrated"), nil, 0600)
}

func desktopExec(path string) string {
	r := strings.NewReplacer(`\`, `\\\\`, `"`, `\\"`, `$`, `\\$`, string(rune(96)), `\\`+string(rune(96)), "%", "%%")
	return `"` + r.Replace(path) + `"`
}

func desktopHeader(title Label, mime string, actions []string, minimum int) string {
	header := fmt.Sprintf("[Desktop Entry]\nType=Service\nMimeType=%s;\nX-KDE-Protocols=file\nX-KDE-Priority=TopLevel\nX-KDE-Submenu=%s\nX-KDE-Submenu[ar]=%s\nActions=%s;\n", mime, title.EN, title.AR, strings.Join(actions, ";"))
	if minimum > 1 {
		header += fmt.Sprintf("X-KDE-MinNumberOfUrls=%d\n", minimum)
	}
	return header + "\n"
}

func writeDesktop(path, body string) error { return os.WriteFile(path, []byte(body), 0755) }

func zenity(args ...string) (string, error) {
	path, err := exec.LookPath("zenity")
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, args...)
	configureChild(cmd)
	out, err := cmd.Output()
	return strings.TrimSpace(string(out)), err
}

func showMessage(_, title, body string) error {
	_, err := zenity("--info", "--title", title, "--no-markup", "--text", body)
	return err
}

func promptPages(_ string, c Config) (string, error) {
	title := Label{"Extract pages", "استخراج الصفحات"}.Local(c.Language)
	text := Label{"Enter page numbers, for example 1,3-5", "أدخل أرقام الصفحات، مثلاً 1,3-5"}.Local(c.Language)
	out, err := zenity("--entry", "--title", title, "--text", text)
	if err != nil {
		return "", nil
	}
	return out, nil
}

func desktopPDFTool(root string, c Config, paths []string, target string) error {
	title := targets[target].Label.Local(c.Language)
	message := Label{"Pages, for example 1,3-5. Leave blank for all pages.", "أدخل الصفحات، مثلاً 1,3-5، أو اترك الحقل فارغاً لتحديد الكل."}
	if target == "remove-pages" {
		message = Label{"Pages to remove, for example 1,3-5", "الصفحات المطلوب حذفها، مثلاً 1,3-5"}
	}
	pages, err := zenity("--entry", "--title", title, "--text", message.Local(c.Language))
	if err != nil {
		return nil
	}
	options := []string{"--to", target, "--pages", pages}
	var flag, value string
	var hint Label
	switch target {
	case "rotate":
		flag, value = "--rotation", "90"
		hint = Label{"Clockwise rotation (90, 180, or 270 degrees)", "التدوير باتجاه عقارب الساعة (90 أو 180 أو 270 درجة)"}
	case "crop":
		flag, value = "--margin", "12"
		hint = Label{"Margin to hide on each edge (1–500 points)", "الهامش المخفي من كل جانب (1–500 نقطة)"}
	case "page-numbers":
		flag, value = "--start", "1"
		hint = Label{"First page number (1–99999)", "رقم الصفحة الأول (1–99999)"}
	case "watermark":
		flag = "--watermark"
		hint = Label{"Watermark text (up to 80 Western European characters)", "نص العلامة المائية (حتى 80 حرفاً من لغات أوروبا الغربية)"}
	}
	if flag != "" {
		value, err = zenity("--entry", "--title", title, "--text", hint.Local(c.Language), "--entry-text", value)
		if err != nil {
			return nil
		}
		options = append(options, flag, value)
	}
	if err = convertCLI(root, c, append(append(options, "--"), paths...), false); err != nil {
		return showMessage(root, title, err.Error())
	}
	return nil
}

func desktopToolbox(root string, c Config) error {
	set, err := loadEngineCache(root, c, false)
	if err != nil {
		return err
	}
	title := Label{"PDF toolbox", "أدوات PDF"}.Local(c.Language)
	args := []string{"--list", "--width=590", "--height=360", "--title", title, "--column", "ID", "--hide-column=1", "--print-column=1", "--column", title}
	base := len(args)
	for _, entry := range menuEntries("pdf", 1, c, set) {
		if isPDFTool(entry.ID) {
			args = append(args, entry.ID, entry.Label.Local(c.Language))
		}
	}
	if len(args) == base {
		return showMessage(root, title, Label{"Install the Recommended libraries to use these PDF tools.", "ثبّت المكتبات الموصى بها لاستخدام أدوات PDF."}.Local(c.Language))
	}
	target, err := zenity(args...)
	if err != nil || !isPDFTool(target) {
		return nil
	}
	selected, err := zenity("--file-selection", "--multiple", "--separator", "\n", "--title", title, "--file-filter=PDF | *.pdf *.PDF")
	if err != nil || selected == "" {
		return nil
	}
	return desktopPDFTool(root, c, strings.Split(selected, "\n"), target)
}

func desktopAdvanced(root string, c Config, paths []string, _ bool) error {
	if len(paths) == 0 {
		out, err := zenity("--file-selection", "--multiple", "--separator", "\n")
		if err != nil || out == "" {
			return nil
		}
		paths = strings.Split(out, "\n")
	}
	set, err := loadEngineCache(root, c, false)
	if err != nil {
		return err
	}
	entries := buildSelectedMenu(paths, c, set)
	if len(entries) == 0 {
		return showMessage(root, advancedTitle.Local(c.Language), Label{"No routes available for this selection.", "لا توجد تحويلات متاحة لهذا التحديد."}.Local(c.Language))
	}
	args := []string{"--list", "--width=860", "--height=470", "--title", advancedTitle.Local(c.Language), "--column", "ID", "--hide-column=1", "--print-column=1", "--column", Label{"Format", "الصيغة"}.Local(c.Language), "--column", Label{"Expected changes", "التغييرات المتوقعة"}.Local(c.Language)}
	for _, e := range entries {
		args = append(args, e.ID, e.Label.Local(c.Language), html.EscapeString(e.Warning))
	}
	chosen, err := zenity(args...)
	if err != nil || chosen == "" {
		return nil
	}
	options := []string{"--to", chosen}
	if chosen == "png" || chosen == "jpg" || chosen == "webp" || chosen == "pptx" || strings.HasPrefix(chosen, "ocr-") {
		value, e := zenity("--entry", "--title", advancedTitle.Local(c.Language), "--text", Label{"Rendering DPI (72–400)", "دقة العرض (72–400)"}.Local(c.Language), "--entry-text", "150")
		if e != nil {
			return nil
		}
		options = append(options, "--dpi", value)
	}
	if chosen == "jpg" {
		value, e := zenity("--entry", "--title", advancedTitle.Local(c.Language), "--text", Label{"JPEG quality (1–100)", "جودة JPEG (1–100)"}.Local(c.Language), "--entry-text", "90")
		if e != nil {
			return nil
		}
		options = append(options, "--jpeg-quality", value)
	}
	if strings.HasPrefix(chosen, "ocr-") {
		languages := slices.Clone(set.OCR)
		if len(languages) == 2 {
			languages = append(languages, "eng+ara")
		}
		value, e := zenity(append([]string{"--list", "--title", advancedTitle.Local(c.Language), "--column", Label{"OCR language", "لغة التعرف الضوئي"}.Local(c.Language)}, languages...)...)
		if e != nil || value == "" {
			return nil
		}
		options = append(options, "--language", value)
	}
	return convertCLI(root, c, append(append(options, "--"), paths...), true)
}

func desktopNotify(root string, c Config, j Job) error {
	path, err := exec.LookPath("notify-send")
	if err != nil {
		return err
	}
	success := j.Status == "completed"
	title := Label{"Conversion complete", "اكتمل التحويل"}
	if !success {
		title = Label{"Conversion needs attention", "التحويل يحتاج إلى متابعة"}
	}
	body := html.EscapeString(filepath.Base(j.Inputs[0]))
	args := []string{"--app-name=Malafaty", "--expire-time=12000", "--action=details=" + Label{"View details", "عرض التفاصيل"}.Local(c.Language)}
	if len(j.Outputs) > 0 {
		args = append(args, "--action=file="+Label{"Open output", "فتح الملف الناتج"}.Local(c.Language), "--action=folder="+Label{"Open folder", "فتح المجلد"}.Local(c.Language))
	}
	if !success {
		args = append(args, "--action=retry="+Label{"Retry", "إعادة المحاولة"}.Local(c.Language))
	}
	args = append(args, "--", title.Local(c.Language), body)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, args...)
	configureChild(cmd)
	out, err := cmd.Output()
	if err != nil {
		return err
	}
	switch action := strings.TrimSpace(string(out)); action {
	case "details", "file", "folder":
		return openJob(root, action, j.ID)
	case "retry":
		return retry(root, j.ID)
	}
	return nil
}

func saveNativeCatalog(_ string, _ Menu) error { return nil }

func desktopTray(root string, c Config) error {
	const tray = "/usr/share/offline-converter/tray.py"
	if _, err := os.Stat(tray); err != nil {
		return fmt.Errorf("tray support requires the packaged Ayatana indicator script: %w", err)
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command("/usr/bin/python3", "-I", tray, exe, root)
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

func desktopUtility(root string, c Config, mode string) error {
	switch mode {
	case "history-ui":
		jobs, err := listJobs(root)
		if err != nil {
			return err
		}
		slices.Reverse(jobs)
		args := []string{"--list", "--width=800", "--height=430", "--title", Label{"Conversion history", "سجل التحويل"}.Local(c.Language), "--column", "ID", "--hide-column=1", "--print-column=1", "--column", Label{"Status", "الحالة"}.Local(c.Language), "--column", Label{"File", "الملف"}.Local(c.Language)}
		for _, j := range jobs {
			args = append(args, j.ID, j.Status, filepath.Base(j.Inputs[0]))
		}
		id, err := zenity(args...)
		if err != nil || id == "" {
			return nil
		}
		return openJob(root, "details", id)
	case "engines-ui":
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		action, err := zenity("--list", "--width=515", "--height=320", "--title", Label{"Conversion engines", "محركات التحويل"}.Local(c.Language), "--column", "ID", "--hide-column=1", "--print-column=1", "--column", Label{"Action", "الإجراء"}.Local(c.Language), "status", Label{"Installed engines", "المحركات المثبتة"}.Local(c.Language), "refresh", Label{"Refresh discovery", "تحديث المحركات"}.Local(c.Language), "install", Label{"Install optional Python packages", "تثبيت حزم بايثون الاختيارية"}.Local(c.Language), "remove", Label{"Remove optional Python packages", "إزالة حزم بايثون الاختيارية"}.Local(c.Language))
		if err != nil || action == "" {
			return nil
		}
		title := Label{"Conversion engines", "محركات التحويل"}.Local(c.Language)
		args := []string{}
		switch action {
		case "refresh":
			args = []string{"refresh"}
		case "remove":
			if _, err = zenity("--question", "--title", title, "--text", Label{"Remove the app-managed Python environment?", "هل تريد إزالة بيئة بايثون التي يديرها التطبيق؟"}.Local(c.Language)); err != nil {
				return nil
			}
			args = []string{"remove", "--yes"}
		case "install":
			profile, e := zenity("--list", "--title", title, "--column", "Profile", "minimal", "standard", "full", "custom")
			if e != nil || profile == "" {
				return nil
			}
			var packages []string
			if profile == "custom" {
				text, e := zenity("--entry", "--title", title, "--text", "pypdf pypdfium2 python-docx python-pptx openpyxl Pillow pdfplumber pyarrow fonttools trimesh cadquery-ocp-novtk")
				if e != nil {
					return nil
				}
				packages = strings.Fields(text)
			}
			estimate, e := command(context.Background(), "", exe, append([]string{"engines", "profile", profile}, packages...)...)
			if e != nil {
				return showMessage(root, title, e.Error())
			}
			if _, e = zenity("--question", "--title", title, "--no-markup", "--text", estimate); e != nil {
				return nil
			}
			args = append([]string{"install", profile, "--yes"}, packages...)
		}
		result, err := command(context.Background(), "", exe, append([]string{"engines"}, args...)...)
		if err != nil {
			result = err.Error()
		}
		if strings.TrimSpace(result) == "" {
			result, _ = command(context.Background(), "", exe, "engines")
		}
		return showMessage(root, title, result)
	case "preferences-ui":
		title := Label{"Preferences", "التفضيلات"}.Local(c.Language)
		language, err := zenity("--list", "--title", title, "--column", "Language", "en", "ar")
		if err != nil || language == "" {
			return nil
		}
		if err = settingsCLI(root, c, []string{"language", language}); err != nil {
			return showMessage(root, title, err.Error())
		}
		c.Language = language
		favorites, err := zenity("--entry", "--title", title, "--text", Label{"Comma-separated format IDs in menu order", "معرفات الصيغ مرتبة ومفصولة بفواصل"}.Local(c.Language), "--entry-text", strings.Join(c.Favorites, ","))
		if err != nil {
			return nil
		}
		if err = settingsCLI(root, c, []string{"favorites", favorites}); err != nil {
			return showMessage(root, title, err.Error())
		}
	}
	return nil
}
