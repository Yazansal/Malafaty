package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

func windowsScript(root, mode string, value any) (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	script := filepath.Join(filepath.Dir(exe), "desktop.ps1")
	if _, err = os.Stat(script); err != nil {
		return "", fmt.Errorf("desktop integration requires desktop.ps1 beside the executable: %w", err)
	}
	data, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	ps := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	cmd := exec.Command(ps, "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script, "-Mode", mode, "-App", exe, "-State", root, "-ReadPayload")
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000}
	cmd.Stdin = bytes.NewReader(data)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%s: %w: %s", mode, err, strings.TrimSpace(string(out)))
	}
	return strings.TrimSpace(string(out)), nil
}

func integrateMenus(root string, _ Config, _ Menu, remove bool) error {
	mode := "register"
	if remove {
		mode = "unregister"
	}
	if _, err := windowsScript(root, mode, nil); err != nil {
		return err
	}
	syscall.NewLazyDLL("shell32.dll").NewProc("SHChangeNotify").Call(0x08000000, 0, 0, 0)
	if remove {
		_ = os.Remove(filepath.Join(root, "explorer-menu.tsv"))
		err := os.Remove(filepath.Join(root, "integrated"))
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	return os.WriteFile(filepath.Join(root, "integrated"), nil, 0600)
}

func saveNativeCatalog(root string, menu Menu) error {
	var out bytes.Buffer
	brand := Label{"Malafaty · Convert To", "ملفاتي · تحويل إلى"}
	fmt.Fprintf(&out, "labels\t%s\t%s\t%s\n", brand.Local(menu.Language), menu.More.Local(menu.Language), menu.Advanced.Local(menu.Language))
	sources := make([]string, 0, len(menu.Sources))
	for id := range menu.Sources {
		sources = append(sources, id)
	}
	slices.Sort(sources)
	for _, id := range sources {
		source := menu.Sources[id]
		extensions := source.Extensions
		if id == "unknown" {
			extensions = []string{"*"}
		}
		for _, ext := range extensions {
			for _, entry := range source.Entries {
				fmt.Fprintf(&out, "route\t%s\t%s\t%s\t%s\t%s\t%d\n", ext, entry.ID, entry.Label.Local(menu.Language), entry.Icon, entry.Group, entry.Minimum)
			}
		}
	}
	file, err := os.CreateTemp(root, ".explorer-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if _, err = out.WriteTo(file); err != nil {
		_ = file.Close()
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), filepath.Join(root, "explorer-menu.tsv"))
}

func showMessage(root, title, body string) error {
	_, err := windowsScript(root, "message", map[string]string{"title": title, "body": body})
	return err
}
func promptPages(root string, c Config) (string, error) {
	return windowsScript(root, "pages", c.Language)
}
func launchWorkbench(args ...string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(filepath.Join(filepath.Dir(exe), "MalafatyUI.exe"), args...)
	if err = cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func desktopPDFTool(_ string, _ Config, paths []string, target string) error {
	return launchWorkbench(append([]string{"--tool=" + target, "--"}, paths...)...)
}

func desktopToolbox(_ string, _ Config) error { return launchWorkbench("--toolbox") }

func uninstallApp(_ string, _ Config) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(filepath.Join(filepath.Dir(exe), "MalafatyUninstall.exe"))
	if err = cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func desktopAdvanced(root string, c Config, paths []string, advanced bool) error {
	entry := "--formats"
	if advanced {
		entry = "--advanced"
	}
	err := launchWorkbench(append([]string{entry, "--"}, paths...)...)
	if err == nil {
		return nil
	}
	var options []MenuEntry
	if len(paths) > 0 {
		set, err := loadEngineCache(root, c, false)
		if err != nil {
			return err
		}
		options = buildSelectedMenu(paths, c, set)
	}
	_, err = windowsScript(root, "advanced", map[string]any{"files": paths, "options": options, "settings": c})
	return err
}
func desktopNotify(root string, _ Config, j Job) error {
	_, err := windowsScript(root, "notify", j)
	return err
}
func desktopTray(root string, _ Config) error {
	if err := launchWorkbench(); err == nil {
		return nil
	}
	_, err := windowsScript(root, "tray", nil)
	return err
}

func desktopUtility(root string, _ Config, mode string) error {
	_, err := windowsScript(root, mode, nil)
	return err
}
