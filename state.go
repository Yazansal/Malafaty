package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
)

type Config struct {
	Language      string            `json:"language"`
	Favorites     []string          `json:"favorites"`
	Engines       map[string]string `json:"engine_paths,omitempty"`
	Notifications bool              `json:"notifications"`
}

func stateRoot() (string, error) {
	if path := os.Getenv("OFFLINE_CONVERTER_HOME"); filepath.IsAbs(path) {
		return path, nil
	}
	if runtime.GOOS == "linux" {
		if path := os.Getenv("XDG_STATE_HOME"); filepath.IsAbs(path) {
			return filepath.Join(path, "offline-converter"), nil
		}
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(home, ".local", "state", "offline-converter"), nil
	}
	local := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(local) {
		return "", errors.New("LOCALAPPDATA is not set")
	}
	return filepath.Join(local, "OfflineConverter", "data"), nil
}

func loadConfig(root string) (Config, error) {
	c := Config{Language: "en", Favorites: []string{"docx", "pdf", "xlsx", "pptx", "png", "jpg", "webp", "txt"}, Engines: map[string]string{}, Notifications: true}
	err := readJSON(filepath.Join(root, "settings.json"), &c)
	if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if c.Engines == nil {
		c.Engines = map[string]string{}
	}
	return c, err
}

func saveConfig(root string, c Config) error {
	return writeJSON(filepath.Join(root, "settings.json"), c)
}

func readJSON(path string, v any) error {
	data, err := readStateFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

func writeJSON(path string, v any) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	out, err := os.CreateTemp(dir, ".writing-")
	if err != nil {
		return err
	}
	defer os.Remove(out.Name())
	encoder := json.NewEncoder(out)
	encoder.SetIndent("", "  ")
	err = encoder.Encode(v)
	if err == nil {
		err = out.Sync()
	}
	err = errors.Join(err, out.Close())
	if err != nil {
		return err
	}
	return replaceStateFile(out.Name(), path)
}

type Job struct {
	ID           string    `json:"id"`
	Inputs       []string  `json:"inputs"`
	Target       string    `json:"target"`
	Settings     Settings  `json:"settings"`
	Created      time.Time `json:"created"`
	Finished     time.Time `json:"finished,omitempty"`
	Status       string    `json:"status"`
	Errors       []string  `json:"errors,omitempty"`
	FailedInputs []string  `json:"failed_inputs,omitempty"`
	Outputs      []string  `json:"outputs,omitempty"`
	Warnings     []string  `json:"warnings,omitempty"`
	Quiet        bool      `json:"quiet,omitempty"`
}

var idPattern = regexp.MustCompile(`^[0-9a-f]{24}$`)

func jobPath(root, id string) string { return filepath.Join(root, "jobs", id+".json") }

func readJob(root, id string) (Job, error) {
	var j Job
	if !idPattern.MatchString(id) {
		return j, errors.New("invalid job ID")
	}
	err := readJSON(jobPath(root, id), &j)
	return j, err
}

func listJobs(root string) ([]Job, error) {
	files, err := os.ReadDir(filepath.Join(root, "jobs"))
	if errors.Is(err, os.ErrNotExist) {
		return []Job{}, nil
	}
	if err != nil {
		return nil, err
	}
	var jobs []Job
	for _, f := range files {
		name := strings.TrimSuffix(f.Name(), ".json")
		if f.IsDir() || !strings.HasSuffix(f.Name(), ".json") || !idPattern.MatchString(name) {
			continue
		}
		j, err := readJob(root, name)
		if err != nil {
			return nil, fmt.Errorf("read job %s: %w", name, err)
		}
		jobs = append(jobs, j)
	}
	slices.SortFunc(jobs, func(a, b Job) int { return a.Created.Compare(b.Created) })
	return jobs, nil
}

