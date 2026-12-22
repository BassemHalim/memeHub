package server

import (
	"net/http"

	"github.com/BassemHalim/memesHub/internal/middleware"
)

// RegisterWebRoutes registers all server-rendered HTML routes, fragments,
// static assets, public files, and the imgproxy reverse proxy on mux.
func (s *Server) RegisterWebRoutes(mux *http.ServeMux) {
	mux.Handle("GET /{$}", middleware.GzipMiddleware(http.HandlerFunc(s.HomePage)))
	mux.Handle("GET /newest", middleware.GzipMiddleware(http.HandlerFunc(s.NewestPage)))
	mux.Handle("GET /search", middleware.GzipMiddleware(http.HandlerFunc(s.SearchPage)))
	mux.Handle("GET /meme/{id}", middleware.GzipMiddleware(http.HandlerFunc(s.MemeRedirect)))
	mux.Handle("GET /meme/{id}/{slug}", middleware.GzipMiddleware(http.HandlerFunc(s.MemePage)))
	mux.Handle("GET /generator", middleware.GzipMiddleware(http.HandlerFunc(s.GeneratorPage)))
	mux.Handle("GET /admin", middleware.GzipMiddleware(http.HandlerFunc(s.AdminPage)))
	mux.Handle("GET /partials/memes", middleware.GzipMiddleware(http.HandlerFunc(s.TimelineFragment)))
	mux.Handle("GET /partials/admin/memes", middleware.GzipMiddleware(middleware.Auth(http.HandlerFunc(s.AdminTimelineFragment))))
	mux.Handle("GET /partials/admin/meme/{id}", middleware.GzipMiddleware(middleware.Auth(http.HandlerFunc(s.AdminMemeFragment))))
	mux.Handle("GET /_img/{path...}", http.HandlerFunc(s.ImageProxy))
	mux.Handle("GET /static/{path...}", http.HandlerFunc(s.StaticAsset))
	mux.Handle("GET /robots.txt", http.HandlerFunc(s.RobotsTxt))
	mux.Handle("GET /favicon.ico", s.PublicAsset("favicon.ico"))
	mux.Handle("GET /logo.png", s.PublicAsset("logo.png"))
	mux.Handle("GET /hero.png", s.PublicAsset("hero.png"))
	mux.Handle("GET /hero.avif", s.PublicAsset("hero.avif"))
	mux.Handle("GET /hero.webp", s.PublicAsset("hero.webp"))
	mux.Handle("GET /hero-960.avif", s.PublicAsset("hero-960.avif"))
	mux.Handle("GET /hero-960.webp", s.PublicAsset("hero-960.webp"))
	mux.Handle("GET /og.png", s.PublicAsset("og.png"))
	// Register the fallback without a method. A "GET /" pattern conflicts
	// with the existing method-agnostic "/imgs/" and "/api/" patterns on the
	// main router (Go 1.22+ ServeMux rejects the overlap at startup).
	mux.Handle("/", middleware.GzipMiddleware(http.HandlerFunc(s.NotFoundPage)))
}
