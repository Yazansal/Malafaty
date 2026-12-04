package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type updateTestTransport string

func (body updateTestTransport) RoundTrip(_ *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(string(body)))}, nil
}

func TestLatestUpdate(t *testing.T) {
	for _, scenario := range []struct {
		name, current, tag, platform, url string
		draft                             bool
		want                              string
	}{
		{name: "newer version uses numeric ordering", current: "0.9.9", tag: "v0.10.0", platform: "windows", want: "0.10.0"},
		{name: "selects Fedora RPM", current: "0.6.0", tag: "v0.6.1", platform: "linux", want: "0.6.1"},
		{name: "already installed", current: "0.6.0", tag: "v0.6.0", platform: "windows"},
		{name: "never offers downgrades", current: "0.6.0", tag: "v0.5.9", platform: "windows"},
		{name: "ignore prerelease tag", current: "0.6.0", tag: "v0.6.1-rc.1", platform: "windows"},
		{name: "ignore draft", current: "0.6.0", tag: "v0.6.1", draft: true, platform: "windows"},
		{name: "ignore asset outside repository", current: "0.6.0", tag: "v0.6.1", platform: "windows", url: "https://example.test/installer.exe"},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			name := updateFilename(scenario.tag[1:], scenario.platform, "amd64")
			link := scenario.url
			if link == "" {
				link = updateRepository + "/releases/download/" + scenario.tag + "/" + name
			}
			asset := releaseAsset{Name: name, URL: link, State: "uploaded", Digest: fmt.Sprintf("sha256:%x", sha256.Sum256([]byte("fixture"))), Size: 7}
			body, err := json.Marshal(map[string]any{"tag_name": scenario.tag, "draft": scenario.draft, "assets": []releaseAsset{asset}})
			must(t, err)
			client := &http.Client{Transport: updateTestTransport(body)}
			got, err := latestUpdate(context.Background(), client, updateEndpoint, scenario.current, scenario.platform, "amd64")
			if err != nil || got.Version != scenario.want || (scenario.want != "" && got.asset != asset) {
				t.Fatalf("latestUpdate = %+v, %v, expected version %q", got, err, scenario.want)
			}
		})
	}
}

func TestDownloadUpdateVerifiesBytes(t *testing.T) {
	const data = "original setup file"
	client := &http.Client{Transport: updateTestTransport(data)}
	dir := t.TempDir()
	verified := filepath.Join(dir, "verified.exe")
	url := updateRepository + "/releases/download/v0.6.1/Malafaty-Setup-0.6.1.exe"
	asset := releaseAsset{URL: url, Size: int64(len(data)), Digest: fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(data)))}
	must(t, downloadUpdate(context.Background(), client, asset, verified))
	if got, err := os.ReadFile(verified); err != nil || string(got) != data {
		t.Fatalf("download = %q, %v", got, err)
	}
	for _, change := range []releaseAsset{
		{URL: url, Size: asset.Size - 1, Digest: asset.Digest},
		{URL: url, Size: asset.Size, Digest: fmt.Sprintf("sha256:%x", sha256.Sum256([]byte("different")))},
	} {
		rejected := filepath.Join(dir, "rejected.exe")
		if err := downloadUpdate(context.Background(), client, change, rejected); err == nil {
			t.Fatal("accepted an altered download")
		}
		if _, err := os.Stat(rejected); !os.IsNotExist(err) {
			t.Fatalf("rejected download remains on disk: %v", err)
		}
	}
}