func makeJob(dst string, inputs []string, s Settings, quiet bool) (Job, error) {
	t, ok := targets[dst]
	if !ok {
		return Job{}, fmt.Errorf("unknown target %q", dst)
	}
	if len(inputs) < max(1, t.Minimum) || len(inputs) > 64 {
		return Job{}, fmt.Errorf("select %d–64 local files", max(1, t.Minimum))
	}
	s, err := s.normalized()
	if err != nil {
		return Job{}, err
	}
	s.Pages = strings.TrimSpace(s.Pages)
	if (t.Parameter || isPDFTool(dst) && s.Pages != "") && (len(s.Pages) > 512 || !pageSelector.MatchString(s.Pages)) {
		return Job{}, errors.New("enter a one-based page range such as 1,3-5")
	}
	switch dst {
	case "rotate":
		if s.Rotation != 90 && s.Rotation != 180 && s.Rotation != 270 {
			return Job{}, errors.New("select a rotation of 90, 180, or 270 degrees")
		}
	case "crop":
		if s.Margin < 1 || s.Margin > 500 {
			return Job{}, errors.New("enter a crop margin of 1–500 points")
		}
	case "page-numbers":
		if s.Start < 1 || s.Start > 99999 {
			return Job{}, errors.New("enter a starting page number of 1–99999")
		}
	case "watermark":
		s.Watermark = strings.TrimSpace(s.Watermark)
		if s.Watermark == "" || len([]rune(s.Watermark)) > 80 || strings.ContainsAny(s.Watermark, "\r\n\t") {
			return Job{}, errors.New("enter one line of watermark text with 1–80 characters")
		}
	}
	absolute := make([]string, 0, len(inputs))
	for _, input := range inputs {
		path, err := filepath.Abs(input)
		if err != nil {
			return Job{}, err
		}
		if !localInput(path) {
			return Job{}, fmt.Errorf("remote or device input is unsupported: %s", input)
		}
		info, err := os.Stat(path)
		if err != nil {
			return Job{}, err
		}
		if !info.Mode().IsRegular() {
			return Job{}, fmt.Errorf("input must be a regular file: %s", input)
		}
		if info.Size() > 4<<30 {
			return Job{}, fmt.Errorf("input exceeds 4 GiB: %s", input)
		}
		absolute = append(absolute, path)
	}
	var random [12]byte
	if _, err = rand.Read(random[:]); err != nil {
		return Job{}, err
	}
	return Job{ID: hex.EncodeToString(random[:]), Inputs: absolute, Target: dst, Settings: s, Created: time.Now().UTC(), Status: "queued", Quiet: quiet}, nil
}

func localInput(path string) bool {
	return filepath.IsAbs(path) && (runtime.GOOS != "windows" || !strings.HasPrefix(path, `\\`))
}

func process(ctx context.Context, j *Job, set EngineSet, checkpoint func() error) error {
	t := targets[j.Target]
	groups := make([][]string, 0, len(j.Inputs))
	if t.Minimum > 1 {
		groups = append(groups, j.Inputs)
	} else {
		for _, p := range j.Inputs {
			groups = append(groups, []string{p})
		}
	}
	routes := registry()
	for _, inputs := range groups {
		output, warnings, err := convertGroup(ctx, *j, inputs, set, routes)
		for _, w := range warnings {
			if w != "" && !slices.Contains(j.Warnings, w) {
				j.Warnings = append(j.Warnings, w)
			}
		}
		if err != nil {
			j.Errors = append(j.Errors, filepath.Base(inputs[0])+": "+err.Error())
			j.FailedInputs = append(j.FailedInputs, inputs...)
		} else {
			j.Outputs = append(j.Outputs, output)
		}
		if err = checkpoint(); err != nil {
			return err
		}
	}
	j.Finished = time.Now().UTC()
	j.Status = "completed"
	if len(j.Errors) > 0 {
		j.Status = "failed"
		if len(j.Outputs) > 0 {
			j.Status = "partial"
		}
	}
	return checkpoint()
}

func convertGroup(ctx context.Context, j Job, original []string, set EngineSet, routes []Route) (string, []string, error) {
	var warnings []string
	var inputs []string
	var plan Plan
	dst, t := j.Target, targets[j.Target]
	for _, source := range original {
		src, err := detect(source)
		if err != nil {
			return "", warnings, err
		}
		p, ok := choose(src, dst, set, routes)
		if !ok {
			return "", warnings, fmt.Errorf("no available route from %s to %s; inspect engines", src, dst)
		}
		if len(inputs) == 0 {
			plan = p
		}
		inputs = append(inputs, source)
	}
	folder := filepath.Dir(original[0])
	staging, err := os.MkdirTemp(folder, ".offline-converter-")
	if err != nil {
		return "", warnings, err
	}
	defer os.RemoveAll(staging)
	var result string
	for i, r := range plan.Steps {
		warnings = append(warnings, r.Loss)
		if err = checkOCR(r, j.Settings, set); err != nil {
			return "", warnings, err
		}
		stepDir := filepath.Join(staging, fmt.Sprintf("step-%d", i+1))
		if err = os.Mkdir(stepDir, 0700); err != nil {
			return "", warnings, err
		}
		name := "output"
		if !r.MultiOutput {
			name += "." + targets[r.Dest].Ext
		}
		result = filepath.Join(stepDir, name)
		if err = runRoute(ctx, Operation{Inputs: inputs, Output: result, Route: r, Settings: j.Settings, Engines: set}); err != nil {
			return "", warnings, err
		}
		if err = validateResult(result, r); err != nil {
			return "", warnings, err
		}
		inputs = []string{result}
	}
	base := strings.TrimSuffix(filepath.Base(original[0]), filepath.Ext(original[0]))
	if base == "" {
		base = filepath.Base(original[0])
	}
	if t.Tool || plan.Steps[len(plan.Steps)-1].MultiOutput {
		base += "-" + dst
	}
	suffix := ""
	if !plan.Steps[len(plan.Steps)-1].MultiOutput {
		suffix = "." + t.Ext
	}
	for i := 0; i < 1000; i++ {
		name := base
		if i > 0 {
			name += fmt.Sprintf(" (%d)", i+1)
		}
		final := filepath.Join(folder, name+suffix)
		err = publishOutput(result, final)
		if err == nil {
			return final, warnings, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return "", warnings, err
		}
	}
	return "", warnings, errors.New("too many conflicting output names")
}

