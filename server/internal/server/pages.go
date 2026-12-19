package server

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	pb "github.com/BassemHalim/memesHub/internal/proto/memeService"
	"github.com/BassemHalim/memesHub/internal/web"
)

const pageFetchTimeout = 2 * time.Second

func (s *Server) HomePage(w http.ResponseWriter, r *http.Request) {
	s.homeLikePage(w, r, pb.SortOrder_MOST_DOWNLOADED, false)
}

func (s *Server) NewestPage(w http.ResponseWriter, r *http.Request) {
	s.homeLikePage(w, r, pb.SortOrder_NEWEST, true)
}

func (s *Server) homeLikePage(w http.ResponseWriter, r *http.Request, order pb.SortOrder, newest bool) {
	meta := s.rootMeta()
	if newest {
		meta.Robots = "noindex, follow"
		meta.Canonical = ""
	}
	msgs := s.renderer.Messages()
	hero := web.HeroSearchView{
		Title:             msgs.T("Home", "title"),
		Hero:              msgs.T("Home", "hero"),
		SearchPlaceholder: msgs.T("Home", "meme-search"),
		SearchAction:      "/search",
	}
	data := web.HomePageData{
		BaseData: s.baseData(r, r.URL.Path, meta),
		Hero:     hero,
		Timeline: web.TimelineView{
			Sort:     sortName(order),
			Page:     1,
			PageSize: 20,
		},
	}
	ctx, cancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer cancel()
	resp, err := s.fetchTimelinePage(ctx, 1, 20, order, true)
	if err != nil {
		s.log.Error("failed to fetch home timeline", "path", r.URL.Path, "error", err)
		data.TimelineError = true
		data.Timeline.HasMore = false
	} else {
		data.Timeline = s.timelineView(resp, 1, 20, order, false, "card", 2, false)
	}
	tmpl := "home"
	if newest {
		tmpl = "newest"
	}
	s.renderer.ExecutePage(w, http.StatusOK, tmpl, data)
}

func (s *Server) SearchPage(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query().Get("query")
	rawTags := r.URL.Query().Get("tags")
	selectedTags := parseSelectedTags(rawTags)
	msgs := s.renderer.Messages()
	meta := s.searchMeta(query)
	hero := web.HeroSearchView{
		Title:             msgs.T("Home", "title"),
		Hero:              msgs.T("Home", "hero"),
		SearchPlaceholder: msgs.T("search", "meme-search"),
		Query:             query,
		SearchAction:      "/search",
	}
	data := web.SearchPageData{
		BaseData:     s.baseData(r, r.URL.Path, meta),
		Hero:         hero,
		Query:        query,
		HasQuery:     query != "",
		SelectedTags: selectedTags,
		Results: web.TimelineView{
			Page:       1,
			PageSize:   100,
			NoInfinite: true,
		},
		Recommendations: web.TimelineView{
			Page:       1,
			PageSize:   10,
			NoInfinite: true,
		},
	}
	if query == "" {
		s.renderer.ExecutePage(w, http.StatusOK, "search", data)
		return
	}

	combined := strings.TrimSpace(strings.Join(append([]string{query}, selectedTags...), " "))
	data.SearchValue = combined
	ctx, cancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer cancel()
	resp, err := s.fetchSearch(ctx, combined, 1, 100)
	if err != nil {
		s.log.Error("failed to search memes", "query", combined, "error", err)
		data.Error = true
	} else if resp == nil || len(resp.Memes) == 0 {
		data.NoMatch = true
		recCtx, recCancel := context.WithTimeout(r.Context(), pageFetchTimeout)
		defer recCancel()
		recResp, recErr := s.fetchTimelinePage(recCtx, 1, 10, pb.SortOrder_NEWEST, true)
		if recErr != nil {
			s.log.Error("failed to fetch search recommendations", "error", recErr)
		} else {
			data.Recommendations = s.timelineView(recResp, 1, 10, pb.SortOrder_NEWEST, false, "card", 2, true)
		}
	} else {
		data.Results = s.timelineView(resp, 1, 100, pb.SortOrder_MOST_DOWNLOADED, false, "card", 2, true)
		data.Tags = s.buildSearchTags(resp.Memes, query, selectedTags)
	}
	s.renderer.ExecutePage(w, http.StatusOK, "search", data)
}

