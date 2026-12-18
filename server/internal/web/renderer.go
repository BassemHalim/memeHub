package web

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"html"
	"html/template"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/BassemHalim/memesHub/internal/web/i18n"
)

//go:embed templates static i18n assets
var embedded embed.FS

type Renderer struct {
	log       *slog.Logger
	messages  i18n.Messages
	pages     map[string]*template.Template
	fragments map[string]*template.Template
	versions  map[string]string
	staticFS  fs.FS
}

var richStrongRe = regexp.MustCompile(`<strong>(.*?)</strong>`)

func NewRenderer(log *slog.Logger) (*Renderer, error) {
	if log == nil {
		log = slog.Default()
	}
	messages, err := i18n.Load()
	if err != nil {
		return nil, fmt.Errorf("load i18n messages: %w", err)
	}
	versions := make(map[string]string)
	staticFS, err := fs.Sub(embedded, "static")
	if err != nil {
		return nil, err
	}
	if err := fs.WalkDir(staticFS, ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(staticFS, path)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(b)
		versions[path] = hex.EncodeToString(sum[:])[:8]
		return nil
	}); err != nil {
		return nil, err
	}

	r := &Renderer{
		log:       log,
		messages:  messages,
		pages:     make(map[string]*template.Template),
		fragments: make(map[string]*template.Template),
		versions:  versions,
		staticFS:  staticFS,
	}

	funcs := r.funcMap()
	partials, err := fs.Glob(embedded, "templates/partials/*.html")
	if err != nil {
		return nil, err
	}
	pageFiles, err := fs.Glob(embedded, "templates/pages/*.html")
	if err != nil {
		return nil, err
	}
	for _, pageFile := range pageFiles {
		name := strings.TrimSuffix(pathBase(pageFile), ".html")
		files := append([]string{"templates/layouts/base.html"}, partials...)
		files = append(files, pageFile)
		tmpl, err := template.New("base").Funcs(funcs).ParseFS(embedded, files...)
		if err != nil {
			return nil, fmt.Errorf("parse page %s: %w", name, err)
		}
		r.pages[name] = tmpl
	}

	fragmentFiles, err := fs.Glob(embedded, "templates/fragments/*.html")
	if err != nil {
		return nil, err
	}
	if len(fragmentFiles) > 0 {
		allFragments := append([]string{}, partials...)
		allFragments = append(allFragments, fragmentFiles...)
		fragTmpl, err := template.New("fragments").Funcs(funcs).ParseFS(embedded, allFragments...)
		if err != nil {
			return nil, fmt.Errorf("parse fragments: %w", err)
		}
		for _, name := range []string{"timeline_fragment", "admin_meme_fragment"} {
			if tmpl := fragTmpl.Lookup(name); tmpl != nil {
				r.fragments[name] = tmpl
			}
		}
	}
	return r, nil
}

func pathBase(p string) string {
	idx := strings.LastIndex(p, "/")
	if idx < 0 {
		return p
	}
	return p[idx+1:]
}

func (r *Renderer) funcMap() template.FuncMap {
	return template.FuncMap{
		"t":        r.t,
		"asset":    r.Asset,
		"richStep": r.richStep,
		"memeURL":  MemeURL,
		"memePagePath": func(m MemeView) string {
			if m.PageURL != "" {
				return m.PageURL
			}
			return MemePagePath(m.ID, m.Name, m.Tags)
		},
		"searchQueryURL":     SearchQueryURL,
		"encodeURIComponent": EncodeURIComponent,
		"safeImageURL":       SafeImageURL,
		"hasPrefix":          strings.HasPrefix,
		"lower":              strings.ToLower,
		"containsArabic":     containsArabic,
		"replaceSpaces":      func(s string) string { return strings.ReplaceAll(s, " ", "_") },
	}
}

func (r *Renderer) t(ns, key string) string {
	value := r.messages.T(ns, key)
	if value == "" {
		r.log.Warn("missing translation", "namespace", ns, "key", key)
	}
	return value
}

func (r *Renderer) richStep(ns, key string) template.HTML {
	value := r.t(ns, key)
	// Value comes only from trusted embedded localization files. Escape
	// everything, then restore the known <strong> markup.
	matches := richStrongRe.FindAllStringSubmatchIndex(value, -1)
	if len(matches) == 0 {
		return template.HTML(html.EscapeString(value))
	}
	var b strings.Builder
	last := 0
	for _, m := range matches {
		b.WriteString(html.EscapeString(value[last:m[0]]))
		b.WriteString("<strong>")
		b.WriteString(html.EscapeString(value[m[2]:m[3]]))
		b.WriteString("</strong>")
		last = m[1]
	}
	b.WriteString(html.EscapeString(value[last:]))
	return template.HTML(b.String())
}

// Asset returns a cache-busted /static/... URL.
func (r *Renderer) Asset(name string) string {
	name = strings.TrimPrefix(name, "/")
	name = strings.TrimPrefix(name, "static/")
	v := r.versions[name]
	if v == "" {
		return "/static/" + name
	}
	return "/static/" + name + "?v=" + v
}

func (r *Renderer) StaticFS() fs.FS {
	return r.staticFS
}

func (r *Renderer) RobotsTxt() ([]byte, error) {
	return embedded.ReadFile("assets/robots.txt")
}

func (r *Renderer) Messages() i18n.Messages {
	return r.messages
}

// ExecutePage renders a full page into a buffer before writing.
func (r *Renderer) ExecutePage(w http.ResponseWriter, status int, name string, data any) {
	tmpl, ok := r.pages[name]
	if !ok {
		r.log.Error("unknown page template", "page", name)
		r.writeFallback(w, http.StatusInternalServerError, data)
		return
	}
	var buf bytes.Buffer
	if err := tmpl.ExecuteTemplate(&buf, "base", data); err != nil {
		r.log.Error("template execution failed", "page", name, "error", err)
		r.writeFallback(w, http.StatusInternalServerError, data)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_, _ = w.Write(buf.Bytes())
}

// ExecuteFragment renders a fragment into a buffer before writing.
func (r *Renderer) ExecuteFragment(w http.ResponseWriter, status int, name string, data any) {
	tmpl, ok := r.fragments[name]
	if !ok {
		r.log.Error("unknown fragment template", "fragment", name)
		http.Error(w, "template error", http.StatusInternalServerError)
		return
	}
	var buf bytes.Buffer
	if err := tmpl.ExecuteTemplate(&buf, name, data); err != nil {
		r.log.Error("fragment execution failed", "fragment", name, "error", err)
		http.Error(w, "template error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_, _ = w.Write(buf.Bytes())
}

func (r *Renderer) writeFallback(w http.ResponseWriter, status int, data any) {
	// Render the normal error page when available; otherwise emit a minimal safe page.
	if tmpl, ok := r.pages["error"]; ok {
		if base, ok := data.(ErrorPageData); ok {
			var buf bytes.Buffer
			if err := tmpl.ExecuteTemplate(&buf, "base", base); err == nil {
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				w.Header().Set("X-Content-Type-Options", "nosniff")
				w.WriteHeader(status)
				_, _ = w.Write(buf.Bytes())
				return
			}
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_, _ = w.Write([]byte("<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>Error</title></head><body><h1>Something went wrong</h1></body></html>"))
}

// SafeImageURL allows only http(s) absolute URLs or root-relative paths.
func SafeImageURL(raw string) string {
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "/") && !strings.HasPrefix(raw, "//") {
		return raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	if u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	return raw
}

func containsArabic(s string) bool {
	for _, r := range s {
		if r >= 0x0600 && r <= 0x06FF {
			return true
		}
	}
	return false
}
