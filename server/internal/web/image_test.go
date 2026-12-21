package web

import (
	"strings"
	"testing"
)

func TestSignPathVector(t *testing.T) {
	builder := NewImageBuilder(ImageConfig{
		Key:  "736563726574",
		Salt: "68656C6C6F",
	})
	path := "/rs:fill:300:400:0/g:sm/aHR0cDovL2V4YW1w/bGUuY29tL2ltYWdl/cy9jdXJpb3NpdHku/anBn.png"
	if got := builder.SignPath(path); got != "oKfUtW34Dvo2BGQehJFR4Nr0_rIjOtdtzJ3QFsUcXH8" {
		t.Fatalf("signature = %q", got)
	}
}

func TestImageBuilderSignedURLAndAllowlist(t *testing.T) {
	builder := NewImageBuilder(ImageConfig{
		PathPrefix:     "/_img",
		Key:            "736563726574,6162",
		Salt:           "68656C6C6F,6364",
		AllowedSources: []string{"https://imgs.qasrelmemez.com/imgs"},
	})
	src := "https://imgs.qasrelmemez.com/imgs/a.png?x=1"
	if !builder.AllowedSource(src) {
		t.Fatal("expected source to be allowed")
	}
	if builder.AllowedSource("https://evil.example/imgs/a.png") {
		t.Fatal("unexpected allowed source")
	}
	url1 := builder.SignedURL(src, 350, "avif")
	url2 := builder.SignedURL(src, 350, "avif")
	if url1 == "" || url1 != url2 {
		t.Fatalf("signed URL not deterministic: %q", url1)
	}
	if !strings.HasPrefix(url1, "/_img/") || !strings.HasSuffix(url1, ".avif") {
		t.Fatalf("unexpected signed URL format: %q", url1)
	}
}

func TestBuildPicturePresetsAndFallback(t *testing.T) {
	builder := NewImageBuilder(ImageConfig{
		PathPrefix:     "/_img",
		Key:            "736563726574",
		Salt:           "68656C6C6F",
		AllowedSources: []string{"https://imgs.qasrelmemez.com/imgs/"},
	})
	p := builder.BuildPicture("https://imgs.qasrelmemez.com/imgs/a.png", 800, 600, "card", false, true, "alt")
	if p.IsDirect {
		t.Fatal("expected picture proxy")
	}
	if p.Loading != "eager" || p.FetchPriority != "high" {
		t.Errorf("priority flags = %s/%s", p.Loading, p.FetchPriority)
	}
	for _, want := range []string{"350w", "700w", "800w", ".png"} {
		if !strings.Contains(p.SrcsetFallback, want) {
			t.Errorf("fallback srcset missing %q: %s", want, p.SrcsetFallback)
		}
	}
	if !strings.Contains(p.SrcsetAVIF, ".avif") || !strings.Contains(p.SrcsetWebP, ".webp") {
		t.Errorf("missing modern formats: %s | %s", p.SrcsetAVIF, p.SrcsetWebP)
	}
	if strings.Contains(p.SrcsetFallback, "1050w") {
		t.Errorf("widths should be capped at source width: %s", p.SrcsetFallback)
	}

	gif := builder.BuildPicture("https://imgs.qasrelmemez.com/imgs/a.gif", 100, 100, "card", true, false, "alt")
	if !gif.IsDirect || gif.Src != "https://imgs.qasrelmemez.com/imgs/a.gif" || gif.SrcsetAVIF != "" {
		t.Errorf("GIF should be direct: %+v", gif)
	}

	disallowed := builder.BuildPicture("https://other.example/a.jpg", 100, 100, "card", false, false, "alt")
	if !disallowed.IsDirect || disallowed.Src != "https://other.example/a.jpg" {
		t.Errorf("disallowed source should be direct: %+v", disallowed)
	}
}
