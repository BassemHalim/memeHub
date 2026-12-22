package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"html/template"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/patrickmn/go-cache"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/BassemHalim/memesHub/internal/config"
	pb "github.com/BassemHalim/memesHub/internal/proto/memeService"
	"github.com/BassemHalim/memesHub/internal/web"
)

var errMemeNotFound = errors.New("meme not found")

var bannerURLRe = regexp.MustCompile(`https?://[^\s]+`)
var hexColorRe = regexp.MustCompile(`^#[0-9a-fA-F]{3,8}$`)

func (s *Server) publicBaseURL() string {
	base := config.DefaultPublicBaseURL
	if s.config != nil && strings.TrimSpace(s.config.PublicBaseURL) != "" {
		base = strings.TrimSpace(s.config.PublicBaseURL)
	}
	return strings.TrimRight(base, "/")
}

func (s *Server) mediaBaseURL() string {
	base := config.DefaultMediaBaseURL
	if s.config != nil && strings.TrimSpace(s.config.MediaBaseURL) != "" {
		base = strings.TrimSpace(s.config.MediaBaseURL)
	}
	return strings.TrimRight(base, "/")
}

func (s *Server) memeURL(mediaURL string) string {
	return web.MemeURL(mediaURL, s.mediaBaseURL())
}

func (s *Server) gaID() string {
	if s.config != nil {
		return strings.TrimSpace(s.config.GoogleAnalyticsTag)
	}
	return ""
}

func (s *Server) feedbackURL() string {
	if s.config == nil {
		return ""
	}
	raw := strings.TrimSpace(s.config.FeedbackFormURL)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	return raw
}

func (s *Server) isDev() bool {
	if s.config == nil {
		return false
	}
	env := strings.ToLower(strings.TrimSpace(s.config.AppEnv))
	return env == "development" || env == "dev"
}

func (s *Server) imgproxyURL() string {
	if s.config != nil && strings.TrimSpace(s.config.ImgproxyURL) != "" {
		return strings.TrimRight(strings.TrimSpace(s.config.ImgproxyURL), "/")
	}
	return "http://imgproxy:8080"
}

func (s *Server) buildBanner() *web.BannerView {
	cfg := readBanner()
	if strings.TrimSpace(cfg.Text) == "" {
		return nil
	}
	bg := cfg.BgColor
	if !hexColorRe.MatchString(bg) {
		bg = "#1d4ed8"
	}
	fg := cfg.FgColor
	if !hexColorRe.MatchString(fg) {
		fg = "#ffffff"
	}
	segments := splitBannerText(cfg.Text)
	return &web.BannerView{
		Text:     cfg.Text,
		BgColor:  bg,
		FgColor:  fg,
		Segments: segments,
	}
}

func splitBannerText(text string) []web.BannerSegment {
	indexes := bannerURLRe.FindAllStringIndex(text, -1)
	if len(indexes) == 0 {
		return []web.BannerSegment{{Text: text}}
	}
	segments := make([]web.BannerSegment, 0, len(indexes)*2+1)
	last := 0
	for _, idx := range indexes {
		if idx[0] > last {
			segments = append(segments, web.BannerSegment{Text: text[last:idx[0]]})
		}
		raw := text[idx[0]:idx[1]]
		if u, err := url.Parse(raw); err == nil && u.Host != "" && (u.Scheme == "http" || u.Scheme == "https") {
			segments = append(segments, web.BannerSegment{Text: raw, Link: raw})
		} else {
			segments = append(segments, web.BannerSegment{Text: raw})
		}
		last = idx[1]
	}
	if last < len(text) {
		segments = append(segments, web.BannerSegment{Text: text[last:]})
	}
	return segments
}

func (s *Server) rootMeta() web.Meta {
	title := s.renderer.Messages().T("Metadata", "title")
	desc := s.renderer.Messages().T("Metadata", "description")
	base := s.publicBaseURL()
	return web.Meta{
		Title:         title,
		Description:   desc,
		OGType:        "website",
		OGURL:         base,
		OGTitle:       title,
		OGDescription: desc,
		OGImage:       base + "/og.png",
		OGImageWidth:  1200,
		OGImageHeight: 630,
		OGImageAlt:    "Qasr El Memez",
		Canonical:     base,
	}
}

