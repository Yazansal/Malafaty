package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
)

const version = "0.6.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 || slices.Contains([]string{"help", "--help", "-h"}, args[0]) {
		fmt.Print(`Malafaty

  convert --to FORMAT [--pages 1,3-5] [--language eng+ara] [--wait] -- FILE ...
  routes [--json] [--available]
  menu [FILE ...]
  history [--json]
  job ID
  retry ID
  open file|folder ID
  settings language en|ar
  settings favorites docx,pdf,png
  settings notifications on|off
  settings engine NAME ABSOLUTE_EXECUTABLE
  engines [--json|refresh|profile|minimal|standard|full|custom]
  engines install minimal|standard|full|custom --yes [PACKAGE ...]
  engines updates --yes
  engines remove --yes
  updates check | updates apply VERSION
  uninstall --yes
  integrate | unintegrate | tray | advanced [FILE ...]
  version
`)
		return nil
	}
	if args[0] == "version" {
		fmt.Println(version)
		return nil
	}
	root, err := stateRoot()
	if err != nil {
		return err
	}
	if args[0] == "worker" {
		return worker(context.Background(), root, 3*time.Second)
	}
	config, err := loadConfig(root)
	if err != nil {
		return err
	}
	rest := args[1:]
	switch args[0] {
	case "convert", "submit-shell":
		err = convertCLI(root, config, rest, args[0] == "submit-shell")
		if err != nil && args[0] == "submit-shell" {
			_ = showMessage(root, Label{"Conversion could not start", "تعذر بدء التحويل"}.Local(config.Language), err.Error())
		}
		return err
	case "routes":
		routes := registry()
		if slices.Contains(rest, "--available") {
			set, err := loadEngineCache(root, config, false)
			if err != nil {
				return err
			}
			routes = slices.DeleteFunc(routes, func(r Route) bool { return !set.Allows(r) })
		}
		if slices.Contains(rest, "--json") {
			return printJSON(routes)
		}
		for _, r := range routes {
			fmt.Printf("%-8s → %-10s %-13s %s\n", r.Source, r.Dest, r.Engine, r.Test)
		}
	case "menu":
		set, err := loadEngineCache(root, config, false)
		if err != nil {
			return err
		}
		if len(rest) > 0 && rest[0] == "--" {
			rest = rest[1:]
		}
		if len(rest) > 0 {
			return printJSON(buildSelectedMenu(rest, config, set))
		}
		return printJSON(buildMenu(config, set))
	case "history":
		jobs, err := listJobs(root)
		if err != nil {
			return err
		}
		slices.Reverse(jobs)
		if slices.Contains(rest, "--json") {
			return printJSON(jobs)
		}
		for _, j := range jobs {
			fmt.Printf("%s  %-12s %-10s %s\n", j.ID, j.Status, j.Target, strings.Join(j.Inputs, ", "))
		}
	case "job":
		if len(rest) != 1 {
			return errors.New("usage: job ID")
		}
		j, err := readJob(root, rest[0])
		if err != nil {
			return err
		}
		return printJSON(j)
	case "retry":
		if len(rest) != 1 {
			return errors.New("usage: retry ID")
		}
		return retry(root, rest[0])
	case "open":
		if len(rest) != 2 {
			return errors.New("usage: open file|folder ID")
		}
		return openJob(root, rest[0], rest[1])
	case "settings":
		return settingsCLI(root, config, rest)
	case "engines":
		return enginesCLI(root, config, rest)
	case "integrate":
		set, err := loadEngineCache(root, config, true)
		if err != nil {
			return err
		}
		if err = saveMenu(root, config, set); err != nil {
			return err
		}
		return integrateMenus(root, config, buildMenu(config, set), false)
	case "unintegrate":
		return integrateMenus(root, config, Menu{}, true)
	case "notify":
		if len(rest) != 1 {
			return errors.New("usage: notify ID")
		}
		j, err := readJob(root, rest[0])
		if err != nil {
			return err
		}
		return desktopNotify(root, config, j)
	case "advanced":
		fallthrough
	case "formats":
		if len(rest) > 0 && rest[0] == "--" {
			rest = rest[1:]
		}
		return desktopAdvanced(root, config, rest, args[0] == "advanced")
	case "tray":
		return desktopTray(root, config)
	case "updates":
		return updatesCLI(root, rest)
	case "uninstall":
		if !slices.Equal(rest, []string{"--yes"}) {
			return errors.New("use uninstall --yes to remove Malafaty")
		}
		return uninstallApp(root, config)
	case "toolbox":
		return desktopToolbox(root, config)
	case "history-ui", "engines-ui", "preferences-ui":
		return desktopUtility(root, config, args[0])
	default:
		return fmt.Errorf("unknown command: %s", args[0])
	}
	return nil
}

