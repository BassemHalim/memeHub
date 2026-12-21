package web

import "testing"

func TestSlugAndMemePagePath(t *testing.T) {
	tests := []struct {
		id   string
		name string
		tags []string
		want string
	}{
		{"12345", "Funny Meme Name", nil, "/meme/12345/Funny-Meme-Name"},
		{"12345", "", []string{"funny"}, "/meme/12345/funny"},
		{"12345", "🤡", []string{"funny"}, "/meme/12345/funny"},
		{"12345", "", nil, "/meme/12345/meme"},
		{"12345", "Meme & Fun!", nil, "/meme/12345/Meme-Fun"},
		{"12345", "مضحك ميم", nil, "/meme/12345/" + EncodeURIComponent("مضحك-ميم")},
	}
	for _, tt := range tests {
		if got := MemePagePath(tt.id, tt.name, tt.tags); got != tt.want {
			t.Errorf("MemePagePath(%q,%q,%v) = %q, want %q", tt.id, tt.name, tt.tags, got, tt.want)
		}
	}
	if got := MemePagePath("", "x", nil); got != "/" {
		t.Errorf("empty id path = %q", got)
	}
}

func TestMemeURL(t *testing.T) {
	if got := MemeURL("https://example.com/a.jpg", "https://imgs.example.com"); got != "https://example.com/a.jpg" {
		t.Errorf("absolute URL changed: %q", got)
	}
	if got := MemeURL("/imgs/a.jpg", "https://imgs.example.com/"); got != "https://imgs.example.com/imgs/a.jpg" {
		t.Errorf("relative URL = %q", got)
	}
}
