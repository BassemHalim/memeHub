package i18n

import (
	"embed"
	"encoding/json"
	"sync"
)

//go:embed ar.json en.json
var files embed.FS

// Messages holds translation strings keyed by namespace then key.
type Messages map[string]map[string]string

var (
	once    sync.Once
	loaded  Messages
	loadErr error
)

// Load returns the embedded Arabic (active locale) messages.
func Load() (Messages, error) {
	once.Do(func() {
		data, err := files.ReadFile("ar.json")
		if err != nil {
			loadErr = err
			return
		}
		loaded = make(Messages)
		loadErr = json.Unmarshal(data, &loaded)
	})
	return loaded, loadErr
}

// T returns the translation for namespace/key, or an empty string if missing.
func (m Messages) T(ns, key string) string {
	if m == nil {
		return ""
	}
	if values, ok := m[ns]; ok {
		return values[key]
	}
	return ""
}
