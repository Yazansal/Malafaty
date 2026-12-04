package main

import (
	"errors"
	"os"
	"os/exec"
	"syscall"
)

func configureChild(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

func readStateFile(path string) ([]byte, error) { return os.ReadFile(path) }

func replaceStateFile(src, dst string) error { return os.Rename(src, dst) }

func tryLock(path string) (func(), bool, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, false, err
	}
	if err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, false, nil
		}
		return nil, false, err
	}
	return func() { f.Close() }, true, nil
}

func publishOutput(src, dst string) error {
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return os.Link(src, dst)
	}
	if err = os.Mkdir(dst, 0700); err != nil {
		return err
	}
	// Go's os.Rename declines to replace an existing directory before asking
	// the kernel. The empty directory here is our exclusive reservation.
	if err = syscall.Rename(src, dst); err != nil {
		_ = os.Remove(dst)
	}
	return err
}

func openLocal(path string) error {
	cmd := exec.Command("xdg-open", path)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}