func (s *Server) searchMeta(query string) web.Meta {
	meta := s.rootMeta()
	meta.Title = s.renderer.Messages().T("Metadata", "title")
	if query != "" {
		meta.Title = meta.Title + " - " + query
	}
	base := s.publicBaseURL()
	meta.OGURL = base + "/search"
	meta.Canonical = base + "/search"
	if query != "" {
		meta.Canonical += "?query=" + web.EncodeURIComponent(query)
	}
	return meta
}

func (s *Server) generatorMeta() web.Meta {
	title := s.renderer.Messages().T("generatorMetadata", "title")
	desc := s.renderer.Messages().T("generatorMetadata", "description")
	base := s.publicBaseURL()
	return web.Meta{
		Title:         title,
		Description:   desc,
		OGType:        "website",
		OGURL:         base + "/generator",
		OGTitle:       title,
		OGDescription: desc,
		OGImage:       base + "/og.png",
		OGImageWidth:  1200,
		OGImageHeight: 630,
		OGImageAlt:    "Qasr El Memez",
		Canonical:     base + "/generator",
	}
}

func memeIsGIF(m *pb.MemeResponse, imageURL string) bool {
	if m == nil {
		return false
	}
	return strings.HasSuffix(strings.ToLower(m.MediaUrl), ".gif") ||
		web.IsGIFURL(imageURL) ||
		strings.HasSuffix(strings.ToLower(m.MediaType), "gif")
}

func (s *Server) memeOGImage(m *pb.MemeResponse) (imageURL string, width, height int) {
	imageURL = s.memeURL(m.MediaUrl)
	if len(m.Dimensions) >= 2 && m.Dimensions[0] > 0 && m.Dimensions[1] > 0 {
		width, height = int(m.Dimensions[0]), int(m.Dimensions[1])
	}
	if !memeIsGIF(m, imageURL) {
		return imageURL, width, height
	}
	if s.imageBuilder == nil || !s.imageBuilder.Enabled() || !s.imageBuilder.AllowedSource(imageURL) {
		return imageURL, width, height
	}
	// Crawlers don't render animated GIFs reliably as link previews. Have
	// imgproxy render the GIF's first frame as a static JPEG instead.
	const targetWidth = 1200
	signed := s.imageBuilder.SignedURL(imageURL, targetWidth, "jpg")
	if signed == "" {
		return imageURL, width, height
	}
	if width > targetWidth {
		height = int(math.Round(float64(height) * float64(targetWidth) / float64(width)))
		width = targetWidth
	}
	return s.publicBaseURL() + signed, width, height
}

func (s *Server) memeMeta(m *pb.MemeResponse, pagePath string) web.Meta {
	rootTitle := s.renderer.Messages().T("Metadata", "title")
	rootDesc := s.renderer.Messages().T("Metadata", "description")
	base := s.publicBaseURL()
	canonical := base + pagePath
	tags := web.LowerUniqueTags(append(append([]string{}, m.Tags...), m.Name))
	description := rootDesc + " | " + strings.Join(tags, " - ")
	title := rootTitle + " | " + m.Name
	ogImage, ogWidth, ogHeight := s.memeOGImage(m)
	return web.Meta{
		Title:         title,
		Description:   description,
		OGType:        "article",
		OGURL:         canonical,
		OGTitle:       title,
		OGDescription: description,
		OGImage:       ogImage,
		OGImageWidth:  ogWidth,
		OGImageHeight: ogHeight,
		Canonical:     canonical,
	}
}

func (s *Server) memeFallbackMeta(id string) web.Meta {
	rootDesc := s.renderer.Messages().T("Metadata", "description")
	base := s.publicBaseURL()
	canonical := ""
	ogURL := ""
	if id != "" {
		canonical = base + "/meme/" + id
		ogURL = canonical
	}
	return web.Meta{
		Title:         "Qasr El Memez | قصر الميمز",
		Description:   rootDesc,
		OGType:        "article",
		OGURL:         ogURL,
		OGTitle:       "Qasr El Memez | قصر الميمز",
		OGDescription: rootDesc,
		Canonical:     canonical,
	}
}