func convertCLI(root string, config Config, args []string, shell bool) error {
	fs := flag.NewFlagSet("convert", flag.ContinueOnError)
	target := fs.String("to", "", "output target")
	wait := fs.Bool("wait", false, "wait for completion")
	quiet := fs.Bool("quiet", false, "skip notification")
	pages := fs.String("pages", "", "one-based ranges")
	lang := fs.String("language", "", "Tesseract language")
	dpi := fs.Int("dpi", 0, "PDF rendering DPI")
	jpeg := fs.Int("jpeg-quality", 0, "JPEG quality")
	rotation := fs.Int("rotation", 90, "clockwise PDF rotation in degrees")
	margin := fs.Int("margin", 12, "uniform PDF crop margin in points")
	start := fs.Int("start", 1, "first PDF page number")
	watermark := fs.String("watermark", "", "PDF watermark text")
	if err := fs.Parse(args); err != nil {
		return err
	}
	paths := fs.Args()
	if shell && isPDFTool(*target) {
		return desktopPDFTool(root, config, paths, *target)
	}
	if shell && *target == "pages" && *pages == "" {
		var err error
		*pages, err = promptPages(root, config)
		if err != nil {
			return err
		}
		if *pages == "" {
			return nil
		}
	}
	if *target == "" {
		return errors.New("select a target with --to")
	}
	if *lang == "" && strings.HasPrefix(*target, "ocr-") {
		set, err := loadEngineCache(root, config, false)
		if err != nil {
			return err
		}
		*lang = defaultOCR(set)
	}
	settings := Settings{DPI: *dpi, JPEG: *jpeg, Pages: *pages, OCR: *lang}
	switch *target {
	case "rotate":
		settings.Rotation = *rotation
	case "crop":
		settings.Margin = *margin
	case "page-numbers":
		settings.Start = *start
	case "watermark":
		settings.Watermark = *watermark
	}
	j, err := makeJob(*target, paths, settings, *quiet)
	if err != nil {
		return err
	}
	if err = queueJob(root, j); err != nil {
		return err
	}
	if !*wait {
		fmt.Println(j.ID)
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	for ctx.Err() == nil {
		current, err := readJob(root, j.ID)
		if err != nil {
			return err
		}
		if current.Status != "running" && current.Status != "queued" {
			if err = printJSON(current); err != nil {
				return err
			}
			if current.Status != "completed" {
				return fmt.Errorf("conversion %s", current.Status)
			}
			return nil
		}
		time.Sleep(125 * time.Millisecond)
	}
	return ctx.Err()
}

func queueJob(root string, j Job) error {
	if err := writeJSON(jobPath(root, j.ID), j); err != nil {
		return err
	}
	if err := startSelf("worker"); err != nil {
		return fmt.Errorf("job %s was saved, but its worker could not start: %w", j.ID, err)
	}
	return nil
}

func retry(root, id string) error {
	j, err := readJob(root, id)
	if err != nil {
		return err
	}
	if !slices.Contains([]string{"failed", "partial", "interrupted"}, j.Status) {
		return errors.New("retry is only available for unsuccessful jobs")
	}
	inputs := j.Inputs
	if j.Status == "partial" && len(j.FailedInputs) > 0 {
		inputs = j.FailedInputs
	}
	next, err := makeJob(j.Target, inputs, j.Settings, j.Quiet)
	if err != nil {
		return err
	}
	if err = queueJob(root, next); err != nil {
		return err
	}
	fmt.Println(next.ID)
	return nil
}

func openJob(root, mode, id string) error {
	j, err := readJob(root, id)
	if err != nil {
		return err
	}
	if mode == "details" {
		return showMessage(root, "Malafaty", jobDetails(j))
	}
	if mode != "file" && mode != "folder" {
		return errors.New("unknown open action")
	}
	if len(j.Outputs) == 0 {
		return errors.New("job has no output")
	}
	path := j.Outputs[0]
	if !localInput(path) {
		return errors.New("invalid output path")
	}
	if mode == "folder" {
		path = filepath.Dir(path)
	}
	_, err = os.Stat(path)
	if err != nil {
		return err
	}
	return openLocal(path)
}

func jobDetails(j Job) string {
	fields := []string{j.Target + " · " + j.Status}
	fields = append(fields, j.Inputs...)
	fields = append(fields, j.Outputs...)
	fields = append(fields, j.Warnings...)
	fields = append(fields, j.Errors...)
	return strings.Join(fields, "\n")
}

func printJSON(data any) error {
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	return enc.Encode(data)
}

func startSelf(args ...string) error {
	path, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(path, args...)
	configureChild(cmd)
	cmd.Stdin = nil
	if err = cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func settingsCLI(root string, c Config, args []string) error {
	if len(args) == 0 {
		return printJSON(c)
	}
	switch args[0] {
	case "language":
		if len(args) != 2 || args[1] != "ar" && args[1] != "en" {
			return errors.New("choose en or ar")
		}
		c.Language = args[1]
	case "favorites":
		if len(args) != 2 {
			return errors.New("provide a comma-separated list of targets")
		}
		c.Favorites = strings.FieldsFunc(args[1], func(r rune) bool { return r == ',' || r == ' ' })
		if err := validFavorites(c.Favorites); err != nil {
			return err
		}
	case "notifications":
		if len(args) != 2 || args[1] != "on" && args[1] != "off" {
			return errors.New("choose on or off")
		}
		c.Notifications = args[1] == "on"
	case "engine":
		if len(args) != 3 {
			return errors.New("supply an engine ID and absolute executable path, or use 'auto'")
		}
		if !slices.ContainsFunc(engines, func(e Engine) bool { return e.ID == args[1] && e.ID != "builtin" }) {
			return errors.New("unknown engine")
		}
		if args[2] == "auto" {
			delete(c.Engines, args[1])
		} else {
			if !filepath.IsAbs(args[2]) {
				return errors.New("engine path must be absolute")
			}
			if info, err := os.Stat(args[2]); err != nil || !info.Mode().IsRegular() {
				return errors.New("engine path must point to a regular file")
			}
			c.Engines[args[1]] = args[2]
		}
	default:
		return errors.New("unknown setting")
	}
	if err := saveConfig(root, c); err != nil {
		return err
	}
	return refreshMenus(root, c, args[0] == "engine")
}

func refreshMenus(root string, c Config, refresh bool) error {
	set, err := loadEngineCache(root, c, refresh)
	if err != nil {
		return err
	}
	if err = saveMenu(root, c, set); err != nil {
		return err
	}
	if _, err = os.Stat(filepath.Join(root, "integrated")); err == nil {
		return integrateMenus(root, c, buildMenu(c, set), false)
	}
	return nil
}

var pythonProfiles = map[string][]string{
	"minimal":  {"pypdf", "pypdfium2", "python-docx", "python-pptx", "openpyxl", "Pillow", "pdfplumber", "reportlab"},
	"standard": {"pyarrow"},
	"full":     {"fonttools", "trimesh", "cadquery-ocp-novtk"},
}

func profilePackages(profile string, chosen []string) ([]string, error) {
	var packages []string
	for _, p := range []string{"minimal", "standard", "full"} {
		packages = append(packages, pythonProfiles[p]...)
		if profile == p {
			return packages, nil
		}
	}
	if profile != "custom" || len(chosen) == 0 {
		return nil, errors.New("choose minimal, standard, full or custom with package names")
	}
	for _, p := range chosen {
		if !slices.Contains(packages, p) {
			return nil, fmt.Errorf("unknown optional package: %s", p)
		}
	}
	return chosen, nil
}

func enginesCLI(root string, c Config, args []string) error {
	action := ""
	if len(args) > 0 {
		action = args[0]
	}
	switch action {
	case "refresh":
		return refreshMenus(root, c, true)
	case "updates":
		if len(args) != 2 || args[1] != "--yes" {
			return errors.New("add --yes to query PyPI for updates to optional Python packages")
		}
		python := managedPython(root)
		if _, err := os.Stat(python); err != nil {
			return errors.New("no app-managed Python environment is installed")
		}
		out, err := command(context.Background(), root, python, "-I", "-m", "pip", "--isolated", "--disable-pip-version-check", "list", "--outdated", "--format=columns", "--index-url", "https://pypi.org/simple")
		if err != nil {
			return err
		}
		if strings.TrimSpace(out) == "" {
			fmt.Println("The managed Python packages are up to date.")
		} else {
			fmt.Print(out)
		}
		return nil
	case "install":
		if len(args) < 3 || args[2] != "--yes" {
			return errors.New("review 'engines profile PROFILE' and add --yes to confirm download and installation")
		}
		return installPythonPackages(root, c, args[1], args[3:])
	case "remove":
		if len(args) != 2 || args[1] != "--yes" {
			return errors.New("add --yes to remove the app-managed Python environment")
		}
		path := filepath.Join(root, "venv")
		if err := os.RemoveAll(path); err != nil {
			return err
		}
		return refreshMenus(root, c, true)
	case "profile", "minimal", "standard", "full", "custom":
		if action == "profile" {
			if len(args) < 2 {
				return errors.New("supply an installation profile")
			}
			action = args[1]
			args = args[1:]
		}
		packages, err := profilePackages(action, args[1:])
		if err != nil {
			return err
		}
		fmt.Println("Optional Python packages", strings.Join(packages, ", "))
		fmt.Println("Planning estimates for binary wheels and installed storage")
		fmt.Println("Minimal 25–65 MB download, 70–200 MB installed")
		fmt.Println("Standard 70–170 MB download, 200–650 MB installed")
		fmt.Println("Full 140–270 MB download, 400–1100 MB installed")
		fmt.Println("Custom varies by package and architecture. System executables and OCR models are separate.")
		for _, e := range engines[2:] {
			if action == "full" || slices.Contains(e.Profiles, action) || action == "standard" && slices.Contains(e.Profiles, "minimal") {
				fmt.Printf("  %-12s %s\n", e.ID, e.URL)
			}
		}
		return nil
	}
	set, err := loadEngineCache(root, c, false)
	if err != nil {
		return err
	}
	if action == "--json" {
		return printJSON(struct {
			Definitions  []Engine
			Availability EngineSet
			Routes       []Route
		}{engines, set, registry()})
	}
	if action != "" {
		return errors.New("unknown engine manager action")
	}
	for _, e := range engines {
		s := set.Found[e.ID]
		status := "not found"
		if s.Path != "" {
			status = fmt.Sprintf("%s · %s · %d executable bytes", s.Version, s.Path, s.Bytes)
		}
		fmt.Printf("%-15s %-24s %s\n  %s\n  %s\n", e.ID, e.Name, status, e.License, e.URL)
		bySource := map[string][]string{}
		var sources []string
		for _, route := range registry() {
			if route.Engine != e.ID {
				continue
			}
			if _, ok := bySource[route.Source]; !ok {
				sources = append(sources, route.Source)
			}
			bySource[route.Source] = append(bySource[route.Source], route.Dest)
		}
		for _, src := range sources {
			fmt.Printf("  %s → %s\n", src, strings.Join(bySource[src], ", "))
		}
	}
	fmt.Println("Python packages and Tesseract language data")
	return printJSON(struct {
		Packages map[string]string
		OCR      []string
	}{set.Python, set.OCR})
}

func installPythonPackages(root string, c Config, profile string, chosen []string) error {
	packages, err := profilePackages(profile, chosen)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(root, 0700); err != nil {
		return err
	}
	unlock, locked, err := tryLock(filepath.Join(root, "engine-install.lock"))
	if err != nil {
		return err
	}
	if !locked {
		return errors.New("engine installation is already in progress")
	}
	defer unlock()
	venv := filepath.Join(root, "venv")
	p := managedPython(root)
	ctx := context.Background()
	if _, err = os.Stat(p); errors.Is(err, os.ErrNotExist) {
		base, err := pythonInstallBase(ctx, root, c)
		if err != nil {
			return err
		}
		if _, err = command(ctx, root, base, "-I", "-m", "venv", venv); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	fmt.Println("Installing the selected conversion libraries…")
	cmdArgs := []string{"-I", "-m", "pip", "--isolated", "--disable-pip-version-check", "install", "--index-url", "https://pypi.org/simple", "--only-binary=:all:"}
	out, err := command(ctx, root, p, append(cmdArgs, packages...)...)
	if out != "" {
		_, _ = io.WriteString(os.Stdout, out)
	}
	if err != nil {
		return err
	}
	delete(c.Engines, "python")
	if err = saveConfig(root, c); err != nil {
		return err
	}
	return refreshMenus(root, c, true)
}

func managedPython(root string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(root, "venv", "Scripts", "python.exe")
	}
	return filepath.Join(root, "venv", "bin", "python")
}
