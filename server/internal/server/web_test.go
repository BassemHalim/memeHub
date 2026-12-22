package server

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/patrickmn/go-cache"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"

	"github.com/BassemHalim/memesHub/internal/config"
	pb "github.com/BassemHalim/memesHub/internal/proto/memeService"
	"github.com/BassemHalim/memesHub/internal/web"
)

const testMemeID = "11111111-1111-4111-8111-111111111111"
const testGIFID = "22222222-2222-4222-8222-222222222222"
const testXSSID = "33333333-3333-4333-8333-333333333333"

func testJPG(id, name string, tags []string) *pb.MemeResponse {
	return &pb.MemeResponse{
		Id:            id,
		MediaUrl:      "/imgs/" + id + ".jpg",
		MediaType:     "image/jpeg",
		Name:          name,
		Tags:          tags,
		Dimensions:    []int32{1200, 900},
		DownloadCount: 7,
		ShareCount:    3,
	}
}

func testPNG(id, name string, tags []string) *pb.MemeResponse {
	m := testJPG(id, name, tags)
	m.MediaUrl = "/imgs/" + id + ".png"
	m.MediaType = "image/png"
	m.Dimensions = []int32{800, 600}
	return m
}

func testGIF(id, name string, tags []string) *pb.MemeResponse {
	m := testJPG(id, name, tags)
	m.MediaUrl = "/imgs/" + id + ".gif"
	m.MediaType = "image/gif"
	return m
}

func newWebMock() *MockMemeService {
	m := &MockMemeService{}
	memes := []*pb.MemeResponse{
		testPNG(testMemeID, "Funny Meme", []string{"Funny", "cat"}),
		testGIF(testGIFID, "Dancing Cat", []string{"cat", "dance"}),
	}
	m.GetTimelineMemesFunc = func(ctx context.Context, in *pb.GetTimelineRequest) (*pb.MemesResponse, error) {
		return &pb.MemesResponse{
			Page:       in.Page,
			TotalPages: 2,
			Memes:      memes,
		}, nil
	}
	m.GetMemeFunc = func(ctx context.Context, in *pb.GetMemeRequest) (*pb.MemeResponse, error) {
		for _, meme := range append([]*pb.MemeResponse{testXSSMeme()}, memes...) {
			if meme.Id == in.Id {
				return proto.Clone(meme).(*pb.MemeResponse), nil
			}
		}
		return nil, status.Error(codes.NotFound, "meme not found")
	}
	m.SearchMemesFunc = func(ctx context.Context, in *pb.SearchMemesRequest) (*pb.MemesResponse, error) {
		return &pb.MemesResponse{Page: 1, TotalPages: 1, Memes: memes}, nil
	}
	m.SearchTagsFunc = func(ctx context.Context, in *pb.SearchTagsRequest) (*pb.TagsResponse, error) {
		return &pb.TagsResponse{}, nil
	}
	m.DeleteMemeFunc = func(ctx context.Context, in *pb.DeleteMemeRequest) (*pb.DeleteMemeResponse, error) {
		return &pb.DeleteMemeResponse{}, nil
	}
	if m.GetPendingMemesFunc == nil {
		m.GetPendingMemesFunc = func(ctx context.Context, in *pb.GetPendingMemesRequest) (*pb.MemesResponse, error) {
			return &pb.MemesResponse{}, nil
		}
	}
	if m.ApproveMemeFunc == nil {
		m.ApproveMemeFunc = func(ctx context.Context, in *pb.ApproveMemeRequest) (*pb.ApproveMemeResponse, error) {
			return &pb.ApproveMemeResponse{Success: true}, nil
		}
	}
	return m
}

func testXSSMeme() *pb.MemeResponse {
	m := testJPG(testXSSID, `<script>alert("xss")</script>`, []string{`x" onmouseover="alert(1)`, "<b>tag</b>"})
	return m
}

func webHomeDataForTest() web.HomePageData {
	return web.HomePageData{
		BaseData: web.BaseData{
			Locale: "ar",
			Dir:    "rtl",
			Path:   "/",
			Meta: web.Meta{
				Title:         "قصر الميمز | بيت الميمز المصري",
				Description:   "وجهتك لأحلى ميمز و كوميكس في مصر، اكتشف، شارك، وصمم ميمز بكل سهولة",
				OGType:        "website",
				OGURL:         "https://qasrelmemez.com",
				OGTitle:       "قصر الميمز | بيت الميمز المصري",
				OGDescription: "وجهتك لأحلى ميمز و كوميكس في مصر، اكتشف، شارك، وصمم ميمز بكل سهولة",
				OGImage:       "https://qasrelmemez.com/og.png",
				Canonical:     "https://qasrelmemez.com",
			},
		},
		Hero: web.HeroSearchView{
			Title:             "قصر الميمز",
			Hero:              "اكتشف، شارك، وإعمل ميمز بكل سهولة",
			SearchPlaceholder: "دور علي ميمز...",
			SearchAction:      "/search",
		},
		Timeline: web.TimelineView{
			Sort:     "most_downloaded",
			Page:     1,
			PageSize: 20,
		},
	}
}