func (s *Server) baseData(r *http.Request, path string, meta web.Meta) web.BaseData {
	base := web.BaseData{
		Locale:      "ar",
		Dir:         "rtl",
		Path:        path,
		Meta:        meta,
		Banner:      s.buildBanner(),
		GAID:        s.gaID(),
		FeedbackURL: s.feedbackURL(),
		IsDev:       s.isDev(),
	}
	config := map[string]any{
		"locale":        "ar",
		"path":          path,
		"isDev":         base.IsDev,
		"publicBaseURL": s.publicBaseURL(),
		"mediaBaseURL":  s.mediaBaseURL(),
		"messages":      s.renderer.Messages(),
	}
	if data, err := json.Marshal(config); err == nil {
		base.ClientJSON = template.JS(data)
	}
	return base
}

func sortOrderFromParam(sort string) (pb.SortOrder, bool) {
	switch strings.ToLower(sort) {
	case "newest":
		return pb.SortOrder_NEWEST, true
	case "oldest":
		return pb.SortOrder_OLDEST, true
	case "most_tagged":
		return pb.SortOrder_MOST_TAGGED, true
	case "most_downloaded":
		return pb.SortOrder_MOST_DOWNLOADED, true
	case "most_shared":
		return pb.SortOrder_MOST_SHARED, true
	default:
		return pb.SortOrder_NEWEST, false
	}
}

func sortName(order pb.SortOrder) string {
	switch order {
	case pb.SortOrder_NEWEST:
		return "newest"
	case pb.SortOrder_OLDEST:
		return "oldest"
	case pb.SortOrder_MOST_TAGGED:
		return "most_tagged"
	case pb.SortOrder_MOST_DOWNLOADED:
		return "most_downloaded"
	case pb.SortOrder_MOST_SHARED:
		return "most_shared"
	default:
		return "newest"
	}
}

