package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	updateRepository  = "https://github.com/Yazansal/Malafaty"
	updateEndpoint    = "https://api.github.com/repos/Yazansal/Malafaty/releases/latest"
	maxInstallerBytes = 128 << 20
)

type releaseAsset struct {
	Name   string `json:"name"`
	URL    string `json:"browser_download_url"`
	Digest string `json:"digest"`
	Size   int64  `json:"size"`
	State  string `json:"state"`
}

type availableUpdate struct {
	Version string `json:"version"`
	asset   releaseAsset
}

func releaseVersion(raw string) ([]int, bool) {
	parts := strings.Split(raw, ".")
	if len(parts) != 3 {
		return nil, false
	}
	var result []int
	for _, part := range parts {
		number, err := strconv.ParseUint(part, 10, 31)
		if err != nil || strconv.FormatUint(number, 10) != part {
			return nil, false
		}
		result = append(result, int(number))
	}
	return result, true
}

func updateFilename(version, platform, arch string) string {
	if arch != "amd64" {
		return ""
	}
	switch platform {
	case "windows":
		return "Malafaty-Setup-" + version + ".exe"
	case "linux":
		return "malafaty-" + version + "-1.x86_64.rpm"
	}
	return ""
}

func githubClient() *http.Client {
	return &http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 || req.URL.Scheme != "https" || req.URL.User != nil {
			return errors.New("unexpected update redirect")
		}
		switch req.URL.Host {
		case "github.com", "api.github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com":
			return nil
		default:
			return errors.New("update redirected outside GitHub")
		}
	}}
}

func latestUpdate(ctx context.Context, client *http.Client, endpoint, current, platform, arch string) (availableUpdate, error) {
	installed, valid := releaseVersion(current)
	if !valid || updateFilename(current, platform, arch) == "" {
		return availableUpdate{}, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return availableUpdate{}, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "Malafaty")
	resp, err := client.Do(req)
	if err != nil {
		return availableUpdate{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return availableUpdate{}, fmt.Errorf("GitHub update check returned HTTP %d", resp.StatusCode)
	}
	var release struct {
		Tag        string         `json:"tag_name"`
		Draft      bool           `json:"draft"`
		Prerelease bool           `json:"prerelease"`
		Assets     []releaseAsset `json:"assets"`
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&release); err != nil {
		return availableUpdate{}, err
	}
	next := strings.TrimPrefix(release.Tag, "v")
	remote, valid := releaseVersion(next)
	if !valid || release.Draft || release.Prerelease || slices.Compare(remote, installed) <= 0 {
		return availableUpdate{}, nil
	}
	name := updateFilename(next, platform, arch)
	expectedURL := updateRepository + "/releases/download/" + release.Tag + "/" + name
	for _, asset := range release.Assets {
		if asset.Name != name || asset.URL != expectedURL || asset.State != "uploaded" || asset.Size <= 0 || asset.Size > maxInstallerBytes {
			continue
		}
		if checksum, ok := strings.CutPrefix(asset.Digest, "sha256:"); ok {
			if digest, e := hex.DecodeString(checksum); e == nil && len(digest) == sha256.Size {
				return availableUpdate{Version: next, asset: asset}, nil
			}
		}
	}
	return availableUpdate{}, nil
}

func downloadUpdate(ctx context.Context, client *http.Client, asset releaseAsset, destination string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, asset.URL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Malafaty")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("update download returned HTTP %d", resp.StatusCode)
	}
	file, err := os.OpenFile(destination, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	digest := sha256.New()
	written, err := io.Copy(io.MultiWriter(file, digest), io.LimitReader(resp.Body, asset.Size+1))
	err = errors.Join(err, file.Close())
	if err == nil && (written != asset.Size || !strings.EqualFold(asset.Digest, "sha256:"+hex.EncodeToString(digest.Sum(nil)))) {
		err = errors.New("the downloaded installer did not match GitHub’s SHA-256 checksum")
	}
	if err != nil {
		_ = os.Remove(destination)
	}
	return err
}

func updatesCLI(root string, args []string) error {
	check := len(args) == 1 && args[0] == "check"
	apply := len(args) == 2 && args[0] == "apply"
	if !check && !apply {
		return errors.New("usage: updates check | updates apply VERSION")
	}
	if check {
		cleanInstalledUpdate(root)
	}
	client := githubClient()
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	update, err := latestUpdate(ctx, client, updateEndpoint, version, runtime.GOOS, runtime.GOARCH)
	cancel()
	if err != nil {
		return err
	}
	if check {
		return printJSON(update)
	}
	if update.Version != args[1] || update.Version == "" {
		return errors.New("that update is no longer available. Restart Malafaty to check again")
	}
	dir, err := newUpdateFolder(root)
	if err != nil {
		return err
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.Remove(filepath.Join(dir, update.asset.Name))
			_ = os.Remove(dir)
		}
	}()
	path := filepath.Join(dir, update.asset.Name)
	ctx, cancel = context.WithTimeout(context.Background(), 2*time.Minute)
	err = downloadUpdate(ctx, client, update.asset, path)
	cancel()
	if err != nil {
		return err
	}
	keep, err = installUpdate(root, path)
	return err
}
