package main

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	runtimeRelease = "3.13.18-20261201"
	runtimeURL     = "https://github.com/astral-sh/python-build-standalone/releases/download/20261201/cpython-3.13.18%2B20261201-x86_64-pc-windows-msvc-install_only_stripped.tar.gz"
	runtimeSHA256  = "cf57a88854708ab4db73fbc025cad94bc690edf199302e64c6dcad5723417382"
)

func pythonInstallBase(ctx context.Context, root string, c Config) (string, error) {
	const validate = "import ensurepip, ssl, struct, sys, venv; assert sys.version_info >= (3, 10) and struct.calcsize('P') == 8"
	baseDir := filepath.Join(root, "python-runtime-"+runtimeRelease)
	available := []string{c.Engines["python"], filepath.Join(baseDir, "python.exe")}
	for _, dir := range []string{filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "Python"), os.Getenv("ProgramFiles")} {
		if !filepath.IsAbs(dir) {
			continue
		}
		for _, version := range []string{"Python314", "Python313", "Python312", "Python311", "Python310"} {
			available = append(available, filepath.Join(dir, version, "python.exe"))
		}
	}
	available = append(available, locate(engines[1], Config{}, ""))
	for _, python := range available {
		if !filepath.IsAbs(python) {
			continue
		}
		if _, err := command(ctx, root, python, "-I", "-c", validate); err == nil {
			return python, nil
		}
	}

	fmt.Println("Downloading a private Python runtime for Malafaty…")
	stage, err := os.MkdirTemp(root, ".python-install-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(stage)
	archive, err := os.Create(filepath.Join(stage, "python.tar.gz"))
	if err != nil {
		return "", err
	}
	err = downloadPython(ctx, archive)
	err = errors.Join(err, archive.Close())
	if err != nil {
		return "", fmt.Errorf("Malafaty could not download Python. Check your connection and try again. %w", err)
	}
	fmt.Println("Preparing the Python runtime…")
	if err = extractPython(filepath.Join(stage, "python.tar.gz"), stage); err != nil {
		return "", err
	}
	folder := filepath.Join(stage, "python")
	if _, err = command(ctx, stage, filepath.Join(folder, "python.exe"), "-I", "-c", validate); err != nil {
		return "", fmt.Errorf("the downloaded Python runtime could not start: %w", err)
	}
	if err = os.Rename(folder, baseDir); err != nil {
		return "", fmt.Errorf("could not activate Malafaty’s Python runtime: %w", err)
	}
	return filepath.Join(baseDir, "python.exe"), nil
}

func downloadPython(ctx context.Context, output io.Writer) error {
	client := http.Client{Timeout: 3 * time.Minute, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 5 || req.URL.Scheme != "https" {
			return errors.New("unexpected runtime download redirect")
		}
		switch req.URL.Hostname() {
		case "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com":
			return nil
		default:
			return errors.New("unexpected runtime download host")
		}
	}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, runtimeURL, nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Python download returned HTTP %d", resp.StatusCode)
	}
	hash := sha256.New()
	const limit = 64 << 20
	size, err := io.Copy(io.MultiWriter(output, hash), io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return err
	}
	if size > limit || fmt.Sprintf("%x", hash.Sum(nil)) != runtimeSHA256 {
		return errors.New("Python download failed its SHA-256 integrity check")
	}
	return nil
}

func extractPython(archive, directory string) error {
	compressed, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer compressed.Close()
	body, err := gzip.NewReader(compressed)
	if err != nil {
		return err
	}
	defer body.Close()
	reader := tar.NewReader(body)
	var extracted int64
	for index := 0; ; index++ {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		name := strings.TrimSuffix(header.Name, "/")
		native := filepath.FromSlash(name)
		if index > 25000 || (name != "python" && !strings.HasPrefix(name, "python/")) || !filepath.IsLocal(native) || strings.ContainsAny(name, "\x00:\\") {
			return errors.New("unexpected path in the Python runtime archive")
		}
		path := filepath.Join(directory, native)
		switch header.Typeflag {
		case tar.TypeDir:
			if err = os.MkdirAll(path, 0700); err != nil {
				return err
			}
		case tar.TypeReg:
			extracted += header.Size
			if extracted > 256<<20 {
				return errors.New("Python runtime exceeded its unpacked size limit")
			}
			if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
				return err
			}
			out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(out, reader)
			if err = errors.Join(copyErr, out.Close()); err != nil {
				return err
			}
		default:
			return errors.New("unexpected entry in the Python runtime archive")
		}
	}
}
