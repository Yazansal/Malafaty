package main

import (
	"context"
	"errors"
)

func probeMicrosoftOffice(_ map[string]EngineStatus) {}

func convertMicrosoftOffice(_ context.Context, _ Operation) error {
	return errors.New("native Microsoft Office export is only available on Windows")
}