func newWebTestMux(t *testing.T, mock *MockMemeService, cfg *config.Config) (*Server, *http.ServeMux) {
	t.Helper()
	if mock == nil {
		mock = newWebMock()
	}
	if cfg == nil {
		cfg = testWebConfig()
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	s, err := newWithMemeService(mock, cfg, nil, log, &http.Client{Timeout: 2 * time.Second}, cache.New(time.Minute, time.Minute))
	if err != nil {
		t.Fatalf("newWithMemeService: %v", err)
	}
	mux := http.NewServeMux()
	// Mirror the production main router. These method-agnostic prefixes must
	// coexist with the web routes (notably the catch-all fallback).
	mux.Handle("/imgs/", http.NotFoundHandler())
	mux.Handle("/api/", http.NotFoundHandler())
	s.RegisterWebRoutes(mux)
	return s, mux
}

func testWebConfig() *config.Config {
	return &config.Config{
		PublicBaseURL:          "https://qasrelmemez.com",
		AppEnv:                 "production",
		ImgproxyURL:            "http://imgproxy.invalid",
		ImgproxyPathPrefix:     "/_img",
		ImgproxyKey:            "736563726574",
		ImgproxySalt:           "68656C6C6F",
		ImgproxyAllowedSources: []string{"https://imgs.qasrelmemez.com/imgs/", "https://qasrelmemez.com/imgs/"},
	}
}

func performRequest(mux http.Handler, method, target string, headers map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	return w
}

func TestHomePageRenderingAndImages(t *testing.T) {
	s, mux := newWebTestMux(t, nil, nil)
	w := performRequest(mux, http.MethodGet, "/", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET / status = %d, body = %s", w.Code, w.Body.String())
	}
	if got := w.Header().Get("Content-Type"); got != "text/html; charset=utf-8" {
		t.Errorf("Content-Type = %q", got)
	}
	body := w.Body.String()
	for _, want := range []string{
		`<html lang="ar" dir="rtl">`,
		`dir="rtl"`,
		`id="app-config"`,
		`data-timeline`,
		`data-sort="most_downloaded"`,
		`Funny Meme`,
		`Dancing Cat`,
		`<meta property="og:site_name" content="قصر الميمز">`,
		`<meta name="twitter:card" content="summary_large_image">`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("home page missing %q", want)
		}
	}
	if strings.Contains(body, "/en") {
		t.Errorf("home page should not contain /en links")
	}

	// First two cards are eager/high priority, the rest lazy.
	if n := strings.Count(body, `loading="eager"`); n != 2 {
		t.Errorf("eager image count = %d, want 2", n)
	}
	if n := strings.Count(body, `loading="lazy"`); n != 0 {
		t.Errorf("lazy image count = %d, want 0 for 2 mes", n)
	}

	// Non-GIF should render a responsive picture with original data-image-url.
	if !strings.Contains(body, "<picture>") || !strings.Contains(body, `type="image/avif"`) || !strings.Contains(body, `type="image/webp"`) {
		t.Errorf("missing responsive picture markup")
	}
	if !strings.Contains(body, `sizes="(max-width: 768px) 100vw, 350px"`) {
		t.Errorf("missing card sizes attribute")
	}
	if !strings.Contains(body, `data-image-url="https://imgs.qasrelmemez.com/imgs/`+testMemeID+`.png"`) {
		t.Errorf("data-image-url should be original URL")
	}
	if strings.Contains(body, `data-image-url="/_img/`) {
		t.Errorf("data-image-url must not use imgproxy")
	}
	if !strings.Contains(body, `/generator?img=https%3A%2F%2Fimgs.qasrelmemez.com%2Fimgs%2F`+testMemeID+`.png`) {
		t.Errorf("edit link should use original image URL")
	}
	if !strings.Contains(body, `src="https://imgs.qasrelmemez.com/imgs/`+testGIFID+`.gif"`) {
		t.Errorf("GIF should render direct img source")
	}
	if !strings.Contains(body, `href="https://qasrelmemez.com/meme/`+testMemeID+`"`) {
		t.Errorf("share link should use canonical share URL")
	}
	// imgproxy signed paths include format and width options.
	src := s.imageBuilder.SignedURL("https://imgs.qasrelmemez.com/imgs/"+testMemeID+".png", 350, "avif")
	if src == "" {
		t.Fatal("expected signed URL")
	}
	if !strings.Contains(body, strings.ReplaceAll(src, "&", "&amp;")) {
		t.Errorf("expected signed avif URL %q in body", src)
	}
	if !strings.Contains(body, `/static/css/app.css`) || !strings.Contains(body, `/static/js/app.js`) {
		t.Errorf("asset links missing")
	}
}

