package main

import (
	"context"
	"errors"
	"path/filepath"
)

func pythonInstallBase(_ context.Context, _ string, c Config) (string, error) {
	path := locate(engines[1], c, "")
	if !filepath.IsAbs(path) {
		return "", errors.New("Python 3.10 or newer with venv support is required on Linux")
	}
	return path, nil
}
