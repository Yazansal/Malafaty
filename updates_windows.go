package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func newUpdateFolder(root string) (string, error) {
	dir := filepath.Join(root, "updates")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	return os.MkdirTemp(dir, "setup-")
}

func installUpdate(_ string, path string) (bool, error) {
	// Keep the verified setup available while the installer is running.
	err := openLocal(path)
	return err == nil, err
}

func cleanInstalledUpdate(root string) {
	installed, ok := releaseVersion(version)
	if !ok {
		return
	}
	dir := filepath.Join(root, "updates")
	folders, _ := os.ReadDir(dir)
	for _, entry := range folders {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "setup-") {
			continue
		}
		folder := filepath.Join(dir, entry.Name())
		files, _ := os.ReadDir(folder)
		removed := false
		for _, file := range files {
			name, ok := strings.CutPrefix(file.Name(), "Malafaty-Setup-")
			if !ok || !strings.HasSuffix(name, ".exe") || !file.Type().IsRegular() {
				continue
			}
			cached, ok := releaseVersion(strings.TrimSuffix(name, ".exe"))
			if ok && slices.Compare(cached, installed) <= 0 {
				removed = os.Remove(filepath.Join(folder, file.Name())) == nil || removed
			}
		}
		if removed {
			_ = os.Remove(folder)
		}
	}
}