func TestHomeEmptyAndErrorStates(t *testing.T) {
	// Empty timeline (OutOfRange) renders an empty 200 page.
	mock := newWebMock()
	mock.GetTimelineMemesFunc = func(ctx context.Context, in *pb.GetTimelineRequest) (*pb.MemesResponse, error) {
		return nil, status.Error(codes.OutOfRange, "no memes")
	}
	_, mux := newWebTestMux(t, mock, nil)
	w := performRequest(mux, http.MethodGet, "/", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("empty timeline status = %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), "data-timeline") {
		t.Errorf("empty timeline should still render timeline shell")
	}
	if strings.Contains(w.Body.String(), "data-meme-card") {
		t.Errorf("empty timeline should not render cards")
	}

	// Backend error renders shell with visible error and no has-more.
	mock = newWebMock()
	mock.GetTimelineMemesFunc = func(ctx context.Context, in *pb.GetTimelineRequest) (*pb.MemesResponse, error) {
		return nil, errors.New("backend down")
	}
	_, mux = newWebTestMux(t, mock, nil)
	w = performRequest(mux, http.MethodGet, "/", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("timeline error status = %d", w.Code)
	}
	body := w.Body.String()
	if !strings.Contains(body, "حصلت مشكلة وإحنا بنحمل الميمز") {
		t.Errorf("timeline error message missing")
	}
	if !strings.Contains(body, "جرب تاني") {
		t.Errorf("timeline retry label missing")
	}
	if !strings.Contains(body, `data-has-more="false"`) {
		t.Errorf("error timeline should not have more pages")
	}
}

func TestNewestPageMeta(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)
	w := performRequest(mux, http.MethodGet, "/newest", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("GET /newest status = %d", w.Code)
	}
	body := w.Body.String()
	if !strings.Contains(body, `<meta name="robots" content="noindex, follow">`) {
		t.Errorf("newest should be noindex")
	}
	if strings.Contains(body, `rel="canonical"`) {
		t.Errorf("newest should not have canonical")
	}
	if !strings.Contains(body, `data-sort="newest"`) {
		t.Errorf("newest timeline sort mismatch")
	}
}

