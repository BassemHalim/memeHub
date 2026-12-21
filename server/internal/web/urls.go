package web

import (
	"net/url"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// MemeURL is a port of client/src/functions/memeUrl.ts. mediaBaseURL comes
// from config so the media origin is configured in one place.
func MemeURL(mediaURL, mediaBaseURL string) string {
	if strings.HasPrefix(mediaURL, "http") {
		return mediaURL
	}
	return strings.TrimRight(mediaBaseURL, "/") + mediaURL
}

// Slugify is a port of the slugify function in client/src/utils/memeUrl.ts.
func Slugify(text string) string {
	if text == "" {
		return ""
	}
	normalized := norm.NFKD.String(text)
	var b strings.Builder
	for _, r := range normalized {
		if r >= 0x0300 && r <= 0x036f {
			continue
		}
		if unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsSpace(r) || r == '-' {
			b.WriteRune(r)
		}
	}
	s := strings.TrimSpace(b.String())
	// Collapse whitespace runs to a single hyphen.
	var sb strings.Builder
	inSpace := false
	for _, r := range s {
		if unicode.IsSpace(r) {
			if !inSpace {
				sb.WriteRune('-')
				inSpace = true
			}
			continue
		}
		inSpace = false
		sb.WriteRune(r)
	}
	s = sb.String()
	// Collapse hyphen runs.
	var hb strings.Builder
	prevHyphen := false
	for _, r := range s {
		if r == '-' {
			if !prevHyphen {
				hb.WriteRune('-')
				prevHyphen = true
			}
			continue
		}
		prevHyphen = false
		hb.WriteRune(r)
	}
	s = strings.Trim(hb.String(), "-")
	return s
}

// EncodeURIComponent matches JavaScript encodeURIComponent for the unreserved set.
func EncodeURIComponent(s string) string {
	const hex = "0123456789ABCDEF"
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
			strings.ContainsRune("-_.!~*'()", rune(c)) {
			b.WriteByte(c)
			continue
		}
		b.WriteByte('%')
		b.WriteByte(hex[c>>4])
		b.WriteByte(hex[c&0x0f])
	}
	return b.String()
}

// MemePagePath mirrors memePagePath from the existing client.
func MemePagePath(id, name string, tags []string) string {
	if id == "" {
		return "/"
	}
	slug := Slugify(name)
	if slug == "" {
		tag := "meme"
		if len(tags) > 0 && tags[0] != "" {
			tag = tags[0]
		}
		slug = Slugify(tag)
		if slug == "" {
			slug = "meme"
		}
	}
	return "/meme/" + id + "/" + EncodeURIComponent(slug)
}

// SearchQueryURL builds /search?query=... using form encoding (as URLSearchParams does).
func SearchQueryURL(query string) string {
	return "/search?" + url.Values{"query": []string{query}}.Encode()
}

// ExtractExtension returns the last dotted path segment of a media URL, matching
// `media_url.split(".").pop()`. Query/fragment are ignored for the path lookup.
func ExtractExtension(mediaURL string) string {
	path := mediaURL
	if u, err := url.Parse(mediaURL); err == nil && u.Path != "" {
		path = u.Path
	}
	parts := strings.Split(path, ".")
	if len(parts) < 2 {
		return ""
	}
	return parts[len(parts)-1]
}

// LowerUniqueTags returns lowercased, deduplicated tags preserving first-seen order.
func LowerUniqueTags(tags []string) []string {
	seen := make(map[string]struct{}, len(tags))
	out := make([]string, 0, len(tags))
	for _, tag := range tags {
		lower := strings.ToLower(tag)
		if _, ok := seen[lower]; ok {
			continue
		}
		seen[lower] = struct{}{}
		out = append(out, lower)
	}
	return out
}
