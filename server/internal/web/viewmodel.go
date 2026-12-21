package web

import "html/template"

// BaseData is embedded in every page view model.
type BaseData struct {
	Locale      string
	Dir         string
	Path        string
	Meta        Meta
	Banner      *BannerView
	GAID        string
	FeedbackURL string
	IsDev       bool
	ClientJSON  template.JS
}

type Meta struct {
	Title         string
	Description   string
	OGType        string
	OGURL         string
	OGTitle       string
	OGDescription string
	OGImage       string
	OGImageWidth  int
	OGImageHeight int
	OGImageAlt    string
	Canonical     string
	Robots        string
}

type BannerView struct {
	Text     string
	BgColor  string
	FgColor  string
	Segments []BannerSegment
}

type BannerSegment struct {
	Text string
	Link string
}

// MemeView is the template-facing representation of a meme.
type MemeView struct {
	ID            string       `json:"id"`
	MediaURL      string       `json:"media_url"`
	MediaType     string       `json:"media_type"`
	Name          string       `json:"name"`
	Tags          []string     `json:"tags"`
	Dimensions    []int32      `json:"dimensions"`
	DownloadCount int32        `json:"download_count"`
	ShareCount    int32        `json:"share_count"`
	PageURL       string       `json:"-"`
	ImageURL      string       `json:"-"`
	Picture       *PictureView `json:"-"`
	Extension     string       `json:"-"`
	IsGIF         bool         `json:"-"`
	TagsJSON      string       `json:"-"`
	Badges        []string     `json:"-"`
	EditURL       string       `json:"-"`
	ShareURL      string       `json:"-"`
}

type PictureView struct {
	IsDirect       bool
	Src            string
	SrcsetAVIF     string
	SrcsetWebP     string
	SrcsetFallback string
	Sizes          string
	Width          int
	Height         int
	Alt            string
	Loading        string
	FetchPriority  string
	Class          string
}

type MemeCardView struct {
	Meme     MemeView
	Variant  string // "timeline" or "page"
	Admin    bool
	Priority bool
}

type TimelineView struct {
	Memes      []MemeCardView
	Sort       string
	Page       int
	PageSize   int
	TotalPages int
	HasMore    bool
	Admin      bool
	NoInfinite bool
	Loading    bool
}

type HeroSearchView struct {
	Title             string
	Hero              string
	SearchPlaceholder string
	Query             string
	SearchAction      string
}

type HomePageData struct {
	BaseData
	Hero          HeroSearchView
	Timeline      TimelineView
	TimelineError bool
}

type SearchTagView struct {
	Name    string
	Pressed bool
	URL     string
}

type SearchPageData struct {
	BaseData
	Hero            HeroSearchView
	Query           string
	SearchValue     string
	HasQuery        bool
	SelectedTags    []string
	Tags            []SearchTagView
	Results         TimelineView
	NoMatch         bool
	Error           bool
	Recommendations TimelineView
}

type MemePageData struct {
	BaseData
	Card            MemeCardView
	Recommendations []MemeView
}

type GeneratorPageData struct {
	BaseData
	ImgParam string
}

type AdminPageData struct {
	BaseData
	AdminTimeline TimelineView
}

type ErrorPageData struct {
	BaseData
	Message string
}

type NotFoundPageData struct {
	BaseData
	IsMeme bool
}
