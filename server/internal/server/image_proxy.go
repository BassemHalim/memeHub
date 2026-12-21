package server

import (
	"io"
	"net/http"
	"strings"
	"time"
)

var hopByHopHeaders = map[string]bool{
	"Connection":          true,
	"Keep-Alive":          true,
	"Proxy-Authenticate":  true,
	"Proxy-Authorization": true,
	"Te":                  true,
	"Trailer":             true,
	"Transfer-Encoding":   true,
	"Upgrade":             true,
}

// ImageProxy streams /_img/* requests to the internal imgproxy sidecar.
// Signatures are verified by imgproxy itself; this handler must not be gzipped.
func (s *Server) ImageProxy(w http.ResponseWriter, r *http.Request) {
	target := s.imgproxyURL() + r.URL.Path
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	upstreamReq, err := http.NewRequestWithContext(r.Context(), http.MethodGet, target, nil)
	if err != nil {
		s.log.Error("failed to create imgproxy request", "target", target, "error", err)
		http.Error(w, "image proxy error", http.StatusBadGateway)
		return
	}
	for _, name := range []string{"Accept", "User-Agent", "If-None-Match", "If-Modified-Since", "Range"} {
		if value := r.Header.Get(name); value != "" {
			upstreamReq.Header.Set(name, value)
		}
	}
	// Ensure the upstream does not negotiate gzip.
	upstreamReq.Header.Set("Accept-Encoding", "identity")

	client := s.imageClient
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	resp, err := client.Do(upstreamReq)
	if err != nil {
		s.log.Error("imgproxy request failed", "target", target, "error", err)
		http.Error(w, "image proxy error", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	for name, values := range resp.Header {
		if hopByHopHeaders[http.CanonicalHeaderKey(name)] {
			continue
		}
		for _, value := range values {
			w.Header().Add(name, value)
		}
	}
	// Remove connection-specific headers named in Connection header.
	for _, conn := range resp.Header.Values("Connection") {
		for _, name := range strings.Split(conn, ",") {
			w.Header().Del(strings.TrimSpace(name))
		}
	}
	w.WriteHeader(resp.StatusCode)
	if _, err := io.Copy(w, resp.Body); err != nil {
		s.log.Error("failed to stream imgproxy response", "target", target, "error", err)
	}
}