func parseSelectedTags(raw string) []string {
	if raw == "" {
		return nil
	}
	var tags []string
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if part != "" {
			tags = append(tags, part)
		}
	}
	return tags
}

func (s *Server) buildSearchTags(memes []*pb.MemeResponse, query string, selectedTags []string) []web.SearchTagView {
	seen := make(map[string]struct{})
	var names []string
	for _, meme := range memes {
		for _, tag := range meme.Tags {
			if _, ok := seen[tag]; ok {
				continue
			}
			seen[tag] = struct{}{}
			names = append(names, tag)
		}
	}
	selected := make(map[string]struct{}, len(selectedTags))
	for _, tag := range selectedTags {
		selected[tag] = struct{}{}
	}
	out := make([]web.SearchTagView, 0, len(names))
	for _, name := range names {
		_, pressed := selected[name]
		out = append(out, web.SearchTagView{Name: name, Pressed: pressed})
	}
	for i := range out {
		out[i].URL = searchTagToggleURL(query, names, out, i)
	}
	return out
}

func searchTagToggleURL(query string, names []string, views []web.SearchTagView, clicked int) string {
	values := url.Values{}
	values.Set("query", query)
	var pressed []string
	for i, view := range views {
		isPressed := view.Pressed
		if i == clicked {
			isPressed = !isPressed
		}
		if isPressed {
			pressed = append(pressed, names[i])
		}
	}
	if len(pressed) > 0 {
		values.Set("tags", strings.Join(pressed, ","))
	}
	return "/search?" + values.Encode()
}

func (s *Server) GeneratorPage(w http.ResponseWriter, r *http.Request) {
	data := web.GeneratorPageData{
		BaseData: s.baseData(r, r.URL.Path, s.generatorMeta()),
		ImgParam: web.SafeImageURL(r.URL.Query().Get("img")),
	}
	s.renderer.ExecutePage(w, http.StatusOK, "generator", data)
}

func (s *Server) AdminPage(w http.ResponseWriter, r *http.Request) {
	s.setPageHeaders(w, true)
	adminTimeline := web.TimelineView{
		Sort:       "most_downloaded",
		Page:       0,
		PageSize:   20,
		TotalPages: 0,
		HasMore:    true,
		Admin:      true,
	}
	data := web.AdminPageData{
		BaseData:      s.baseData(r, r.URL.Path, s.rootMeta()),
		AdminTimeline: adminTimeline,
	}
	s.renderer.ExecutePage(w, http.StatusOK, "admin", data)
}

func (s *Server) MemeRedirect(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	ctx, cancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer cancel()
	meme, err := s.fetchMeme(ctx, id)
	if err != nil {
		if err == errMemeNotFound {
			s.pageNotFound(w, r, id)
			return
		}
		s.serverErrorPage(w, r, err)
		return
	}
	http.Redirect(w, r, web.MemePagePath(meme.Id, meme.Name, meme.Tags), http.StatusPermanentRedirect)
}

func (s *Server) MemePage(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	ctx, cancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer cancel()
	meme, err := s.fetchMeme(ctx, id)
	if err != nil {
		if err == errMemeNotFound {
			s.pageNotFound(w, r, id)
			return
		}
		s.serverErrorPage(w, r, err)
		return
	}
	pagePath := web.MemePagePath(meme.Id, meme.Name, meme.Tags)
	meta := s.memeMeta(meme, pagePath)
	memeView := s.memeViewFromPB(meme, "detail", true)
	card := web.MemeCardView{
		Meme:     memeView,
		Variant:  "page",
		Admin:    false,
		Priority: true,
	}
	var recommendations []web.MemeView
	recCtx, recCancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer recCancel()
	recResp, recErr := s.fetchTimelinePage(recCtx, 1, 4, pb.SortOrder_NEWEST, true)
	if recErr != nil {
		s.log.Error("failed to fetch recommendations", "meme_id", id, "error", recErr)
	} else if recResp != nil {
		for _, rec := range recResp.Memes {
			recommendations = append(recommendations, s.memeViewFromPB(rec, "thumb", false))
		}
	}
	data := web.MemePageData{
		BaseData:        s.baseData(r, r.URL.Path, meta),
		Card:            card,
		Recommendations: recommendations,
	}
	s.renderer.ExecutePage(w, http.StatusOK, "meme", data)
}

func (s *Server) NotFoundPage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	s.pageNotFound(w, r, "")
}