func TestSearchPageStates(t *testing.T) {
	s, mux := newWebTestMux(t, nil, nil)
	msgs := s.renderer.Messages()

	w := performRequest(mux, http.MethodGet, "/search?query=cat&tags=Funny", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("search status = %d", w.Code)
	}
	body := w.Body.String()
	for _, want := range []string{`data-search-page`, `data-analytics-query="cat"`, `value="cat Funny"`, `Funny Meme`, `aria-pressed="true"`} {
		if !strings.Contains(body, want) {
			t.Errorf("search page missing %q", want)
		}
	}
	if !strings.Contains(body, `href="/search?query=cat"`) {
		t.Errorf("pressed tag toggle URL missing")
	}
	if !strings.Contains(body, `href="/search?query=cat&amp;tags=Funny%2Ccat"`) {
		t.Errorf("unpressed tag toggle URL missing")
	}

	// Query-less search renders 200 without fetching.
	w = performRequest(mux, http.MethodGet, "/search", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("empty search status = %d", w.Code)
	}
	if strings.Contains(w.Body.String(), `data-analytics-query`) {
		t.Errorf("query-less search should not emit analytics query")
	}
	if strings.Contains(w.Body.String(), "undefined") {
		t.Errorf("search title should not contain undefined")
	}

	// No match renders recommendations.
	mock := newWebMock()
	mock.SearchMemesFunc = func(ctx context.Context, in *pb.SearchMemesRequest) (*pb.MemesResponse, error) {
		return &pb.MemesResponse{Memes: nil}, nil
	}
	_, mux = newWebTestMux(t, mock, nil)
	w = performRequest(mux, http.MethodGet, "/search?query=nomatch", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("no-match search status = %d", w.Code)
	}
	body = w.Body.String()
	if !strings.Contains(body, msgs.T("search", "no-matches")) {
		t.Errorf("no-match copy missing")
	}
	if !strings.Contains(body, msgs.T("search", "you-might-like")) {
		t.Errorf("you-might-like copy missing")
	}
	if !strings.Contains(body, "Funny Meme") {
		t.Errorf("recommendation card missing")
	}

	// Search backend error.
	mock = newWebMock()
	mock.SearchMemesFunc = func(ctx context.Context, in *pb.SearchMemesRequest) (*pb.MemesResponse, error) {
		return nil, errors.New("search down")
	}
	_, mux = newWebTestMux(t, mock, nil)
	w = performRequest(mux, http.MethodGet, "/search?query=cat", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("search error status = %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), "حصلت مشكلة وإحنا بندور على الميمز") {
		t.Errorf("search error copy missing")
	}
}

func TestSearchPageWithoutQueryTitle(t *testing.T) {
	mock := newWebMock()
	_, mux := newWebTestMux(t, mock, nil)
	w := performRequest(mux, http.MethodGet, "/search", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d", w.Code)
	}
	if strings.Contains(w.Body.String(), "<title>Qasr El Memez | قصر الميمز - </title>") || strings.Contains(w.Body.String(), "undefined") {
		t.Errorf("unexpected search title")
	}
}

func TestMemeRedirectAndDetail(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)

	w := performRequest(mux, http.MethodGet, "/meme/"+testMemeID, nil)
	if w.Code != http.StatusPermanentRedirect {
		t.Fatalf("GET /meme/{id} status = %d", w.Code)
	}
	wantLoc := "/meme/" + testMemeID + "/Funny-Meme"
	if loc := w.Header().Get("Location"); loc != wantLoc {
		t.Errorf("redirect Location = %q, want %q", loc, wantLoc)
	}

	// Invalid ID.
	w = performRequest(mux, http.MethodGet, "/meme/not-a-uuid", nil)
	if w.Code != http.StatusNotFound {
		t.Errorf("invalid id status = %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), "الميم اللي بتدور عليه مش موجود") {
		t.Errorf("custom meme 404 copy missing")
	}

	// Missing meme.
	w = performRequest(mux, http.MethodGet, "/meme/44444444-4444-4444-8444-444444444444", nil)
	if w.Code != http.StatusNotFound {
		t.Errorf("missing meme status = %d", w.Code)
	}

	// Detail page.
	w = performRequest(mux, http.MethodGet, "/meme/"+testMemeID+"/Funny-Meme", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("meme page status = %d", w.Code)
	}
	body := w.Body.String()
	if !strings.Contains(body, testPNG(testMemeID, "Funny Meme", nil).MediaUrl) && !strings.Contains(body, "Funny Meme") {
		t.Errorf("meme detail content missing")
	}
	originalURL := "https://imgs.qasrelmemez.com/imgs/" + testMemeID + ".png"
	if !strings.Contains(body, `<meta property="og:image" content="`+originalURL+`">`) {
		t.Errorf("og:image should be original URL")
	}
	if !strings.Contains(body, `<meta property="og:image:width" content="800">`) ||
		!strings.Contains(body, `<meta property="og:image:height" content="600">`) {
		t.Errorf("og:image dimensions missing")
	}
	if !strings.Contains(body, `<meta name="twitter:card" content="summary_large_image">`) {
		t.Errorf("twitter:card missing")
	}
	if !strings.Contains(body, `<meta property="og:site_name" content="قصر الميمز">`) {
		t.Errorf("og:site_name missing")
	}
	if !strings.Contains(body, `<meta property="og:type" content="article">`) {
		t.Errorf("og:type missing")
	}
	pagePath := "/meme/" + testMemeID + "/Funny-Meme"
	if !strings.Contains(body, `<link rel="canonical" href="https://qasrelmemez.com`+pagePath+`">`) {
		t.Errorf("canonical missing")
	}
	if !strings.Contains(body, `content="https://qasrelmemez.com`+pagePath+`"`) {
		t.Errorf("og:url missing")
	}
	// Metadata description dedupes tags/name case-insensitively.
	wantDesc := "وجهتك لأحلى ميمز و كوميكس في مصر، اكتشف، شارك، وصمم ميمز بكل سهولة | funny - cat - funny meme"
	if !strings.Contains(body, wantDesc) {
		t.Errorf("meta description missing; want substring %q", wantDesc)
	}
	if !strings.Contains(body, `data-variant="page"`) {
		t.Errorf("page variant card missing")
	}
	if !strings.Contains(body, `data-image-url="`+originalURL+`"`) {
		t.Errorf("detail data-image-url should be original")
	}
	// Recommendation card uses thumbnail sizes.
	if !strings.Contains(body, `sizes="120px"`) {
		t.Errorf("recommendation thumbnail sizes missing")
	}
}

func TestMemePageGIFOGImageUsesImgproxyJPEG(t *testing.T) {
	s, mux := newWebTestMux(t, nil, nil)
	w := performRequest(mux, http.MethodGet, "/meme/"+testGIFID+"/Dancing-Cat", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("meme page status = %d", w.Code)
	}
	gifURL := "https://imgs.qasrelmemez.com/imgs/" + testGIFID + ".gif"
	signed := s.imageBuilder.SignedURL(gifURL, 1200, "jpg")
	if signed == "" || !strings.HasPrefix(signed, "/_img/") || !strings.HasSuffix(signed, ".jpg") {
		t.Fatalf("unexpected signed URL: %q", signed)
	}
	body := w.Body.String()
	wantOG := `<meta property="og:image" content="https://qasrelmemez.com` + signed + `">`
	if !strings.Contains(body, wantOG) {
		t.Errorf("GIF page og:image missing; want %q", wantOG)
	}
	if strings.Contains(body, `<meta property="og:image" content="`+gifURL+`">`) {
		t.Errorf("GIF page should not use raw gif as og:image")
	}
	if !strings.Contains(body, `<meta property="og:image:width" content="1200">`) ||
		!strings.Contains(body, `<meta property="og:image:height" content="900">`) {
		t.Errorf("GIF og:image dimensions missing")
	}

	// Widths above imgproxy's target are capped in the declared dimensions.
	mock := newWebMock()
	mock.GetMemeFunc = func(ctx context.Context, in *pb.GetMemeRequest) (*pb.MemeResponse, error) {
		if in.Id != testGIFID {
			return nil, status.Error(codes.NotFound, "meme not found")
		}
		gif := testGIF(testGIFID, "Dancing Cat", []string{"cat", "dance"})
		gif.Dimensions = []int32{2000, 1000}
		return gif, nil
	}
	_, scaledMux := newWebTestMux(t, mock, nil)
	scaled := performRequest(scaledMux, http.MethodGet, "/meme/"+testGIFID+"/Dancing-Cat", nil)
	if scaled.Code != http.StatusOK {
		t.Fatalf("scaled GIF page status = %d", scaled.Code)
	}
	if !strings.Contains(scaled.Body.String(), `<meta property="og:image:width" content="1200">`) ||
		!strings.Contains(scaled.Body.String(), `<meta property="og:image:height" content="600">`) {
		t.Errorf("scaled GIF og:image dimensions missing")
	}

	// Without imgproxy signing config, fall back to the original GIF URL.
	cfg := testWebConfig()
	cfg.ImgproxyKey = ""
	cfg.ImgproxySalt = ""
	_, fallbackMux := newWebTestMux(t, nil, cfg)
	w = performRequest(fallbackMux, http.MethodGet, "/meme/"+testGIFID+"/Dancing-Cat", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("fallback meme page status = %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), `<meta property="og:image" content="`+gifURL+`">`) {
		t.Errorf("disabled imgproxy should fall back to raw gif og:image")
	}
}

func TestMemePageRecommendationsFailureDoesNotFailPage(t *testing.T) {
	mock := newWebMock()
	mock.GetTimelineMemesFunc = func(ctx context.Context, in *pb.GetTimelineRequest) (*pb.MemesResponse, error) {
		return nil, errors.New("recs down")
	}
	_, mux := newWebTestMux(t, mock, nil)
	w := performRequest(mux, http.MethodGet, "/meme/"+testMemeID+"/Funny-Meme", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "Funny Meme") {
		t.Errorf("meme content missing when recs fail")
	}
}

func TestMemePageServerError(t *testing.T) {
	mock := newWebMock()
	mock.GetMemeFunc = func(ctx context.Context, in *pb.GetMemeRequest) (*pb.MemeResponse, error) {
		return nil, errors.New("database unavailable")
	}
	_, mux := newWebTestMux(t, mock, nil)
	w := performRequest(mux, http.MethodGet, "/meme/"+testMemeID+"/slug", nil)
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", w.Code)
	}
	if !strings.Contains(w.Body.String(), "حصلت مشكلة") {
		t.Errorf("error page copy missing")
	}
}

func TestXSSEscaping(t *testing.T) {
	mock := newWebMock()
	_, mux := newWebTestMux(t, mock, nil)
	w := performRequest(mux, http.MethodGet, "/meme/"+testXSSID+"/slug", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("xss meme page status = %d", w.Code)
	}
	body := w.Body.String()
	for _, raw := range []string{`<script>alert("xss")</script>`, `<b>tag</b>`, `x" onmouseover="alert(1)`} {
		if strings.Contains(body, raw) {
			t.Errorf("raw payload %q was not escaped", raw)
		}
	}
	if !strings.Contains(body, `&lt;script&gt;`) {
		t.Errorf("expected escaped name in body")
	}

	// Search query must be escaped in input value and attributes.
	w = performRequest(mux, http.MethodGet, "/search?query="+"%3Cimg+src%3Dx+onerror%3Dalert(1)%3E", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("xss search status = %d", w.Code)
	}
	if strings.Contains(w.Body.String(), `<img src=x onerror=alert(1)>`) {
		t.Errorf("raw search query payload not escaped")
	}
}

func TestBannerEscapingAndLinkification(t *testing.T) {
	segments := splitBannerText(`hello https://example.com/a?b=1 <script>alert(1)</script> javascript:alert(2)`)
	if len(segments) != 3 {
		t.Fatalf("segments = %+v", segments)
	}
	if segments[1].Link != "https://example.com/a?b=1" {
		t.Errorf("link segment = %+v", segments[1])
	}
	if segments[2].Link != "" {
		t.Errorf("javascript URL should not be linkified: %+v", segments[2])
	}

	s, _ := newWebTestMux(t, nil, nil)
	payload := `<script>alert("banner")</script> https://example.com/x`
	data := webHomeDataForTest()
	data.Banner = &web.BannerView{
		Text:     payload,
		BgColor:  "#1d4ed8",
		FgColor:  "#ffffff",
		Segments: splitBannerText(payload),
	}
	w := httptest.NewRecorder()
	s.renderer.ExecutePage(w, http.StatusOK, "home", data)
	body := w.Body.String()
	if strings.Contains(body, `<script>alert("banner")</script>`) {
		t.Errorf("raw banner payload not escaped")
	}
	if !strings.Contains(body, `&lt;script&gt;alert(&#34;banner&#34;)&lt;/script&gt;`) {
		t.Errorf("escaped banner text missing")
	}
	if !strings.Contains(body, `href="https://example.com/x"`) {
		t.Errorf("expected banner link")
	}
}

func TestGeneratorAndAdminPages(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)

	w := performRequest(mux, http.MethodGet, "/generator", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("generator status = %d", w.Code)
	}
	body := w.Body.String()
	for _, want := range []string{`data-generator`, `data-generator-canvas`, `data-text-row`, `<strong>`, `https://qasrelmemez.com/generator`} {
		if !strings.Contains(body, want) {
			t.Errorf("generator page missing %q", want)
		}
	}

	img := "https://imgs.qasrelmemez.com/imgs/" + testMemeID + ".png"
	w = performRequest(mux, http.MethodGet, "/generator?img="+img, nil)
	if w.Code != http.StatusOK {
		t.Fatalf("generator img status = %d", w.Code)
	}
	body = w.Body.String()
	if !strings.Contains(body, `data-generator-upload class="hidden"`) {
		t.Errorf("generator upload input should be hidden with ?img=")
	}
	if !strings.Contains(body, `data-img="`+img+`"`) {
		t.Errorf("generator data-img should contain original URL")
	}

	w = performRequest(mux, http.MethodGet, "/admin", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("admin status = %d", w.Code)
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("admin Cache-Control = %q", got)
	}
	body = w.Body.String()
	for _, want := range []string{`data-admin-login`, `data-admin-panel`, `data-banner-text`, `data-admin-pending`, `data-admin-lookup-form`, `data-admin="true"`, `dir="ltr"`} {
		if !strings.Contains(body, want) {
			t.Errorf("admin page missing %q", want)
		}
	}
	if strings.Contains(body, `data-admin-card`) {
		t.Errorf("admin shell must not include admin-only cards")
	}
}

