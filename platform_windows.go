package main

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"
)

func configureChild(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
}

func readStateFile(path string) ([]byte, error) {
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	// Let the worker atomically replace a job while History is reading it.
	const share = syscall.FILE_SHARE_READ | syscall.FILE_SHARE_WRITE | syscall.FILE_SHARE_DELETE
	handle, err := syscall.CreateFile(name, syscall.GENERIC_READ, share, nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	file := os.NewFile(uintptr(handle), path)
	defer file.Close()
	return io.ReadAll(file)
}

func replaceStateFile(src, dst string) error {
	const sharingViolation = syscall.Errno(32)
	var err error
	for attempt := 0; attempt < 12; attempt++ {
		err = os.Rename(src, dst)
		if !errors.Is(err, sharingViolation) && !errors.Is(err, syscall.ERROR_ACCESS_DENIED) {
			return err
		}
		// Windows can defer replacement while another handle is closing.
		time.Sleep(15 * time.Millisecond)
	}
	return err
}

func tryLock(path string) (func(), bool, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, false, err
	}
	proc := syscall.NewLazyDLL("kernel32.dll").NewProc("LockFileEx")
	var overlap syscall.Overlapped
	ok, _, callErr := proc.Call(f.Fd(), 3, 0, 1, 0, uintptr(unsafe.Pointer(&overlap)))
	if ok == 0 {
		f.Close()
		if errors.Is(callErr, syscall.Errno(33)) {
			return nil, false, nil
		}
		return nil, false, callErr
	}
	return func() { f.Close() }, true, nil
}

func publishOutput(src, dst string) error {
	from, err := syscall.UTF16PtrFromString(src)
	if err != nil {
		return err
	}
	to, err := syscall.UTF16PtrFromString(dst)
	if err != nil {
		return err
	}
	if err = syscall.MoveFile(from, to); err != nil {
		if _, exists := os.Lstat(dst); exists == nil {
			return os.ErrExist
		}
	}
	return err
}

func openLocal(path string) error {
	target, err := syscall.UTF16PtrFromString(filepath.Clean(path))
	if err != nil {
		return err
	}
	operation, _ := syscall.UTF16PtrFromString("open")
	proc := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	code, _, _ := proc.Call(0, uintptr(unsafe.Pointer(operation)), uintptr(unsafe.Pointer(target)), 0, 0, 1)
	if code <= 32 {
		return &os.PathError{Op: "open", Path: path, Err: syscall.Errno(code)}
	}
	return nil
}
