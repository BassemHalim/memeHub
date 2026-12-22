package server

import (
	"bytes"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"time"
)

var staticContentTypes = map[string]string{
	".css":   "text/css; charset=utf-8",
	".js":    "text/javascript; charset=utf-8",
	".woff2": "font/woff2",
	".ico":   "image/x-icon",
	".png":   "image/png",
	".jpg":   "image/jpeg",
	".jpeg":  "image/jpeg",
	".webp":  "image/webp",
	".avif":  "image/avif",
	".svg":   "image/svg+xml",
}

func (s *Server) serveStaticFile(w http.ResponseWriter, r *http.Request, name string, cacheControl string) {
	name = path.Clean(stringsTrimPrefixSlash(name))
	if name == "." || name == "" || !fs.ValidPath(name) || path.IsAbs(name) {
		http.NotFound(w, r)
		return
	}
	data, err := fs.ReadFile(s.renderer.StaticFS(), name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ext := path.Ext(name)
	contentType := staticContentTypes[ext]
	if contentType == "" {
		contentType = mime.TypeByExtension(ext)
	}
	if contentType == "" {
		contentType = http.DetectContentType(data)
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if cacheControl != "" {
		w.Header().Set("Cache-Control", cacheControl)
	}
	http.ServeContent(w, r, path.Base(name), time.Time{}, bytes.NewReader(data))
}

func stringsTrimPrefixSlash(value string) string {
	for len(value) > 0 && value[0] == '/' {
		value = value[1:]
	}
	return value
}

func (s *Server) StaticAsset(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("path")
	if name == "" || name == "/" {
		http.NotFound(w, r)
		return
	}
	s.serveStaticFile(w, r, name, "public, max-age=31536000, immutable")
}

func (s *Server) PublicAsset(name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		s.serveStaticFile(w, r, "public/"+name, "public, max-age=604800")
	}
}

func (s *Server) RobotsTxt(w http.ResponseWriter, r *http.Request) {
	data, err := s.renderer.RobotsTxt()
	if err != nil {
		http.Error(w, "robots.txt unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.WriteHeader(http.StatusOK)
	w.Write(data)
}