func TestDroppedLocaleRoutesAndFallback404(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)
	for _, path := range []string{"/en", "/en/", "/en/search?query=x", "/does-not-exist"} {
		w := performRequest(mux, http.MethodGet, path, nil)
		if w.Code != http.StatusNotFound {
			t.Errorf("GET %s status = %d, want 404 (no /en redirects)", path, w.Code)
		}
		body := w.Body.String()
		if !strings.Contains(body, "الصفحة مش موجودة") {
			t.Errorf("GET %s did not render custom 404", path)
		}
		// Ignore the embedded app-config message catalog when checking that
		// the visible page uses the generic copy.
		visible := body
		if i := strings.Index(visible, `<script type="application/json" id="app-config">`); i >= 0 {
			if j := strings.Index(visible[i:], "</script>"); j >= 0 {
				visible = visible[:i] + visible[i+j+len("</script>"):]
			}
		}
		if strings.Contains(visible, "الميم اللي بتدور عليه مش موجود") {
			t.Errorf("GET %s should render generic 404, not meme-specific copy", path)
		}
	}
	if w := performRequest(mux, http.MethodPost, "/", nil); w.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST / status = %d, want 405", w.Code)
	}
	if w := performRequest(mux, http.MethodPost, "/does-not-exist", nil); w.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST /does-not-exist status = %d, want 405", w.Code)
	}
}

