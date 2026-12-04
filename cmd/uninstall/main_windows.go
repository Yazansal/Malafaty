package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"unsafe"
)

func main() {
	filesOnly := len(os.Args) == 2 && os.Args[1] == "--files-only"
	if len(os.Args) > 1 && !filesOnly {
		os.Exit(2)
	}
	if err := launch(filesOnly); err != nil {
		if !filesOnly {
			title, _ := syscall.UTF16PtrFromString("Uninstall Malafaty")
			message, _ := syscall.UTF16PtrFromString(fmt.Sprintf("Could not start the uninstaller.\n\n%s", err))
			syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(message)), uintptr(unsafe.Pointer(title)), 0x10)
		}
		os.Exit(1)
	}
}

func launch(filesOnly bool) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	installDir := filepath.Dir(exe)
	data, err := os.ReadFile(filepath.Join(installDir, "install.ps1"))
	if err != nil {
		return err
	}
	dir, err := os.MkdirTemp("", "malafaty-uninstall-")
	if err != nil {
		return err
	}
	script := filepath.Join(dir, "install.ps1")
	started := false
	defer func() {
		if !started {
			_ = os.Remove(script)
			_ = os.Remove(dir)
		}
	}()
	if err = os.WriteFile(script, data, 0600); err != nil {
		return err
	}
	ps := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	args := []string{"-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script,
		"-Uninstall", "-Destination", installDir, "-WaitForUninstaller", strconv.Itoa(os.Getpid())}
	if filesOnly {
		args = append(args, "-FilesOnly")
	}
	cmd := exec.Command(ps, args...)
	cmd.Dir = filepath.Dir(dir)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000}
	if err = cmd.Start(); err != nil {
		return err
	}
	started = true
	return cmd.Process.Release()
}
