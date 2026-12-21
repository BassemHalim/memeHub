package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	pb "github.com/BassemHalim/memesHub/internal/proto/memeService"
	"github.com/BassemHalim/memesHub/internal/web"
)

func parseFragmentParams(r *http.Request) (page, pageSize int, sort, sortRaw string, order pb.SortOrder, ok bool) {
	q := r.URL.Query()
	page = 1
	if raw := q.Get("page"); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v <= 0 {
			return 0, 0, "", "", 0, false
		}
		page = v
	}
	pageSize = 20
	if raw := q.Get("pageSize"); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v <= 0 {
			return 0, 0, "", "", 0, false
		}
		if v > 100 {
			v = 100
		}
		pageSize = v
	}
	sortRaw = q.Get("sort")
	if sortRaw == "" {
		sortRaw = "most_downloaded"
	}
	order, valid := sortOrderFromParam(sortRaw)
	if !valid {
		return 0, 0, "", "", 0, false
	}
	return page, pageSize, sortName(order), sortRaw, order, true
}

func (s *Server) TimelineFragment(w http.ResponseWriter, r *http.Request) {
	page, pageSize, sort, _, order, ok := parseFragmentParams(r)
	if !ok {
		http.Error(w, "invalid query parameters", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer cancel()
	resp, err := s.fetchTimelinePage(ctx, page, pageSize, order, true)
	if err != nil {
		s.log.Error("failed to fetch timeline fragment", "page", page, "error", err)
		http.Error(w, "failed to fetch memes", http.StatusInternalServerError)
		return
	}
	view := s.timelineView(resp, page, pageSize, order, false, "card", 0, false)
	view.Sort = sort
	view.HasMore = len(view.Memes) > 0 && page < view.TotalPages
	w.Header().Set("Cache-Control", "public, max-age=60")
	s.renderer.ExecuteFragment(w, http.StatusOK, "timeline_fragment", view)
}

func (s *Server) AdminTimelineFragment(w http.ResponseWriter, r *http.Request) {
	page, pageSize, sort, _, order, ok := parseFragmentParams(r)
	if !ok {
		http.Error(w, "invalid query parameters", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer cancel()
	resp, err := s.fetchTimelinePage(ctx, page, pageSize, order, false)
	if err != nil {
		s.log.Error("failed to fetch admin timeline fragment", "page", page, "error", err)
		http.Error(w, "failed to fetch memes", http.StatusInternalServerError)
		return
	}
	view := s.timelineView(resp, page, pageSize, order, true, "card", 0, false)
	view.Sort = sort
	view.Admin = true
	view.HasMore = len(view.Memes) > 0 && page < view.TotalPages
	w.Header().Set("Cache-Control", "no-store")
	s.renderer.ExecuteFragment(w, http.StatusOK, "timeline_fragment", view)
}

func (s *Server) AdminMemeFragment(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	ctx, cancel := context.WithTimeout(r.Context(), pageFetchTimeout)
	defer cancel()
	meme, err := s.fetchMeme(ctx, id)
	if err != nil {
		if errors.Is(err, errMemeNotFound) {
			http.Error(w, "Meme not found", http.StatusNotFound)
			return
		}
		s.log.Error("failed to fetch admin meme fragment", "id", id, "error", err)
		http.Error(w, "failed to fetch meme", http.StatusInternalServerError)
		return
	}
	card := web.MemeCardView{
		Meme:     s.memeViewFromPB(meme, "card", false),
		Variant:  "timeline",
		Admin:    true,
		Priority: false,
	}
	w.Header().Set("Cache-Control", "no-store")
	s.renderer.ExecuteFragment(w, http.StatusOK, "admin_meme_fragment", card)
}