func timelineCacheKey(page, pageSize int, order pb.SortOrder) string {
	return "timeline_" + itoa(page) + "_" + itoa(pageSize) + "_" + itoa(int(order))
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

// fetchTimelinePage calls the service directly and treats OutOfRange as an empty page.
// When useCache is true successful responses are shared with the JSON timeline cache.
func (s *Server) fetchTimelinePage(ctx context.Context, page, pageSize int, order pb.SortOrder, useCache bool) (*pb.MemesResponse, error) {
	key := timelineCacheKey(page, pageSize, order)
	if useCache && s.cache != nil {
		if cached, found := s.cache.Get(key); found {
			if resp, ok := cached.(*pb.MemesResponse); ok {
				return resp, nil
			}
		}
	}
	resp, err := s.memeService.GetTimelineMemes(ctx, &pb.GetTimelineRequest{
		Page:      int32(page),
		PageSize:  int32(pageSize),
		SortOrder: order,
	})
	if err != nil {
		if status.Code(err) == codes.OutOfRange {
			return &pb.MemesResponse{Page: int32(page), TotalPages: 0, Memes: nil}, nil
		}
		return nil, err
	}
	if resp == nil {
		resp = &pb.MemesResponse{Page: int32(page)}
	}
	if useCache && s.cache != nil {
		s.cache.Set(key, resp, cache.DefaultExpiration)
	}
	return resp, nil
}

func (s *Server) fetchMeme(ctx context.Context, id string) (*pb.MemeResponse, error) {
	if err := uuid.Validate(id); err != nil {
		return nil, errMemeNotFound
	}
	key := "meme_" + id
	if s.cache != nil {
		if cached, found := s.cache.Get(key); found {
			if resp, ok := cached.(*pb.MemeResponse); ok {
				return resp, nil
			}
		}
	}
	resp, err := s.memeService.GetMeme(ctx, &pb.GetMemeRequest{Id: id})
	if err != nil {
		if status.Code(err) == codes.NotFound || errors.Is(err, sql.ErrNoRows) || strings.Contains(strings.ToLower(err.Error()), "not found") {
			return nil, errMemeNotFound
		}
		return nil, err
	}
	if s.cache != nil {
		s.cache.Set(key, resp, cache.DefaultExpiration)
	}
	return resp, nil
}

func (s *Server) fetchSearch(ctx context.Context, query string, page, pageSize int) (*pb.MemesResponse, error) {
	return s.memeService.SearchMemes(ctx, &pb.SearchMemesRequest{
		Query:    query,
		Page:     int32(page),
		PageSize: int32(pageSize),
	})
}

func (s *Server) memeViewFromPB(m *pb.MemeResponse, preset string, priority bool) web.MemeView {
	if m == nil {
		m = &pb.MemeResponse{}
	}
	imageURL := s.memeURL(m.MediaUrl)
	width, height := 800, 800
	if len(m.Dimensions) >= 2 && m.Dimensions[0] > 0 && m.Dimensions[1] > 0 {
		width, height = int(m.Dimensions[0]), int(m.Dimensions[1])
	}
	tags := append([]string{}, m.Tags...)
	isGIF := memeIsGIF(m, imageURL)
	view := web.MemeView{
		ID:            m.Id,
		MediaURL:      m.MediaUrl,
		MediaType:     m.MediaType,
		Name:          m.Name,
		Tags:          tags,
		Dimensions:    m.Dimensions,
		DownloadCount: m.DownloadCount,
		ShareCount:    m.ShareCount,
		PageURL:       web.MemePagePath(m.Id, m.Name, tags),
		ImageURL:      imageURL,
		Extension:     web.ExtractExtension(m.MediaUrl),
		IsGIF:         isGIF,
		Badges:        web.LowerUniqueTags(tags),
		EditURL:       "/generator?img=" + web.EncodeURIComponent(imageURL),
		ShareURL:      s.publicBaseURL() + "/meme/" + m.Id,
	}
	if tagsJSON, err := json.Marshal(tags); err == nil {
		view.TagsJSON = string(tagsJSON)
	} else {
		view.TagsJSON = "[]"
	}
	picWidth, picHeight := width, height
	class := "w-full group-hover:scale-105 transition-transform duration-300 ease-in-out"
	if preset == "thumb" {
		picWidth, picHeight = 120, 120
		class = "w-full h-full rounded-l-md object-cover"
	} else if preset == "detail" || preset == "" {
		class = "w-full"
	}
	if preset == "" {
		preset = "card"
	}
	alt := "ميم | رياكشن | " + m.Name
	picture := s.imageBuilder.BuildPicture(imageURL, width, height, preset, isGIF, priority, alt)
	picture.Width = picWidth
	picture.Height = picHeight
	picture.Class = class
	view.Picture = &picture
	return view
}

func (s *Server) timelineView(resp *pb.MemesResponse, page, pageSize int, order pb.SortOrder, admin bool, preset string, priorityCount int, noInfinite bool) web.TimelineView {
	view := web.TimelineView{
		Sort:       sortName(order),
		Page:       page,
		PageSize:   pageSize,
		Admin:      admin,
		NoInfinite: noInfinite,
	}
	if resp == nil {
		return view
	}
	view.TotalPages = int(resp.TotalPages)
	view.Memes = make([]web.MemeCardView, 0, len(resp.Memes))
	for i, meme := range resp.Memes {
		priority := i < priorityCount
		view.Memes = append(view.Memes, web.MemeCardView{
			Meme:     s.memeViewFromPB(meme, preset, priority),
			Variant:  "timeline",
			Admin:    admin,
			Priority: priority,
		})
	}
	view.HasMore = !noInfinite && len(view.Memes) > 0 && page < view.TotalPages
	return view
}

func (s *Server) pageNotFound(w http.ResponseWriter, r *http.Request, id string) {
	meta := s.rootMeta()
	if id != "" {
		meta = s.memeFallbackMeta(id)
	}
	data := web.NotFoundPageData{
		BaseData: s.baseData(r, r.URL.Path, meta),
		IsMeme:   id != "",
	}
	s.renderer.ExecutePage(w, http.StatusNotFound, "not_found", data)
}

func (s *Server) serverErrorPage(w http.ResponseWriter, r *http.Request, err error) {
	s.log.Error("page rendering failed", "path", r.URL.Path, "error", err)
	data := web.ErrorPageData{
		BaseData: s.baseData(r, r.URL.Path, s.rootMeta()),
		Message:  s.renderer.Messages().T("errors", "generic-message"),
	}
	s.renderer.ExecutePage(w, http.StatusInternalServerError, "error", data)
}

func (s *Server) setPageHeaders(w http.ResponseWriter, noStore bool) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if noStore {
		w.Header().Set("Cache-Control", "no-store")
	}
}

// keep time imported for helpers that callers may wrap with deadlines.
var _ = time.Second