func TestTimelineFragmentPaginationAndValidation(t *testing.T) {
	mock := newWebMock()
	mock.GetTimelineMemesFunc = func(ctx context.Context, in *pb.GetTimelineRequest) (*pb.MemesResponse, error) {
		if in.Page == 2 {
			return &pb.MemesResponse{Page: 2, TotalPages: 2, Memes: []*pb.MemeResponse{testPNG("55555555-5555-4555-8555-555555555555", "Second Page", []string{"page2"})}}, nil
		}
		return &pb.MemesResponse{Page: in.Page, TotalPages: 2, Memes: []*pb.MemeResponse{testPNG(testMemeID, "First Page", []string{"page1"})}}, nil
	}
	_, mux := newWebTestMux(t, mock, nil)

	w := performRequest(mux, http.MethodGet, "/partials/memes?page=2&pageSize=20&sort=newest", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("fragment status = %d, body = %s", w.Code, w.Body.String())
	}
	if got := w.Header().Get("Cache-Control"); got != "public, max-age=60" {
		t.Errorf("public fragment Cache-Control = %q", got)
	}
	body := w.Body.String()
	for _, want := range []string{`data-fragment`, `data-page="2"`, `data-total-pages="2"`, `data-has-more="false"`, `Second Page`} {
		if !strings.Contains(body, want) {
			t.Errorf("fragment missing %q", want)
		}
	}
	for _, bad := range []string{"/partials/memes?page=0", "/partials/memes?page=x", "/partials/memes?pageSize=-1", "/partials/memes?sort=bogus"} {
		if w := performRequest(mux, http.MethodGet, bad, nil); w.Code != http.StatusBadRequest {
			t.Errorf("GET %s status = %d, want 400", bad, w.Code)
		}
	}
	// Page size capped at 100.
	mock.GetTimelineMemesFunc = func(ctx context.Context, in *pb.GetTimelineRequest) (*pb.MemesResponse, error) {
		if in.PageSize != 100 {
			t.Errorf("pageSize = %d, want capped 100", in.PageSize)
		}
		return &pb.MemesResponse{Page: 1, TotalPages: 1}, nil
	}
	performRequest(mux, http.MethodGet, "/partials/memes?pageSize=500", nil)
}

func TestAdminFragmentsRequireAuthAndNoStore(t *testing.T) {
	secret := strings.Repeat("s", 128)
	t.Setenv("JWT_SECRET", secret)
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"role": "admin",
		"exp":  time.Now().Add(time.Hour).Unix(),
	})
	signed, err := token.SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	auth := map[string]string{"Authorization": "Bearer " + signed}

	_, mux := newWebTestMux(t, nil, nil)
	if w := performRequest(mux, http.MethodGet, "/partials/admin/memes", nil); w.Code != http.StatusUnauthorized {
		t.Errorf("unauthenticated admin fragment status = %d, want 401", w.Code)
	}
	if w := performRequest(mux, http.MethodGet, "/partials/admin/meme/"+testMemeID, nil); w.Code != http.StatusUnauthorized {
		t.Errorf("unauthenticated admin meme fragment status = %d, want 401", w.Code)
	}

	w := performRequest(mux, http.MethodGet, "/partials/admin/memes?page=1&pageSize=20&sort=most_downloaded", auth)
	if w.Code != http.StatusOK {
		t.Fatalf("admin fragment status = %d, body = %s", w.Code, w.Body.String())
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("admin fragment Cache-Control = %q", got)
	}
	body := w.Body.String()
	for _, want := range []string{`data-admin="true"`, `data-admin-card`, `data-admin-delete`, `data-admin-edit`, `Funny Meme`} {
		if !strings.Contains(body, want) {
			t.Errorf("admin fragment missing %q", want)
		}
	}

	w = performRequest(mux, http.MethodGet, "/partials/admin/meme/"+testMemeID, auth)
	if w.Code != http.StatusOK {
		t.Fatalf("admin meme fragment status = %d", w.Code)
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("admin meme fragment Cache-Control = %q", got)
	}
	if !strings.Contains(w.Body.String(), `data-admin-edit`) {
		t.Errorf("admin meme fragment missing admin controls")
	}
	w = performRequest(mux, http.MethodGet, "/partials/admin/meme/44444444-4444-4444-8444-444444444444", auth)
	if w.Code != http.StatusNotFound {
		t.Errorf("missing admin meme fragment status = %d, want 404", w.Code)
	}
}

