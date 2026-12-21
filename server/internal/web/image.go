package web

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/url"
	"strings"
)

// ImageConfig configures imgproxy URL generation. Key/Salt accept imgproxy's
// comma-separated rotation lists; the first pair is used for signing.
type ImageConfig struct {
	PathPrefix     string
	Key            string
	Salt           string
	AllowedSources []string
}

// ImageBuilder generates signed imgproxy URLs and PictureViews.
type ImageBuilder struct {
	prefix  string
	key     []byte
	salt    []byte
	allowed []string
	enabled bool
}

func NewImageBuilder(cfg ImageConfig) *ImageBuilder {
	b := &ImageBuilder{}
	prefix := strings.TrimSpace(cfg.PathPrefix)
	if prefix == "" {
		prefix = "/_img"
	}
	if !strings.HasPrefix(prefix, "/") {
		prefix = "/" + prefix
	}
	b.prefix = strings.TrimRight(prefix, "/")

	keyHex := firstCSV(cfg.Key)
	saltHex := firstCSV(cfg.Salt)
	key, keyErr := hex.DecodeString(keyHex)
	salt, saltErr := hex.DecodeString(saltHex)
	if keyErr == nil && saltErr == nil && len(key) > 0 && len(salt) > 0 {
		b.key = key
		b.salt = salt
		b.enabled = true
	}

	for _, source := range cfg.AllowedSources {
		source = strings.TrimSpace(source)
		if source == "" {
			continue
		}
		if !strings.HasSuffix(source, "/") {
			source += "/"
		}
		b.allowed = append(b.allowed, source)
	}
	return b
}

func firstCSV(value string) string {
	parts := strings.Split(value, ",")
	return strings.TrimSpace(parts[0])
}

func (b *ImageBuilder) Enabled() bool {
	return b != nil && b.enabled
}

// AllowedSource reports whether sourceURL is http(s) and matches a configured prefix.
func (b *ImageBuilder) AllowedSource(sourceURL string) bool {
	if b == nil || len(b.allowed) == 0 {
		return false
	}
	u, err := url.Parse(sourceURL)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	for _, prefix := range b.allowed {
		if strings.HasPrefix(sourceURL, prefix) {
			return true
		}
	}
	return false
}

// SignPath signs an imgproxy path (the part after the signature, starting with /).
func (b *ImageBuilder) SignPath(path string) string {
	mac := hmac.New(sha256.New, b.key)
	mac.Write(b.salt)
	mac.Write([]byte(path))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// SignedURL returns a deterministic signed imgproxy URL for sourceURL at width/format.
func (b *ImageBuilder) SignedURL(sourceURL string, width int, format string) string {
	if !b.Enabled() {
		return ""
	}
	format = strings.ToLower(format)
	if width <= 0 || format == "" {
		return ""
	}
	encoded := base64.RawURLEncoding.EncodeToString([]byte(sourceURL))
	path := "/w:" + itoa(width) + "/f:" + format + "/" + encoded + "." + format
	return b.prefix + "/" + b.SignPath(path) + path
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	if n < 0 {
		return "-" + itoa(-n)
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

var presetWidths = map[string][]int{
	"card":   {350, 700, 1050},
	"detail": {400, 800, 1200, 1600},
	"thumb":  {120, 240},
}

var presetSizes = map[string]string{
	"card":   "(max-width: 768px) 100vw, 350px",
	"detail": "(max-width: 800px) 100vw, 800px",
	"thumb":  "120px",
}

func IsGIFURL(sourceURL string) bool {
	lower := strings.ToLower(sourceURL)
	if strings.HasSuffix(lower, ".gif") {
		return true
	}
	if u, err := url.Parse(sourceURL); err == nil {
		return strings.HasSuffix(strings.ToLower(u.Path), ".gif")
	}
	return false
}

func fallbackFormat(sourceURL string) string {
	u, err := url.Parse(sourceURL)
	path := sourceURL
	if err == nil && u.Path != "" {
		path = u.Path
	}
	ext := strings.ToLower(ExtractExtension(path))
	if ext == "png" {
		return "png"
	}
	return "jpg"
}

// BuildPicture builds the responsive picture model for a meme image.
func (b *ImageBuilder) BuildPicture(sourceURL string, width, height int, preset string, isGIF bool, priority bool, alt string) PictureView {
	if width <= 0 || height <= 0 {
		width, height = 800, 800
	}
	loading := "lazy"
	fetchPriority := "auto"
	if priority {
		loading = "eager"
		fetchPriority = "high"
	}
	p := PictureView{
		Width:         width,
		Height:        height,
		Alt:           alt,
		Loading:       loading,
		FetchPriority: fetchPriority,
		Sizes:         presetSizes[preset],
	}
	if p.Sizes == "" {
		p.Sizes = presetSizes["card"]
	}

	// GIFs, disallowed/missing sources, or a disabled signer render directly.
	if isGIF || sourceURL == "" || !b.AllowedSource(sourceURL) || !b.Enabled() {
		p.IsDirect = true
		p.Src = sourceURL
		return p
	}

	widths := presetWidths[preset]
	if len(widths) == 0 {
		widths = presetWidths["card"]
	}
	if width > 0 {
		capped := make([]int, 0, len(widths))
		for _, w := range widths {
			if w > width {
				w = width
			}
			if len(capped) == 0 || capped[len(capped)-1] != w {
				capped = append(capped, w)
			}
		}
		widths = capped
	}
	fallback := fallbackFormat(sourceURL)

	var avif, webp, fb []string
	for _, w := range widths {
		avif = append(avif, b.SignedURL(sourceURL, w, "avif")+" "+itoa(w)+"w")
		webp = append(webp, b.SignedURL(sourceURL, w, "webp")+" "+itoa(w)+"w")
		fb = append(fb, b.SignedURL(sourceURL, w, fallback)+" "+itoa(w)+"w")
	}
	p.SrcsetAVIF = strings.Join(avif, ", ")
	p.SrcsetWebP = strings.Join(webp, ", ")
	p.SrcsetFallback = strings.Join(fb, ", ")
	p.Src = b.SignedURL(sourceURL, widths[len(widths)-1], fallback)
	return p
}