func validateResult(path string, r Route) error {
	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("engine did not produce an output: %w", err)
	}
	if r.MultiOutput {
		if !info.IsDir() {
			return errors.New("expected an output directory")
		}
		items, err := os.ReadDir(path)
		if err != nil {
			return err
		}
		if len(items) == 0 && r.Dest != "unzip" {
			return errors.New("output directory is empty")
		}
		return nil
	}
	if !info.Mode().IsRegular() {
		return errors.New("engine did not produce a regular file")
	}
	ext := targets[r.Dest].Ext
	if info.Size() == 0 && ext != "csv" && ext != "tsv" {
		return errors.New("engine produced an empty output")
	}
	switch ext {
	case "pdf", "docx", "odt", "xlsx", "pptx", "epub", "png", "jpg", "gif", "webp", "zip":
		actual, err := detect(path)
		if err != nil {
			return err
		}
		if actual != ext {
			return fmt.Errorf("expected %s output, found %s", ext, actual)
		}
	}
	return nil
}

func worker(ctx context.Context, root string, idle time.Duration) error {
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	var release func()
	var locked bool
	for attempt := 0; attempt < 8; attempt++ {
		var err error
		release, locked, err = tryLock(filepath.Join(root, "worker.lock"))
		if err != nil {
			return err
		}
		if locked {
			break
		}
		time.Sleep(125 * time.Millisecond)
	}
	if !locked {
		return nil
	}
	defer release()
	config, err := loadConfig(root)
	if err != nil {
		return err
	}
	set, err := loadEngineCache(root, config, false)
	if err != nil {
		return err
	}
	first := true
	deadline := time.Now().Add(idle)
	for ctx.Err() == nil {
		jobs, err := listJobs(root)
		if err != nil {
			return err
		}
		for _, j := range jobs {
			path := jobPath(root, j.ID)
			if first && j.Status == "running" {
				j.Status = "interrupted"
				j.Finished = time.Now().UTC()
				j.Errors = append(j.Errors, "The background worker stopped before the job finished. Check for output files before retrying.")
				if err = writeJSON(path, j); err != nil {
					return err
				}
			}
			if j.Status != "queued" {
				continue
			}
			j.Status = "running"
			if err = writeJSON(path, j); err != nil {
				return err
			}
			if err = process(ctx, &j, set, func() error { return writeJSON(path, j) }); err != nil {
				return err
			}
			if config.Notifications && !j.Quiet {
				_ = startSelf("notify", j.ID)
			}
			deadline = time.Now().Add(idle)
		}
		first = false
		if time.Now().After(deadline) {
			return nil
		}
		time.Sleep(150 * time.Millisecond)
	}
	return ctx.Err()
}

type engineCache struct {
	Config  map[string]string `json:"config_paths"`
	Created time.Time         `json:"created"`
	EngineSet
}

func loadEngineCache(root string, c Config, refresh bool) (EngineSet, error) {
	path := filepath.Join(root, "engines.json")
	var cache engineCache
	if !refresh && readJSON(path, &cache) == nil && time.Since(cache.Created) < 12*time.Hour {
		if sameEngineOverrides(cache.Config, c.Engines) {
			valid := true
			for id, e := range cache.Found {
				if id != "builtin" {
					if _, err := os.Stat(e.Path); err != nil {
						valid = false
						break
					}
				}
			}
			if valid {
				return cache.EngineSet, nil
			}
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	set := probe(ctx, c, root)
	return set, writeJSON(path, engineCache{Config: c.Engines, Created: time.Now().UTC(), EngineSet: set})
}

func sameEngineOverrides(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for key, path := range a {
		if b[key] != path {
			return false
		}
	}
	return true
}
