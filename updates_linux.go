package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

func newUpdateFolder(_ string) (string, error) { return os.MkdirTemp("", "malafaty-update-") }

func cleanInstalledUpdate(_ string) {}

func installUpdate(root, path string) (bool, error) {
	if err := packageMaintenance(root, []string{"install", path}); err != nil {
		return false, err
	}
	if _, err := os.Stat(filepath.Join(root, "integrated")); err == nil {
		if _, err = command(context.Background(), "", "/usr/bin/offline-converter", "integrate"); err != nil {
			return false, fmt.Errorf("the update was installed, but the file manager menus could not be refreshed: %w", err)
		}
	}
	return false, nil
}

func uninstallApp(root string, config Config) error {
	if err := packageMaintenance(root, []string{"--cacheonly", "--setopt=clean_requirements_on_remove=False", "remove", "malafaty"}); err != nil {
		return err
	}
	return integrateMenus(root, config, Menu{}, true)
}

func packageMaintenance(root string, args []string) error {
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	release, locked, err := tryLock(filepath.Join(root, "worker.lock"))
	if err != nil {
		return err
	}
	if !locked {
		return errors.New("Malafaty is busy. Wait for your conversions to finish and try again")
	}
	defer release()
	tool := "/usr/bin/dnf"
	args = append([]string{"-y"}, args...)
	if os.Geteuid() != 0 {
		args = append([]string{tool}, args...)
		tool = "/usr/bin/pkexec"
		if _, err := os.Stat(tool); err != nil {
			return errors.New("the Fedora authorization tool (pkexec) is unavailable")
		}
	}
	if _, err := command(context.Background(), "", tool, args...); err != nil {
		return fmt.Errorf("Fedora package maintenance did not finish: %w", err)
	}
	return nil
}