func TestImageProxyStreamsUpstream(t *testing.T) {
	var gotPath, gotEncoding, gotAccept string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotEncoding = r.Header.Get("Accept-Encoding")
		gotAccept = r.Header.Get("Accept")
		w.Header().Set("Content-Type", "image/webp")
		w.Header().Set("Cache-Control", "public, max-age=31536000")
		w.Header().Set("ETag", `"abc"`)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("RIFFfakewebp"))
	}))
	defer upstream.Close()

	cfg := testWebConfig()
	cfg.ImgproxyURL = upstream.URL
	s, mux := newWebTestMux(t, nil, cfg)
	s.imageClient = upstream.Client()

	w := performRequest(mux, http.MethodGet, "/_img/sig/w:350/f:webp/encoded.webp", map[string]string{
		"Accept-Encoding": "gzip",
		"Accept":          "image/webp,*/*",
	})
	if w.Code != http.StatusOK {
		t.Fatalf("proxy status = %d, body = %s", w.Code, w.Body.String())
	}
	if w.Body.String() != "RIFFfakewebp" {
		t.Errorf("proxy body = %q", w.Body.String())
	}
	if got := w.Header().Get("Content-Type"); got != "image/webp" {
		t.Errorf("Content-Type = %q", got)
	}
	if got := w.Header().Get("Cache-Control"); got != "public, max-age=31536000" {
		t.Errorf("Cache-Control = %q", got)
	}
	if got := w.Header().Get("ETag"); got != `"abc"` {
		t.Errorf("ETag = %q", got)
	}
	if got := w.Header().Get("Content-Encoding"); got != "" {
		t.Errorf("proxy response must not be gzipped, got %q", got)
	}
	if gotEncoding != "identity" {
		t.Errorf("upstream Accept-Encoding = %q, want identity", gotEncoding)
	}
	if gotPath != "/_img/sig/w:350/f:webp/encoded.webp" {
		t.Errorf("upstream path = %q", gotPath)
	}
	if gotAccept != "image/webp,*/*" {
		t.Errorf("upstream Accept = %q", gotAccept)
	}

	// Upstream error is passed through, not turned into HTML success.
	failing := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "bad signature", http.StatusForbidden)
	}))
	defer failing.Close()
	cfg.ImgproxyURL = failing.URL
	_, mux = newWebTestMux(t, nil, cfg)
	w = performRequest(mux, http.MethodGet, "/_img/bad", nil)
	if w.Code != http.StatusForbidden {
		t.Errorf("upstream error status = %d, want 403", w.Code)
	}
	if w.Body.String() != "bad signature\n" {
		t.Errorf("upstream error body = %q", w.Body.String())
	}
}

func TestStaticAssetsRobotsAndPublicFiles(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)
	w := performRequest(mux, http.MethodGet, "/static/css/app.css", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("css status = %d", w.Code)
	}
	if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/css") {
		t.Errorf("css Content-Type = %q", ct)
	}
	if cc := w.Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Errorf("css Cache-Control = %q", cc)
	}
	if w.Body.Len() == 0 {
		t.Errorf("css is empty; run tailwind build")
	}
	w = performRequest(mux, http.MethodGet, "/static/js/app.js", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("js status = %d", w.Code)
	}
	if ct := w.Header().Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Errorf("js Content-Type = %q", ct)
	}
	if w := performRequest(mux, http.MethodGet, "/static/nope.css", nil); w.Code != http.StatusNotFound {
		t.Errorf("missing static status = %d, want 404", w.Code)
	}

	w = performRequest(mux, http.MethodGet, "/robots.txt", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("robots status = %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), "User-agent") {
		t.Errorf("robots content unexpected: %q", w.Body.String())
	}
	for _, path := range []string{"/favicon.ico", "/logo.png", "/hero.png", "/hero.avif", "/hero.webp", "/hero-960.avif", "/hero-960.webp", "/og.png"} {
		w := performRequest(mux, http.MethodGet, path, nil)
		if w.Code != http.StatusOK {
			t.Errorf("GET %s status = %d", path, w.Code)
		}
		if w.Body.Len() == 0 {
			t.Errorf("GET %s returned empty body", path)
		}
	}
}

func TestGzipHTML(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)
	w := performRequest(mux, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d", w.Code)
	}
	if got := w.Header().Get("Content-Encoding"); got != "gzip" {
		t.Errorf("Content-Encoding = %q, want gzip", got)
	}
	if got := w.Header().Get("Vary"); got != "Accept-Encoding" {
		t.Errorf("Vary = %q", got)
	}
}

func TestGetMemeJSONNotFound(t *testing.T) {
	mock := newWebMock()
	mock.GetMemeFunc = func(ctx context.Context, in *pb.GetMemeRequest) (*pb.MemeResponse, error) {
		return nil, status.Error(codes.NotFound, "meme not found")
	}
	s, _ := newWebTestMux(t, mock, nil)
	req := httptest.NewRequest(http.MethodGet, "/api/meme/"+testMemeID, nil)
	req.SetPathValue("id", testMemeID)
	w := httptest.NewRecorder()
	s.GetMeme(w, req)
	if w.Code != http.StatusNotFound {
		t.Errorf("JSON GetMeme not found status = %d, want 404", w.Code)
	}
}

func TestConfigHelpersAndSortParam(t *testing.T) {
	if order, ok := sortOrderFromParam("MOST_DOWNLOADED"); !ok || order != pb.SortOrder_MOST_DOWNLOADED {
		t.Errorf("sortOrderFromParam = %v, %v", order, ok)
	}
	if _, ok := sortOrderFromParam("bogus"); ok {
		t.Errorf("bogus sort should be invalid")
	}
	if got := sortName(pb.SortOrder_MOST_SHARED); got != "most_shared" {
		t.Errorf("sortName = %q", got)
	}
	if got := (&Server{config: &config.Config{PublicBaseURL: "https://example.com/"}}).publicBaseURL(); got != "https://example.com" {
		t.Errorf("publicBaseURL = %q", got)
	}
	if got := (&Server{}).publicBaseURL(); got != "https://qasrelmemez.com" {
		t.Errorf("default publicBaseURL = %q", got)
	}
	if got := (&Server{config: &config.Config{MediaBaseURL: "https://media.example.com/"}}).mediaBaseURL(); got != "https://media.example.com" {
		t.Errorf("mediaBaseURL = %q", got)
	}
	if got := (&Server{}).mediaBaseURL(); got != "https://imgs.qasrelmemez.com" {
		t.Errorf("default mediaBaseURL = %q", got)
	}
}

func TestSearchCanonicalEncodesSpaces(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)
	w := performRequest(mux, http.MethodGet, "/search?query=funny%20cat", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("search status = %d", w.Code)
	}
	body := w.Body.String()
	if !strings.Contains(body, `rel="canonical" href="https://qasrelmemez.com/search?query=funny%20cat"`) {
		t.Errorf("canonical should encode spaces as %%20")
	}
	if strings.Contains(body, `query=funny+cat`) {
		t.Errorf("canonical must not use plus for spaces")
	}
}

func TestGeneratorRejectsUnsafeImageParam(t *testing.T) {
	_, mux := newWebTestMux(t, nil, nil)
	for _, raw := range []string{"javascript:alert(1)", "data:image/png;base64,AAAA", "//evil.example/x.png"} {
		w := performRequest(mux, http.MethodGet, "/generator?img="+raw, nil)
		if w.Code != http.StatusOK {
			t.Fatalf("generator status for %q = %d", raw, w.Code)
		}
		body := w.Body.String()
		if strings.Contains(body, `data-img="`+raw+`"`) {
			t.Errorf("unsafe img param %q should not be rendered", raw)
		}
		if !strings.Contains(body, `data-generator-upload class=""`) {
			t.Errorf("unsafe img param %q should leave upload input visible", raw)
		}
	}
	// Root-relative paths are allowed.
	w := performRequest(mux, http.MethodGet, "/generator?img=%2Fimgs%2Fexample.png", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("generator status = %d", w.Code)
	}
	if !strings.Contains(w.Body.String(), `data-img="/imgs/example.png"`) {
		t.Errorf("root-relative img param should be allowed")
	}
}

func TestAdminCardCarriesEditDataAttributes(t *testing.T) {
	secret := strings.Repeat("s", 128)
	t.Setenv("JWT_SECRET", secret)
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"role": "admin",
		"exp":  time.Now().Add(time.Hour).Unix(),
	})
	signed, err := token.SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	_, mux := newWebTestMux(t, nil, nil)
	w := performRequest(mux, http.MethodGet, "/partials/admin/memes?page=1&pageSize=20", map[string]string{
		"Authorization": "Bearer " + signed,
	})
	if w.Code != http.StatusOK {
		t.Fatalf("admin fragment status = %d", w.Code)
	}
	body := w.Body.String()
	originalURL := "https://imgs.qasrelmemez.com/imgs/" + testMemeID + ".png"
	for _, want := range []string{
		`data-admin-card`,
		`data-name="Funny Meme"`,
		`data-tags=`,
		`data-image-url="` + originalURL + `"`,
		`data-extension="png"`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("admin card missing %q", want)
		}
	}
	// Pending thumbnails should use the gateway /imgs URL, not imgproxy.
	if strings.Contains(body, `data-admin-pending-url="/_img/`) {
		t.Errorf("pending thumb should not use imgproxy")
	}
}
