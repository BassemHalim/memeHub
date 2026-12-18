# Removing Next.js: Server-Rendered Web UI Design

## 1. Overview

### 1.1 Goal

Replace the Next.js 15 App Router application in `client/` with server-rendered HTML served by the Go gateway (`server/`). The gateway already owns the JSON API, admin API, authentication, rate limiting, image serving, and the in-process `MemeService` implementation. This design adds a thin web layer to the gateway:

- Go `html/template` templates compiled into the binary
- Static assets (compiled Tailwind CSS, fonts, images) embedded into the binary
- Small, framework-free ES modules for the interactions that genuinely need JavaScript
- Existing JSON API and image endpoints unchanged
- A self-hosted imgproxy sidecar for responsive/modern-format meme image resizing, with Cloudflare handling edge caching

No Node.js process, React runtime, or Next.js build step remains in production. The build can use the Tailwind standalone CLI to compile CSS; browser scripts are plain ES modules that need no bundler. Production runs the Go gateway plus the imgproxy sidecar; no application-level image cache is added because Cloudflare caches processed image URLs at the edge.

### 1.2 Non-Goals

- No redesign of the UI, routes, or copy.
- No new product features (new sorts, new locales, recommendation algorithm, sitemap).
- No database, gRPC/proto, or JSON API contract changes (except where noted for error classification in section 8.4).
- No move of admin auth away from the existing bearer-token-in-`localStorage` scheme.

### 1.3 Guiding Principles

1. **Parity first.** Every URL, translation, metadata tag, visual style, and interaction in the current client has an explicit counterpart in this design.
2. **Server-render content.** Lists and meme pages are complete in the initial HTML response; crawlers and no-JS visitors can read the site.
3. **Progressive enhancement.** Navigation, search, and meme viewing work as normal HTML; JavaScript adds infinite scroll, downloads/shares, dialogs, generator, and admin controls.
4. **Reuse backend code.** Page handlers call `MemeServiceClient` and shared gateway helpers directly — never HTTP loopback calls to `/api/*`.
5. **One application stack.** One Go Gateway image contains templates, assets, and handlers, deployed alongside a pinned imgproxy sidecar for image resizing; no Node/Next runtime and no application-level image cache.

---

## 2. Current UI Inventory (Baseline)

### 2.1 Routes

Sources: `client/src/app/[locale]/**`, `client/src/app/robots.txt`, `client/next.config.ts`, `client/src/i18n/config.ts`, `client/src/middleware.ts`.

| Route | Rendering today | Key behavior | Metadata |
|---|---|---|---|
| `/` | Client component (`app/[locale]/page.tsx`) | `HeroSearch`; `Timeline` using `useMemes(undefined, 20, "most_downloaded")`; hidden `sr-only` link to `/newest` | Root layout: `Metadata.title`/`description`, `og:type=website`, `og:url=https://qasrelmemez.com`, `og:image=https://qasrelmemez.com/og.png` (1200×630, alt `Qasr El Memez`), canonical `https://qasrelmemez.com` |
| `/search` | Server page (`search/page.tsx`) + client `SearchComponent` | Reads `query`, `tags`; renders `HeroImage` + search UI; client fetches search with pageSize 100; tag toggles update URL; no-match shows 10 recommended memes | Title `Metadata.title + " - " + query` (currently produces `- undefined` if absent), description `Metadata.description`, OG `/search`, canonical `/search?query={encoded}` |
| `/newest` | Client page (`newest/page.tsx`) | `HeroSearch`; `Timeline` using `useMemes(undefined, 20, "newest")` | `robots: noindex, follow`; `alternates.canonical: null` |
| `/meme/{id}` | Server page (`meme/[id]/page.tsx`) | `fetchMeme(id)`; 404 if missing; else `permanentRedirect(memePagePath(meme))` | Meme metadata with canonical `/meme/{id}` |
| `/meme/{id}/{slug}` | Server page (`meme/[id]/[slug]/page.tsx`) | `fetchMeme(id)`; 404 if missing; `MemeCard` page variant + `Recommendations` (newest page 1, size 4); hidden `/newest` link | Title `Metadata.title \| meme.name`; description `Metadata.description \| lowercased tags + name joined " - "`; `og:type=article`; OG URL/canonical `https://qasrelmemez.com` + `memePagePath`; `og:image=getMemeUrl(meme)` |
| `/generator` | Client page (`generator/page.tsx`) + `MemeEditor` | Canvas meme generator; optional `?img=` prefill; metadata from `generatorMetadata` namespace in `generator/layout.tsx` | Title/description `generatorMetadata`, OG `/generator`, canonical `/generator` |
| `/admin` | Client page (`admin/page.tsx`) + `AuthProvider` | Login (Basic → JWT in `localStorage.user`), banner editor, pending approvals, lookup by ID/URL, admin timeline with delete/edit/counts | Root metadata only; `dir="ltr"` content |
| `/en`, `/en/*` | Next redirects (`next.config.ts`) | Removed in target (no locale routing; falls through to 404) | — |
| `/robots.txt` | Static file (`src/app/robots.txt`) | Crawler rules; production nginx also aliases `/data/robots/robots.txt` | — |
| `/api/*`, `/imgs/*` | Rewrites to gateway (Next dev/prod) and nginx direct to gateway in production | Existing REST API and image serving | — |

**Locale reality:** `i18n/config.ts` defines `locales: ["ar"]`, `defaultLocale: "ar"`, `localePrefix: "as-needed"`, no detection/cookie. All pages are Arabic RTL unprefixed. `en.json` exists, and `LanguageSwitch` exists but is not rendered anywhere. `/en` redirects existed in Next.js but are dropped in the target implementation (no locale routing).

**Next.js image config:** `next.config.ts` enables `output: "standalone"`, `htmlLimitedBots: /.*/` (to keep canonical links in body/static metadata), and `images.remotePatterns` for `qasrelmemez.com/imgs/**`, `imgs.qasrelmemez.com/imgs/**`, and dev hosts. In the target design, production remote image resizing is performed by the imgproxy sidecar and served under signed `/_img/*` URLs instead of Next's `/_next/image` optimizer.

### 2.2 Shared Layout (`app/[locale]/layout.tsx`)

- `<html lang="ar" dir="rtl">`, body classes `antialiased flex flex-col min-h-screen` + El Messiri 500 (Arabic/Latin subsets via `next/font/google`).
- Dark theme tokens and `fade-in-scale` animation in `globals.css`; Tailwind 3.4 config in `tailwind.config.ts`.
- `viewport: { interactiveWidget: "resizes-content" }`.
- Wraps children in `NextIntlClientProvider`; renders:
  - `Header` (sticky, `dir="ltr"`, backdrop blur): desktop Create link + Upload button on left; center logo + title; desktop feedback icon on right; mobile feedback icon on left, logo center, title on right; feedback iframe modal; development-only red API host banner; `CreateMeme` dialog.
  - `Banner` fetched server-side from `/api/banner` with 60s revalidation; renders only when `text` is non-empty; splits `http(s)` URLs into safe links; `dir="rtl" lang="ar"`.
  - `<main>` centered container with `pb-[10vh]`.
  - `Footer` (desktop only, `dir="ltr"`, Arabic copy, © 2026 BassemH link).
  - `NavigationDrawer` (mobile-only fixed bottom bar): Home shown on `/search` and `/generator`; Search hidden on `/search`; Create hidden on `/generator`; Upload opens `CreateMeme` dialog.
  - `GoogleAnalytics` via `@next/third-parties/google` using `NEXT_PUBLIC_GOOGLE_ANALYTICS_TAG`.

### 2.3 Components and Interactions

**MemeCard (`components/ui/MemeCard.tsx`)** — client component, variants `timeline` (controls overlay hidden on desktop until hover, toggled by card tap on ≤600px) and `page` (controls always visible).

- Image uses `next/image` with `getMemeUrl` (full `http` URL if stored, else `https://imgs.qasrelmemez.com` + `media_url`), width/height from `dimensions`, alt `ميم | رياكشن | {name}`, GIFs `unoptimized`, priority/eager/fetchPriority passed for first cards.
- Name link → `/search?query={name}`; tags (lowercased, deduped) link → `/search?query={tag}`, display `#tag.replaceAll(" ", "_")`, RTL direction for Arabic-range tags.
- Share: tracks share, GA `meme_share`, copies `https://qasrelmemez.com/meme/{id}` via clipboard, swaps icon for 1.5s.
- Download: tracks download, GA `meme_download`, `fetch` image + blob download named `qasrelmemez_{sanitize(name)}{_sanitize(tags)}.{extension}`; sanitize removes non-Unicode-letter/number/underscore after replacing whitespace with `_`; disables for ~1s after completion.
- Edit link (non-GIF) → `/generator?img={encodeURIComponent(memeURL)}`.
- Engagement tracking (`functions/trackEngagement.ts`, `utils/sessionTracking.ts`): `POST /api/memes/{id}/{action}`, sessionStorage keys `memedb_downloaded_memes` / `memedb_shared_memes`, mark only on `response.ok`, silent errors.

**Timeline (`components/ui/Timeline.tsx`)** — client component.

- `masonic` `Masonry` with `columnWidth={350}`, `columnGutter={10}`, `useInfiniteLoader` (minimumBatchSize 20, threshold 1).
- Loading spinner; admin mode adds Always-visible Delete/Edit buttons and download/share counters, plus `UpdateMeme` dialog.

**useMemes hook (`hooks/useMemes.tsx`)** — client fetching `/api/memes` or `/api/admin/memes` with `page`, `pageSize`, `sort`; module-level cache keyed by `sort_page`; AJV validation of `MemesResponse` (`media_url`, `media_type`, `total_count`, `total_pages` snake_case); stops when `page >= total_pages`.

**Search (`app/[locale]/search/page.tsx`, `components/searchComponent.tsx`)**:

- Hero image (`/hero.png`) with `Home.title` / `Home.hero`; form navigation to `/search?query=`.
- Client `SearchComponent`: fetches `/api/memes/search?query={query + selectedTags joined by space}&pageSize=100`; tag list from returned memes, selected tags from comma-separated `tags` URL param; pressing tag pushes new `/search?query=&tags=`. Tag row overflow handling with mobile chevron buttons shifting `left` by half screen width. No-match message + `Timeline` of `useMemes(undefined, 10)` (default sort `newest`). Error copy "We encountered a problem while looking for your memes". `memes_search` GA event. Input focus uses `scrollInputIntoView` (300ms delay, 16px gap below header, touch only).

**Meme generation (`components/ui/memeEditor/*`)**:

- Canvas width `min(window.innerWidth - 20, 700)` (recomputed on render), height proportional; top/bottom padding each adds 20% of scaled height with white background; click/drag detection uses bounding box with `bold ${fontSize}px El Messiri,El Messiri Fallback` + 10px padding clamped to canvas; draws image, background fill, 2px black stroke + fill text; optional top/bottom padding checkboxes; add text box; per-box text input, font size range 0–60, color and background color pickers with alpha (`react-colorful` + Radix popover); hover dashed amber border overlay; download PNG named `qasrelmemez_{text}.png` or `qasrelmemez.png`; GA `meme_generated` with `text_elements` and optional `source_url`; `?img=` hides upload input and loads remote image with `crossOrigin="anonymous"`; instructions list with `t.rich` `<strong>`.

**Upload/Edit forms (`CreateMemeForm.tsx`, `UpdateMemeForm.tsx`, `app/meme/crud.ts`)**:

- React Hook Form + Zod. Upload fields: name (required), tags (array min 1; default options `فيلم`, `مسلسل`, `مسرحية`, `تمبلت`; async `/api/tags/search` when input ≥3 chars, creatable), image URL (optional valid URL), image file (optional; `< MAX_FILE_SIZE` 3 MiB; `validateImage` MIME + decodable `Image` check); refine requires URL or file. Submit builds `FormData` with `meme` JSON `{name, media_url, mime_type, tags}` and optional `image`; POST `/api/meme`. Success state when response content-type includes `application/json` (shows link to `/meme/{id}` if object has `id`), otherwise pending state with same success dialog copy but no link. Error state shows alert icon + localized error title/description. Dialog resets on close.
- Update form uses `Patch` (`PATCH /api/admin/meme/{id}` with bearer, multipart `meme` JSON `{name, media_url, mime_type, tags}` + optional image; defaults mime `image/jpeg` when no new file).

**Admin (`app/[locale]/admin/page.tsx`, `auth/authProvider.tsx`, `components/ui/adminLogin.tsx`)**:

- AuthProvider reads `localStorage.user` `{token, role}`; login POST `/api/login` with Basic username:password, stores response, reloads; logout removes and reloads.
- Banner editor: GET `/api/banner`, live `Banner` preview, text textarea, bg/text color inputs, Save/Clear `PUT /api/admin/banner` with bearer.
- Pending approvals: `GET /api/admin/memes/pending` (default page 1 size 10 server-side), grid cards with image, name, tags, Approve (`PATCH /api/admin/meme/{id}/approve`), Delete (`confirm` + `DELETE /api/admin/meme/{id}`), refresh after action, alerts on failure; loading/empty states.
- Lookup form: accepts ID or URL (last path segment), `fetchMeme(id)`, shows admin single-item Timeline, alerts "Meme not found".
- Admin timeline: `useMemes(token, 20, "most_downloaded")` against `/api/admin/memes`; edit modal and delete; counts `↓download_count`, `share_count`; search result timeline also admin.
- All admin UI `dir="ltr"`.

**Other client pieces:**

- `Header` feedback modal iframe uses `NEXT_PUBLIC_FEEDBACK_FORM_URL`; GA `open_feedback_form`; upload opens with `open_upload_form`.
- `utils/googleAnalytics.ts`: `window?.gtag("event", action, params)`.
- `utils/memeUrl.ts`: slugify/memePagePath with Jest tests in `utils/memeUrl.test.ts`.
- `functions/fetchMeme.ts` / `fetchMemes.ts`: server-side fetch helpers used by Next server pages; `fetchMemes` caches per page on server and hardcodes sort `newest`.
- `RecommendationCard` links `/meme/{id}/{meme.name}` (unencoded) and shows first 4 tags; `Recommendations` is an async server component using `getTranslations("MemePage")`.
- Unused: `languageSwitch.tsx`, `badge.tsx` used by selector, Radix primitives used only by dialog/popover/select/etc.

### 2.4 Assets, Fonts, Environment

- `client/public/`: `logo.png` (header), `hero.png` (home/search hero), `hero_search.jpeg`, `ali_rabi3.jpg`, `og.png` (OG image). `client/src/app/favicon.ico`.
- Font: Google font `El Messiri`, weight 500, Arabic + Latin subsets, loaded via `next/font/google` (build-time download; runtime self-hosted by Next).
- Env (`client/.env.development` / `.env.production`, CI): `NEXT_PUBLIC_API_HOST` (`https://qasrelmemez.com` in prod, blank/comment in dev), `NEXT_PUBLIC_GOOGLE_ANALYTICS_TAG`, `NEXT_PUBLIC_FEEDBACK_FORM_URL`.
- `client/Dockerfile`: multi-stage Node 20 Alpine build, Next standalone runner, port 3000.
- `client/src/app/globals.css`: Tailwind v3 directives, two `:root` blocks (dark theme tokens override the first), base border/background rules, fade-in-scale keyframes.
- Static production config: nginx `qasrelmemez.com` proxies `/api` and `/imgs` to `memeDB_gateway:8080` and `/` to `nextjs-client:3000`; `robots.txt` alias; `www` redirects to apex.

### 2.5 Next.js Coupling to Remove

| Next feature | Used by | Replacement |
|---|---|---|
| App Router pages/layouts | All routes | Go `net/http` handlers + `html/template` |
| `[locale]` segment + middleware + next-intl | Root layout, pages, metadata, translations | Embedded Arabic messages in Go; unprefixed routes; no `/en` locale routing |
| `generateMetadata` / `metadata` / `viewport` | Layout, search, newest, generator, meme pages | Go metadata view model + base template `<head>` |
| `next/image` | Header, MemeCard, HeroImage, RecommendationCard, imageInput, admin pending | Plain `<img>`/`<picture>` templates; dynamic meme images use signed responsive imgproxy URLs (AVIF/WebP/fallback `srcset`); static assets, GIFs, upload previews, and currently-unoptimized admin pending thumbnails use direct `<img>` URLs |
| `next/link` + i18n `Link` | Cards, header, nav, recs, forms | Standard `<a href>` (full navigation is acceptable and keeps HTML crawlable) |
| `next/navigation` (`useRouter`, `usePathname`, `useSearchParams`, `notFound`, `permanentRedirect`) | Search, nav drawer, generator, meme pages | HTML forms/links; server-side redirect/404; `window.location` / URL parsing in JS |
| `next/font/google` | Root layout + canvas font | Self-hosted woff2 + `@font-face` |
| `@next/third-parties/google` | Root layout | Standard gtag snippet in base template |
| `next.config.ts` `rewrites` | `/api`, `/imgs` | Same-origin gateway routes (no proxy needed) |
| `next.config.ts` `redirects` | `/en`, `/en/*` | Dropped; no locale endpoints |
| `next.config.ts` `images.remotePatterns` | Image optimization | imgproxy `IMGPROXY_ALLOWED_SOURCES` allowlist for configured image hosts; template falls back to direct `<img>` for unconfigured sources; direct http(s) URL scheme validation preserved |
| `next/dynamic` | Masonry | No `ssr:false` need; CSS columns |
| `masonic`, `react`, Radix, `react-hook-form`, `zod`, `ajv`, `cmdk`, `react-colorful`, `lucide-react`, `embla-carousel-react` | Components | Server templates + vanilla ES modules + inline SVG |

### 2.6 Current Quirks and Known Issues to Account For

These are baseline behaviors (some are bugs); the design either preserves intentional behavior or fixes safely:

1. `GetTimelineMemes` returns gRPC `OutOfRange` when empty; the JSON handler turns that into HTTP 500. The HTML page must render an empty timeline successfully.
2. `GetMeme` maps `sql.ErrNoRows` to a generic internal error; Next's `fetchMeme` returns `null` on JSON parse failure, causing a 404 page. The HTML handler should cleanly distinguish invalid/missing (404) from infrastructure errors (500).
3. Recommendations currently fetch newest page 1 with page size 4; the "random page" expression is `Math.floor(Math.random() * 1) + 1` (always 1).
4. `SearchComponent`'s initial `selectedTags` for empty `tags` is `[""]`, which adds a trailing space to the combined query; server search tolerates it. The server renderer should drop empty tag entries.
5. Search metadata title renders `- undefined` when `query` is missing; server-rendered metadata should omit the suffix.
6. `client/src/app/meme/crud.ts` `Delete` uses a relative `/api/admin/...` URL while `Patch` and `fetchMeme` use `NEXT_PUBLIC_API_HOST`; in production these are the same origin. Server-rendered scripts should use relative URLs.
7. `en.json` and `LanguageSwitch` are inactive. Do not wire them up during migration.
8. `Banner` from `/api/banner` is fetched with 60s revalidation; reading the file directly per request makes admin changes visible immediately (acceptable improvement per Requirement 9.10).
9. `Header` shows the API host debug banner only when `NODE_ENV === "development"`.
10. Tailwind config content paths only scan `client/src`; the new pipeline must scan Go templates and browser scripts that contain class names.

---

## 3. Target Architecture

```
                    ┌──────────────────────────────────────────────────┐
 Browser (ar, RTL)  │ Cloudflare (edge cache for signed /_img/* URLs)  │
                    └──────────────────────┬───────────────────────────┘
                                           ▼
                         ┌──────────────────────────────────────────┐
                         │              nginx reverse proxy         │
  ├─ GET /, /search ... ─┼─► location /        ──► gateway:8080     │
  ├─ GET /api/*        ──┼─► location /api     ──► gateway:8080     │
  ├─ GET /imgs/*       ──┼─► location /imgs    ──► gateway:8080     │
  └─ GET /static/*     ──┼─► location /        ──► gateway:8080     │
                         └──────────────────────────────────────────┘
                                           │
                                           ▼
                      ┌────────────────────────────────────────────┐
                      │   Go Gateway (`cmd/memesHub`)              │
                      │                                            │
                      │  mainRouter                                │
                      │   ├─ /api/*   existing JSON handlers       │
                      │   ├─ /imgs/*  existing file server         │
                      │   ├─ /_img/*  signed image reverse proxy ──┼──┐
                      │   ├─ /partials/* HTML fragments            │  │
                      │   └─ /*        web routes (new)            │  │
                      │        ├─ internal/server/pages.go         │  │
                      │        ├─ internal/web/renderer.go         │  │
                      │        ├─ embed: templates, static, i18n   │  │
                      │        └─ shared service helpers + cache   │  │
                      └───────────────┬────────────────────────────┘  │
                                      │ gRPC / in-process             │
                                      ▼                               ▼
                      ┌────────────────────────────┐   ┌─────────────────────────────┐
                      │ MemeService (existing) +   │   │ imgproxy sidecar (internal  │
                      │ PostgreSQL + R2            │◄──┤ only); fetches originals    │
                      │                            │   │ from imgs.qasrelmemez.com   │
                      └────────────────────────────┘   └─────────────────────────────┘
```

Key points:

- The browser loads HTML, `/static/*` assets, and calls relative `/api/*` endpoints for interactions. No `NEXT_PUBLIC_API_HOST` is needed.
- Page handlers use the existing `Server.memeService` client interface and shared cache (`patrickmn/go-cache`) directly.
- `/api` and `/imgs` behavior and nginx routing stay unchanged; `/` upstream changes from `nextjs-client:3000` to `memeDB_gateway:8080`.
- `/_img/*` signed URLs are same-origin through the Gateway, which reverse-proxies them to the internal imgproxy sidecar. imgproxy fetches originals from the public R2/image host and returns long-lived cache headers; Cloudflare caches the processed responses at the edge. No Gateway/Redis/disk image cache is added.
- Production runs two containers: the Gateway (`backend`) and the internal imgproxy sidecar; no Next.js/Node.js runtime or `client` container remains.

---

## 4. Technology Decisions

| Concern | Decision | Rationale / Alternatives |
|---|---|---|
| HTML rendering | Go standard library `html/template` with embedded template files | No Node build, contextual auto-escaping, zero runtime deps. Alternatives: `templ` (good, but adds codegen tool), `quicktemplate` (less standard escaping), keeping React SSR (does not meet goal). |
| Routing | Standard `http.ServeMux` in `mainRouter` (Go 1.22+ method/path patterns) | Already used in `cmd/memesHub`. |
| CSS | Tailwind CSS 3.4 standalone CLI compiled in build to `internal/web/static/css/app.css`; checked/embedded at `go build` time | Reuses existing Tailwind config/tokens/classes; no Node needed at runtime. |
| Browser JS | Plain ES2020 modules in `internal/web/scripts/*.js` (or `web/src/scripts` compiled not needed), embedded and served from `/static/js/*.js` | Small feature set, modern browser support already required (`\p{L}` regex, `navigator.clipboard`, CSS `columns`). No bundler/TS required; if complexity grows, esbuild binary could be added later. |
| Templates data | Typed Go view models; `template.HTML` avoided except fixed translation emphasis rendering helper | Prevents XSS; keeps logic in Go. |
| i18n | Embedded `internal/web/i18n/ar.json` loaded into Go maps; `T(namespace,key)` helper; JS receives needed strings via `data-*` or JSON script tag | Matches `next-intl` key structure; Arabic only. |
| Fonts | Self-host `El Messiri` 500 woff2 (Arabic + Latin subsets) in `/static/fonts/` with `@font-face` | No Google network dependency; canvas font matches DOM font. |
| Icons | Inline SVG partials/helpers copied from Lucide icons used by client | No React dependency; same visuals. |
| State sharing with JS | `data-*` attributes on DOM elements + `<template>` elements in HTML + JSON in `<script type="application/json">` for larger data | Avoids duplicate templates and keeps server escaping safe. |
| Image optimization | imgproxy OSS sidecar (pinned `ghcr.io/imgproxy/imgproxy:v4.0.27`, libvips-based) behind Gateway `/_img/*`; Go helper generates signed, deterministic URLs for width/format presets; templates emit `<picture>`/`srcset` with AVIF, WebP, and fallback-format sources; GIFs bypass the proxy; static assets/upload previews/admin pending thumbnails stay direct `<img>` | Preserves Next/image-style resizing and modern formats without Node; active Apache-2.0 project, built-in signing/security controls. Alternatives considered: imaginary (stale release, no AVIF), thumbor (heavier Python stack), wsrv/images (more components), Flyimg (PHP/AGPL), custom govips/bimg or ffmpeg (more code/ops to own). Pro features not needed. |
| Image caching | Cloudflare edge cache for `/_img/*`; imgproxy returns long-lived cache headers; no application-level cache; explicit format URLs to avoid `Accept`-based cache variation | User confirmed Cloudflare handles caching. imgproxy OSS has no built-in cache; deterministic immutable URLs and explicit AVIF/WebP/fallback sources keep Cloudflare cache keys simple. No Redis/disk cache or gateway resizer. |
| Localization routing | Arabic unprefixed at `/`; no `/en` or `/en/*` endpoints/redirects; no locale switcher | User decision: no locale routing is needed. |

---

## 5. Server Package Layout

New and changed files under `server/`:

```
server/
├── cmd/memesHub/memesHub.go          # add web routes, fragments, static, redirects, /_img proxy
├── internal/
│   ├── config/config.go              # add PublicBaseURL, GoogleAnalyticsTag, FeedbackFormURL, AppEnv, imgproxy config
│   ├── server/
│   │   ├── server.go                 # existing JSON handlers; extract shared fetch helpers
│   │   ├── pages.go                  # HTML page handlers (home, search, meme, generator, admin, 404)
│   │   ├── fragments.go              # HTML timeline fragment handlers
│   │   ├── page_helpers.go           # view-model builders, slug/meme URL helpers, metadata builders
│   │   ├── image_proxy.go            # reverse proxy /_img/* to internal imgproxy; error/stream handling
│   │   ├── banner.go                 # expose readBanner()/writeBanner() reused by pages
│   │   └── ...
│   └── web/
│       ├── renderer.go               # embed FS, template set parsing, Execute helpers, asset hash funcs
│       ├── image.go                  # imgproxy URL signer, source allowlist, width presets, PictureView builder
│       ├── i18n/i18n.go              # load embedded ar.json; T helper
│       ├── i18n/ar.json              # moved from client/localization/ar.json
│       ├── i18n/en.json              # optional archive copy (inactive)
│       ├── viewmodel.go              # BaseData, Meta, MemeView, PictureView, page view models, BannerSegment
│       ├── templates/
│       │   ├── layouts/base.html
│       │   ├── partials/{head,header,footer,navigation,banner,meme_card,meme_picture,recommendation_card,icons,dialogs,upload_form,edit_form,not_found}.html
│       │   └── pages/{home,newest,search,meme,generator,admin,not_found,redirect}.html
│       ├── static/
│       │   ├── css/app.css           # built output (embedded)
│       │   ├── js/{core,timeline,card,upload,search,generator,admin,feedback,scroll,analytics}.js
│       │   ├── fonts/elmessiri-*.woff2
│       │   └── public/{logo.png,hero.png,hero_search.jpeg,ali_rabi3.jpg,og.png,favicon.ico}
│       └── assets/robots.txt
└── web-src/
    ├── tailwind.config.js            # copied/adapted from client/tailwind.config.ts
    └── styles/input.css              # copied from client/src/app/globals.css
```

`web-src` is only build input; `internal/web/static/css/app.css` is generated before `go build` (or committed and verified by a build check; see section 10). Keep the CSS variables from the **second** `:root` block in `globals.css` (the dark palette) as the effective tokens; remove the duplicate first block for clarity without changing computed values.

---

## 6. Routing and Handlers

Register in `cmd/memesHub/memesHub.go` on `mainRouter` (or a dedicated web mux mounted at `/` after `/api/` and `/imgs/`), preserving existing API routes.

| Method & pattern | Auth | Handler (new) | Response |
|---|---|---|---|
| `GET /{$}` | none | `gateway.HomePage` | Home page HTML |
| `GET /newest` | none | `gateway.NewestPage` | Newest page HTML |
| `GET /search` | none | `gateway.SearchPage` | Search page HTML |
| `GET /meme/{id}` | none | `gateway.MemeRedirect` | Validate UUID + fetch; 404 page or 308 to slug path |
| `GET /meme/{id}/{slug}` | none | `gateway.MemePage` | Meme detail HTML or 404 |
| `GET /generator` | none | `gateway.GeneratorPage` | Generator HTML |
| `GET /admin` | client-side token | `gateway.AdminPage` | Admin shell/login HTML |
| `GET /partials/memes` | none | `gateway.TimelineFragment` | HTML fragment; query `page`, `pageSize`, `sort` |
| `GET /partials/admin/memes` | Bearer JWT (`middleware.Auth`) | `gateway.AdminTimelineFragment` | HTML fragment with admin controls |
| `GET /_img/{path...}` | signed URL verified by imgproxy | `gateway.ImageProxy` | reverse proxy to internal `imgproxy:8080/_img/{path...}`; streamed image/error response |
| `GET /static/{path...}` | none | static file server over embedded FS | CSS/JS/fonts; immutable cache |
| `GET /robots.txt` | none | embedded text handler | `text/plain` |
| `GET /favicon.ico`, `GET /logo.png`, `GET /hero.png`, `GET /og.png`, `GET /hero_search.jpeg`, `GET /ali_rabi3.jpg` | none | embedded public asset handler | image bytes |
| fallback `/` | none | `gateway.NotFoundPage` | 404 HTML |

Notes:

- `http.ServeMux` returns 405 automatically for patterns registered with `GET` when other methods hit them.
- `/en` and `/en/{rest...}` are intentionally not registered and fall through to the 404 page (no locale routing).
- `MemeRedirect`: UUID validate (`uuid.Validate` like `GetMeme`); fetch meme; if invalid/missing render 404 (status 404); else compute `MemePagePath(meme)` and 308 redirect. Query string is not preserved, matching Next `permanentRedirect(dest)`.
- 404 page uses `not_found.html` and returns HTTP 404; `not-found.tsx` copy is English, preserve exact text.
- Existing `middleware.CORS`, `GzipMiddleware`, `Cache` wrappers: add gzip for HTML responses/fragments (respect `Accept-Encoding`; do not set headers on errors incorrectly), and cache headers for static assets. Avoid gzip double-compression on API routes and never gzip `/_img/*` image responses; the image reverse proxy must stream bodies and preserve imgproxy status/content-type/cache headers, with a sane timeout and error logging.

---

## 7. Template and Renderer Design

### 7.1 Renderer

`internal/web/renderer.go`:

- `//go:embed templates static i18n assets` exposes an `embed.FS`.
- At startup, build one `*template.Template` per page:
  - parse shared funcs (`t`, `asset`, `memeURL`, `memePagePath`, `formatCount`, `jsonAttr`, `dict`, etc.), then parse `layouts/base.html`, required partials, and the page file, which defines `{{define "content"}}`.
  - `layout/base.html` defines the full document (`{{define "base"}}`) and calls `{{template "content" .}}`; renderer executes the page's `base` template.
- `ExecutePage(w, status, pageName, data)` buffers output into a `bytes.Buffer` first, sets `Content-Type` and status, logs errors; on template error returns a safe 500 page.
- Template escaping is default. Helpers:
  - `t .Ns .Key` / method calls on view model: returns translated string; missing key logs and returns empty/fallback as current.
  - `asset "css/app.css"` returns `/static/css/app.css?v={sha256[:8]}` computed at startup from embedded bytes.
  - `memeURL` port of `getMemeUrl` (http prefix check).
  - `memePagePath` port of `client/src/utils/memeUrl.ts` (Go implementation tested with all Jest cases).
  - `safeImageURL` accepts relative `/...` or `http(s)://` only, rejecting `javascript:`/`data:`.
  - `memePicture` builds a `PictureView` using `internal/web/image.go`: for allowed `http(s)` sources it generates deterministic signed imgproxy URLs under `/_img/<signature>/w:<width>/f:<format>/<base64url-raw-source>.<format>` for each requested width and format (verified against imgproxy's documented signing vector); for GIFs or hosts outside the configured allowlist it returns a direct-image view using the original URL. `image.go` implements imgproxy URL signing (HMAC-SHA256 using hex-decoded `IMGPROXY_KEY`/`IMGPROXY_SALT`, URL-safe base64 signature, imgproxy's path signing convention) and is unit-tested against known vectors plus an integration check with the sidecar. It uses explicit format extensions (AVIF/WebP/fallback) and does not enable `IMGPROXY_AUTO_AVIF`/`IMGPROXY_AUTO_WEBP`, keeping Cloudflare cache keys simple via distinct URLs. Presets (design values, tune after visual comparison): timeline card widths `[350, 700, 1050]`, detail widths `[400, 800, 1200, 1600]`, recommendation thumbnail widths `[120, 240]`; fallback format matches the source (JPEG/PNG). Widths are capped at source width when dimensions are known, and source URLs are immutable UUID filenames so URLs stay cacheable.
  - Banner rendering: pre-split text in Go into `[]BannerSegment{Text string; Link string}` using the same `(https?://[^\s]+)` regex; template loops segments and only emits `<a>` when `Link` is non-empty. No `template.HTML` needed.
  - Rich translation strings (`memeGenerator.step-1..3` contain `<strong>...</strong>`): implement a fixed helper `richStep` that splits on `<strong>...</strong>` from trusted embedded i18n strings only, escaping the text parts, or store structured JSON (`{strong, text}`) in the i18n file. Do not feed user data into this helper.

### 7.2 View Models

`BaseData` fields (embedded in every page model):

```go
type BaseData struct {
    Locale     string            // "ar"
    Dir        string            // "rtl"
    Path       string            // current path for nav active/conditional links
    Meta       Meta
    Banner     *BannerView
    Strings    *i18n.Messages    // or namespace maps
    GAID       string
    FeedbackURL string
    IsDev      bool
}
type Meta struct {
    Title, Description string
    OGType, OGURL, OGTitle, OGDescription, OGImage string
    OGImageWidth, OGImageHeight int
    OGImageAlt string
    Canonical  string // empty means omit link
    Robots     string // e.g. "noindex, follow" for /newest
}
type MemeView struct { // JSON tags match API snake_case for embedded script data
    ID string `json:"id"`
    MediaURL string `json:"media_url"`
    MediaType string `json:"media_type"`
    Name string `json:"name"`
    Tags []string `json:"tags"`
    Dimensions []int32 `json:"dimensions"`
    DownloadCount int32 `json:"download_count"`
    ShareCount int32 `json:"share_count"`
    PageURL string `json:"-"`        // memePagePath
    ImageURL string `json:"-"`       // original getMemeUrl value (download/share/edit/OG/generator)
    Picture *PictureView `json:"-"`  // populated per page/card preset for display
    Extension string `json:"-"`
    IsGIF bool `json:"-"`
    TagsJSON string `json:"-"`       // safe attr if needed
}
type PictureView struct {
    IsDirect bool   // true for GIFs, unallowed/missing sources, or disabled proxy
    Src string
    SrcsetAVIF string
    SrcsetWebP string
    SrcsetFallback string
    Sizes string
    Width, Height int
    Alt string
    Loading string      // "eager" for priority cards, otherwise "lazy"
    FetchPriority string // "high" for priority cards, otherwise "auto"
}
```

- `TimelineView` has `Memes []MemeView`, `Sort string`, `Page int`, `PageSize int`, `TotalPages int`, `HasMore bool`, `Admin bool`, `Loading` initial false.
- `base.html` includes `partials/head.html` rendering title/description/OG/canonical/robots/viewport/favicon/GA. Meta fields are `html/template`-escaped; canonical/OG URL values are validated absolute URLs.
- Pass JSON to JS safely using:
  ```html
  <script type="application/json" id="config">{{.JSONConfig}}</script>
  ```
  where `JSONConfig` is `template.JS` only for `json.Marshal` output with `SetEscapeHTML(true)` (Go escapes `<`, `>`, `&`), or simpler `data-*` attributes. Never interpolate user text into inline `<script>` unescaped.

### 7.3 Shell Templates

- `layouts/base.html`: `<html lang="ar" dir="rtl">`, `<head>` (meta partial, preload font, CSS with `asset`, optional GA gtag snippet), `<body class="antialiased flex flex-col min-h-screen">`, `header`, optional `banner`, `<main class="grow flex flex-col items-center justify-center w-full pb-[10vh]">{{template "content" .}}</main>`, `footer`, mobile `navigation`, shared `<dialog>` upload and feedback modals, module scripts.
- Header layout classes mirror `Header.tsx` (`sticky top-0 ... bg-[#060c18]/80`, `dir="ltr"`), buttons `data-open-upload`, links `/generator`, `/`, feedback button `data-open-feedback` only when `FeedbackURL` non-empty, `<dialog id="feedback-dialog">` containing iframe with empty/placeholder src set on open (or hidden iframe wrapper approach equivalent).
- `Banner`: `<div class="w-full px-4 py-2 text-center text-sm font-medium" style="background-color:...;color:...;" dir="rtl" lang="ar">` segments.
- Bottom navigation: fixed classes mirror `bottomNavigationDrawer.tsx`; server computes link visibility from `BaseData.Path` (`strings.HasPrefix`).
- Footer: copied classes/content.
- Upload dialog markup is always in the shell (needed from header and mobile nav); JS opens via `dialog.showModal()` or custom overlay matching Dialog styling. For no-JS unsupported upload is acceptable.
- `partials/meme_card.html` is shared by timeline/search/recommendations/admin, parameterized via a wrapper struct (`MemeCardView{Meme MemeView; Variant string; Admin bool; Priority bool}`). Use `{{template "meme_card" .}}`.
- `partials/meme_picture.html` renders `.Picture`: when `IsDirect` it emits a plain `<img>` with original `src`; otherwise `<picture>` with AVIF/WebP `<source srcset>` + fallback `<img srcset>` (using `memePicture` presets), `sizes`, `width`/`height` from stored dimensions, escaped alt `ميم | رياكشن | {name}`, `loading`, `fetchpriority`, and `decoding="async"`. Priority cards use eager/high, later cards lazy/auto. `RecommendationCard` uses the thumbnail preset (120/240); timeline cards use card widths; detail page uses detail widths. Admin pending thumbnails and upload previews remain plain `<img>` with the original/blob URL, matching current `unoptimized`/local-preview behavior.
- `partials/timeline.html`: wrapper `<section class="container mx-auto py-4 px-4 grow-2"><div class="timeline-masonry" data-timeline data-sort="..." data-page="..." data-page-size="..." data-total-pages="..." data-admin="false"> ... cards ... </div><div data-timeline-sentinel>`; `columns` CSS provides masonry. Loading spinner element; error/retry message controlled by JS.

### 7.4 Styling

- Copy `globals.css` Tailwind v3 base + effective dark `:root` tokens, base layer, `@keyframes fade-in-scale`, `.animate-fade-in-scale`.
- Copy/adapt `tailwind.config.ts` to `web-src/tailwind.config.js` with content globs:
  - `../internal/web/templates/**/*.html`
  - `../internal/web/scripts/**/*.js`
  - plus local source CSS if needed.
  - same color tokens, borderRadius, `tailwindcss-animate` or replace the one animation class with plain CSS (only `animate-fade-in-scale` and `animate-in` from radix/cmdk exist; search scripts/templates for `animate-in`/`animate-out`/`data-[state]` classes and either include plugin or replace with CSS). Keep plugin if using Tailwind CLI build pipeline.
- Masonry: `.timeline-masonry { column-width: 350px; column-gap: 10px; } .timeline-item { break-inside: avoid; margin-bottom: 10px; }` matches `columnWidth=350`, `columnGutter=10`; single column on narrow screens naturally via `column-width`. (Tradeoff: column-major DOM/screen ordering vs masonic row-major placement; visual density is equivalent. If order preservation is later required, add a small JS masonry layout using absolute positioning; out of scope for parity.)
- Add explicit CSS for `<dialog>` backdrop/panel to match Radix Dialog styling (dark `#060c18` panel, rounded-xl, border white/10, overlay `bg-black/60 backdrop-blur-sm`), buttons/inputs/card styles matching existing shadcn-derived classes. Reuse existing Tailwind utility strings from components in templates; only a small amount of component CSS is needed.
- Fonts: `@font-face { font-family: "El Messiri"; font-weight: 500; font-style: normal; font-display: swap; src: url("/static/fonts/el-messiri-500-arabic.woff2") format("woff2"); unicode-range: U+0600-06FF,... }` and Latin subset; body class `font-[El_Messiri]` or `font-sans` configured with fontFamily `{ sans: ["El Messiri", "sans-serif"] }`. Also canvas uses `bold ${fontSize}px El Messiri, sans-serif`.

---

## 8. Page Data Flows

All page handlers share helper functions extracted from existing handlers so JSON and HTML stay consistent. Suggested shared helpers in `internal/server`:

- `fetchTimeline(ctx, page, pageSize, sortOrder)` — calls `memeService.GetTimelineMemes`; for pages, treats `codes.OutOfRange` as empty result; used by `GetTimeline` JSON and page handlers. Use cache key including page, pageSize, sort; existing JSON handler behavior unchanged.
- `fetchMeme(ctx, id)` — validates UUID, calls `memeService.GetMeme`; maps `codes.NotFound`/`sql.ErrNoRows` to a sentinel `errMemeNotFound`.
- `fetchSearch(ctx, query, page, pageSize)` — calls `SearchMemes`.
- `fetchTags(ctx, query, limit)` — calls `SearchTags`.
- `memeViewFromPB(*pb.MemeResponse)` — converts proto to `web.MemeView` with derived URL/extension/flags.
- `sortOrderFromParam(sort)` — existing switch mapping; HTML handlers use defaults per page.

### 8.1 Home (`/`)

- Context timeout as existing (1s gRPC in existing code; HTML can use similar or slightly larger e.g. 2s to avoid flaky page loads; keep existing JSON timeouts).
- Fetch timeline page 1, pageSize 20, `MOST_DOWNLOADED`.
- Build meta from root metadata; banner from `readBanner()`; base data.
- Render `home.html`: `{{template "hero_search"}}`, hidden `<a href="/newest" class="sr-only" aria-label="View newest memes">Newest Memes</a>`, timeline partial with first page.
- If fetch fails (infrastructure error): log, render page with empty timeline and non-blocking error/empty state (or 500? Prefer 200 shell with error message; requirement says handle empty; for actual backend failure show error message in timeline area and empty cards). Requirement 14.5 says no loopback. Set `HasMore=false` on error.

### 8.2 Newest (`/newest`)

- Same as home with pageSize 20, `NEWEST`, meta robots `noindex, follow`, no canonical (`Canonical: ""`).
- Meta title/description same root metadata (current layout metadata applies).

### 8.3 Search (`/search`)

- Parse `query := r.URL.Query().Get("query")`; parse `tags` by splitting on `,`, trimming, dropping empties.
- Meta: if query non-empty title `Metadata.title - query`, else `Metadata.title`; description; OG URL `/search`; canonical `https://qasrelmemez.com/search` + `?query=` + `url.QueryEscape(query)` if query present.
- If query empty: no fetch, `NoMatch=false`, `Error=false`, empty results; render hero with `Home.title`/`Home.hero`, form with value empty, tag list empty, empty results area.
- If query present:
  - combinedQuery := strings.TrimSpace(strings.Join(append([]string{query}, tags...), " "))
  - call SearchMemes page 1 pageSize 100.
  - On error: `Error=true`, message existing English string, no no-match; log.
  - On success with `len(memes)==0`: `NoMatch=true`; fetch recommendations timeline page 1 pageSize 10, `NEWEST`; render no-match message, "you might like", recommendations timeline.
  - On success: convert memes; collect unique tags from results in first-seen order (current code builds from results; note component's initial sort of empty list is irrelevant), mark pressed if selectedTags contains; render results timeline without infinite scroll; tag row with toggle links. Each tag toggle URL: compute new pressed set (toggle clicked tag), build `/search?query={url.QueryEscape(query)}&tags={url.QueryEscape(strings.Join(pressed,","))}` (omit tags param when empty) matching current `router.push` behavior.
  - Results timeline includes `data-search-page` so JS can fire `memes_search` event on load when query present (or inline `data-analytics-query` attribute on container; JS reads without unsafe inline script).
- Include mobile overflow arrow buttons only if tag row overflows; JS `search.js` measures `scrollWidth > window.innerWidth`, toggles visibility, and arrow clicks adjust `left` by half screen width with same clamps as existing code. Alternatively implement horizontal scroll with arrows scrolling `scrollLeft`; preserve appearance and touch usability.
- Search input: `id="searchBar"`, `name="query"`, value escaped attribute with current query, `placeholder` from `search.meme-search`, required, `onfocus` scroll behavior via JS event listener.
- Error/no-match copy preserved from `search`, "you might like" and `MemePage.recommendations`/`MemePage` keys; note existing search error English string hardcoded.

### 8.4 Meme Detail (`/meme/{id}`, `/meme/{id}/{slug}`)

- `MemePage`:
  - UUID validate; call `fetchMeme`; if not found/invalid → 404 page with status 404 and fallback metadata.
  - Fetch recommendations: timeline page 1, pageSize 4, `NEWEST`. If recommendation fetch fails, render page without recommendations (log error); don't fail the meme page.
  - Build meta: tags set lowercased + name lowercased (Go map preserves case-insensitive dedupe); description `Metadata.description + " | " + strings.Join(uniqueTags, " - ")`; title `Metadata.title + " | " + meme.Name`; `OGType="article"`; `OGURL=Canonical=PublicBaseURL + MemePagePath(meme)`; image `MemeImageURL(meme)`; OG image alt/name.
  - Render `meme.html`: hidden `/newest` link, wrapper `max-w-full w-[800px] flex flex-col grow p-4`, card page variant (detail-width signed imgproxy picture for non-GIF; direct original for GIF), recommendations section (heading `MemePage.recommendations`, grid of 2 columns `sm:grid-cols-2`, RecommendationCard partial: thumbnail preset image 120×120, name, first 4 tags prefixed `#`, link to `MemePagePath`). `og:image` remains the original `MemeImageURL(meme)`, never an imgproxy variant.
  - Error mapping: update `MemeService.GetMeme` to return `codes.NotFound` when `sql.ErrNoRows` (and gateway `GetMeme` JSON handler can map NotFound to 404; status change is a safe correction, response shape unchanged). If other error → 500 error page or 404? Requirement says 6.3 metadata fallback/404 if cannot be fetched; infrastructure errors should return 500 with error page; for simplicity, any `GetMeme` failure on HTML page renders 404 only for not-found/invalid, 500 otherwise. Log details. (Tests cover both.)

### 8.5 Generator (`/generator`)

- Meta from `generatorMetadata` namespace (`generatorMetadata.title`, `generatorMetadata.description`); OG website `/generator`, image `/og.png`, canonical `PublicBaseURL/generator`.
- Render `generator.html` with title, subtitle, instructions (`memeGenerator` namespace; structured rich steps), controls card, canvas, `data-i18n` JSON or data attributes for strings needed by JS (`text-placeholder`, `download`, `image`, `add-text`, `top-padding`, `bottom-padding`, plus color labels); script module `/static/js/generator.js`.
- Server does not read `?img` beyond passing optional query value to data attribute or letting JS parse `URLSearchParams` (JS should parse location.search for `img`; either works; template can also set `data-img`).
- Admin edit links and MemeCard edit links point to `/generator?img=...`; generator page handles remote CORS image load as today.

### 8.6 Admin (`/admin`)

- SSR shell + login markup and hidden/dynamic admin container; initial state rendered as login form (because server cannot see localStorage token). Static structure includes:
  - login section (`data-admin-login`), admin panel container (`data-admin-panel`, hidden initially): header/title/Logout, banner editor, pending approvals container, lookup form, admin timeline container.
  - `<template id="pending-card-template">` and `<template id="admin-meme-card-template">` if needed for JS rendering, or use fragment endpoints for admin timeline and DOM APIs for pending cards. Use DOM APIs (`createElement`, `textContent`) for pending/search results to avoid HTML injection and keep server simpler; or add `/partials/admin/pending` fragment. Design preference: render pending cards via a small JS `renderPendingCard` using `textContent` and safe attributes. Pending thumbnails use the original image URL directly (matching current `unoptimized` behavior and avoiding client-side URL signing).
  - Admin timeline uses `GET /partials/admin/memes?page=&pageSize=20&sort=most_downloaded` with `Authorization: Bearer ...`; server returns timeline fragment with admin controls, ensuring template output is escaped and non-GIF card images use signed imgproxy URLs. This requires `auth.js`/fetch helper adds token.
- `admin.js` initializes:
  - Parse `localStorage.user`; if `role === "admin"` and token present → show panel, load banner/pending/timeline; else show login.
  - Login: fetch `/api/login` with Basic `btoa(user+":"+pass)`; on ok store response `{token, role}` and reload (or show panel); on fail show `Invalid username or password`; empty fields no-op.
  - Logout: remove `user`, `location.reload()`.
  - Banner load/save/clear as Requirement 9.4; preview uses same banner DOM rendering as server (client-side escape text via `textContent` and linkify URLs; can reuse small renderer).
  - Pending/approve/delete/lookup/timeline actions with `confirm`/`alert` behavior; after delete/approve refresh pending; after edit success close dialog/reload timeline fragment; errors alert or show inline; 401 → clear? Requirement 9.8 fail safely toward login state: on 401 show login/hide panel.
  - Edit dialog shared with public upload dialog markup but pre-populated; submit PATCH; on success close and refresh admin timeline.
  - `dir="ltr"` on admin content container; `AuthProvider` concept replaced by plain JS state.

---

## 9. Browser Scripts Design

All scripts are ES modules loaded via `<script type="module" src="/static/js/...">` in the base layout (or page-specific scripts; base script `app.js` imports/initializes modules based on DOM presence). Use event delegation and `data-*` hooks; no inline event handlers; no `innerHTML` with API/user strings (use `textContent`/DOM creation or server-rendered HTML).

### 9.1 `core.js` / `analytics.js` / `scroll.js`

- `sendEvent(action, params)` checks `window.gtag` exists before calling (fixes current unguarded `window?.gtag`).
- `trackEngagement(id, action)` port of `functions/trackEngagement.ts`: session keys, `sessionStorage` availability test, JSON parse try/catch, quota handling, `fetch('/api/memes/${id}/${action}', {method:'POST', headers:{'Content-Type':'application/json'}})`, now same-origin relative URL; mark only if `response.ok`; `console.warn` on failures.
- `memePagePath(meme)` helper for client-side links (e.g., share uses fixed `https://qasrelmemez.com/meme/${id}` as today; admin edit uses `/meme/${id}` links).
- `sanitizeFilenamePart(s)` regex `/[^\p{L}\p{N}_]/gu` after trim/whitespace replace.
- `initScrollInputIntoView()`: on focus of search inputs (`[data-scroll-on-focus]`), if `navigator.maxTouchPoints`, `setTimeout(300)` compute header rect bottom + 16 and `window.scrollBy({top: delta, behavior:'smooth'})`.
- `feedback.js`: open/close feedback dialog; set iframe src to data attribute on first open; send `open_feedback_form`; close on backdrop/close button/ESC (native `<dialog>` supports ESC).
- GA loader snippet rendered only if `GAID` non-empty in head:
  ```html
  <script async src="https://www.googletagmanager.com/gtag/js?id={{.GAID}}"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    window.gtag = gtag;
    gtag('js', new Date());
    gtag('config', '{{.GAID}}');
  </script>
  ```
  `GAID` validated/escaped (config env; template escape).

### 9.2 `timeline.js`

- Finds `[data-timeline]` wrappers and their sentinel/loading/error elements.
- State from `data-page` (current page), `data-total-pages`, `data-page-size`, `data-sort`, `data-admin`; next page = current+1.
- Observes sentinel with `IntersectionObserver` (rootMargin near bottom / threshold) plus initial check; guards `loading`, `hasMore`, `error` to avoid duplicate/looping requests; lastLoadedIndex pattern not needed with observer guard.
- `loadNext()`: fetch `/partials/memes` (public) or `/partials/admin/memes` (admin, Authorization header) with query params; expect HTML fragment; parse with `DOMParser` (`text/html`), extract `.timeline-item` nodes into fragment/documentFragment; append to `[data-timeline]`; update page/total pages/hasMore from response DOM `data-*` or headers (`X-Page`, `X-Total-Pages`). On empty response set hasMore=false. On error show inline "retry" button (or existing error text) and stop auto-looping until retry clicked.
- Loading spinner toggled while request in flight (match `Loader2` spin styling).
- When JS disabled: first page cards already visible; sentinel omitted without JS.

### 9.3 `card.js`

- Delegated click handling on document/timeline:
  - Share `a[data-action="share"]`: `preventDefault`, `stopPropagation`, track share, GA `meme_share` `{meme_id}`, copy `https://qasrelmemez.com/meme/${id}` via `navigator.clipboard.writeText`; swap icon to clipboard-check SVG for 1500ms (toggle class/hidden SVG or replace `innerHTML` with constant trusted icon markup); errors caught.
  - Download `button[data-action="download"]`: prevent/stop; guard `data-downloading`; set busy/disable + spinner; track download, GA `meme_download`; fetch the original image URL from `data-image-url` (set to `getMemeUrl` original, never `img.currentSrc`/a resized imgproxy variant); blob + temporary `<a download="...">`; extension from media_url split or media_type fallback; sanitize name/tags from data attributes (`data-name`, `data-tags` JSON-escaped in attribute; parse safely); cleanup; reset disabled after 1000ms.
  - Mobile control toggle: clicking card container toggles `data-mobile-controls-open` class (CSS shows/hides action overlay on max-width 600px); match current `showMobilCtrl` behavior; touch/click events.
  - Edit is a plain anchor `/generator?img=...` (no JS needed).
- CSS ensures `group-hover:flex` style behavior for desktop, mobile class toggle behavior, action overlay positioning.

### 9.4 `upload.js` (upload + edit dialog + tag picker)

- Dialog open triggers `[data-open-upload]` (header desktop, mobile nav); sends `open_upload_form`; `showModal()`; reset on close/cancel.
- Form elements: name input required; tags custom control with selected badges + input + dropdown listbox:
  - default options shown when input length < 3; for ≥3 debounce (~200ms), abort previous `AbortController`, fetch `/api/tags/search?query=...`, map `{label,value}`; network failure falls back to default options (matching current). Creatable entry when input non-empty and not already selected/option; keyboard support Enter/Arrow/Up/Down/Escape, click select, remove badge, clear-all; selected tags kept in JS state and validated ≥1.
  - image URL input type=url; image file input with preview thumbnail `<img>` using `URL.createObjectURL` directly (no imgproxy), client checks: file size < 3 MiB (`MAX_FILE_SIZE` constant), `file.type` starts `image/`, decodable via `FileReader`/`Image` (`validateImage` port); show field errors.
  - refine: URL non-empty or file present; error message "You must provide an image url or upload an image" (current hardcoded) or localized equivalent present in form strings.
- Submit: build `FormData`; `meme` JSON `{name, media_url: imageUrl, mime_type: file ? file.type : 'image/jpeg', tags: selectedTags}`; append `image` if file; `fetch('/api/meme', {method:'POST', body})`; handle:
  - `!res.ok`: read text, show error state (icon + `upload-error-title`/`upload-error-description`).
  - `res.headers.get('Content-Type')?.includes('application/json')`: parse JSON; success state; if object with id, show link `Meme Page` → `/meme/{id}` (link href needs slug? Current links `/meme/{id}` which redirects; server handles redirect, good).
  - else pending state: show success dialog with title/description but no link (matches current conditional).
- Button disabled while loading or form invalid/validating; duplicate submit guard.
- Edit mode: a second dialog or same component initialized via `data-mode="edit"`; admin card Edit button populates from `data-meme-*` attributes (`data-meme-id`, name, tags JSON, media_url), sends PATCH `/api/admin/meme/{id}` with Authorization bearer and FormData; success state; refresh admin timeline. Existing `UpdateMemeForm` can show same success values; ensure strings use `uploadMeme` keys.
- Tag picker styling reuses Tailwind classes; accessible roles (`combobox`, `listbox`, `option`, `aria-selected`, `aria-expanded`).

### 9.5 `search.js`

- Tag toggle navigation handled by server-rendered `<a>` links; no JS required for search or tag selection.
- Mobile overflow controls: measure tag row scrollWidth vs window width; show/hide buttons; on click shift container left by ±`screen.width/2` clamped exactly as current (`-containerWidth + screen.width - 140` lower bound, `70` upper bound), or use horizontal scroll; keep arrow icons.
- On load if search container has `data-analytics-query`, call `sendEvent("memes_search", {query})` once.
- Initialize scroll-on-focus for search input.
- No-match recommendations already SSR (newest page 1 size 10).
- Optional future enhancement: intercept tag clicks for partial updates; not required.

### 9.6 `generator.js`

Port `memeEditor.tsx`, `MemeTextBorder.tsx`, `textElementEditor.tsx` logic to plain JS:

- State: `imageURL` (from `URLSearchParams(location.search).get("img")` or file input `URL.createObjectURL`), `textElements` initialized with default text, `selected` index, `startPos`, `topPadding`, `bottomPadding`, `canvasRef`, `imageWidth = Math.min(window.innerWidth - 20, 700)`. The `?img=` URL is always the original image (card edit links use the original URL, not an imgproxy variant), loaded directly with CORS as today.
- DOM structure from `generator.html`: controls card with file label/input (hidden if `img` param? server template can hide via `data-img` value or JS hides), top/bottom padding checkboxes, Add Text button, text editor rows (`<template id="text-editor-row">` containing text input, range 0-60, text color picker, background color picker), Download button, preview container with `<canvas id="canvas">` and overlay layer for borders. Reuse translation strings from `data-i18n` attributes or embedded JSON.
- Color pickers: implement accessible popover with native `<input type="color">` + alpha slider/input (store CSS hex/rgba; default text `#ffffff`, bg `rgba(255,255,255,0)`); visually shows swatch. Support alpha for background (and text if desired).
- Drawing: port `boundingRectanglePosition`, `isClicked`, `drawFrame` (image load, canvas sizing, padding, white fill, drawImage, text background fillRect, strokeStyle black lineWidth 2 strokeText/fillText with font `bold ${fontSize}px El Messiri, El Messiri Fallback`). Before first draw, await `document.fonts.load('500 24px "El Messiri"')` or `document.fonts.ready` (with timeout fallback) to ensure canvas font matches. Keep `image.crossOrigin = "anonymous"` for remote; handle image load errors; handle canvas export errors (tainted canvas) with console/UI warning.
- Interactions: pointer/mouse/touch down/move/up on preview container; use Pointer Events if available or mouse+touch listeners matching existing; preventDefault on drag; drag selected text element clamped with PADDING=10; clicking canvas selects element; border elements positioned absolute hidden until preview hover (`group-hover:block` CSS class) just like `MemeTextBorder`.
- Text editor rows: add/remove? Current UI has add only, no delete button. Preserve add only (maybe add remove is an improvement but not required). Each row updates its element state on input/range/color.
- Download: `canvas.toBlob` PNG; filename sanitize text concatenated with `_` filtered non-empty else `qasrelmemez.png`; trigger anchor download; GA `meme_generated` with `{text_elements: textElements.length, ...(imgParam && {source_url: imgParam})}`.
- Responsive width recompute on load/resize as current (canvas width set on draw).

### 9.7 `admin.js`

Detailed flow in 8.6; key implementation points:

- Fetch helper adds `Authorization: Bearer ${token}`; parses JSON safely; handles 401 by hiding panel/showing login.
- Login uses `btoa(`${username}:${password}`)`; handle Unicode credentials? Admin creds likely ASCII; `btoa` current behavior.
- Banner editor preview: use server-like banner link splitting in JS with DOM nodes (`document.createTextNode`, `<a>` with `rel="noopener noreferrer"`), not `innerHTML` with raw banner text.
- Pending cards: create DOM nodes with `textContent`; disable buttons while request pending; `confirm("Delete this meme?")`; `alert("Failed to approve")` / `alert("Failed to delete")` preserving text; empty state `No pending memes 🎉`; loading text `Loading...`; pending count span.
- Lookup: form submit preventDefault; parse query: if startsWith `http`, `new URL(query)` then last path segment (trim trailing slash perhaps; preserve current except empty check); `fetch('/api/meme/'+id)`; if ok render a `Timeline` admin fragment? Single meme can be rendered by client using `<template id="admin-meme-card-template">` or server fragment endpoint `/partials/admin/meme/{id}`? Simpler: add `GET /partials/admin/meme/{id}` (auth) or render client card from `<template>` with DOM. Design add optional `GET /partials/admin/meme/{id}` returning one admin card (reuses `meme_card` partial) to avoid duplicating markup in JS. Current admin `searchResult` uses `Timeline` admin with one meme; fragment endpoint is clean. Add route table note. For alert failure `alert("Meme not found")`.
- Admin timeline infinite scroll uses `timeline.js` with `data-admin="true"` and token; delete button inside card triggers `DELETE` then remove card or refresh page/fragment; edit opens dialog prefilled from card data attributes; reload timeline after edit; search result timeline also admin (no infinite scroll).
- Error behavior: non-ok responses alert; network errors caught.

### 9.8 Admin fragments

Add to route table (section 6):

- `GET /partials/admin/meme/{id}` (Bearer JWT) → single admin `MemeCardView` fragment or 404.

`timeline.js` fragment endpoint parameters and response:

- Request: `GET /partials/memes?page=2&pageSize=20&sort=most_downloaded` or admin equivalent. Validate page/pageSize positive integers; sort must be one of allowed values else 400; pageSize cap e.g. 100 (public search unaffected). Note public `GetTimeline` JSON accepts arbitrary pageSize; fragment handler can enforce reasonable cap.
- Response: HTML fragment containing items and wrapper attributes `data-page`, `data-total-pages`, `data-has-more`. Example:

```html
<div class="timeline-masonry" data-fragment data-page="2" data-total-pages="5" data-has-more="true">
  {{range .Memes}} ... card ... {{end}}
</div>
```

- Headers `Cache-Control` public for public fragments (short), `Cache-Control: no-store` for admin fragments; gzip via middleware.

---

## 10. Assets, Build, Configuration, Deployment

### 10.1 Build Pipeline Without Node Runtime

- `server/internal/web/static/` holds committed source-of-truth static runtime assets: fonts, public images, browser scripts. Browser scripts are plain `.js` modules (no compilation needed).
- `server/web-src/styles/input.css` + `server/web-src/tailwind.config.js` compile to `server/internal/web/static/css/app.css` using **Tailwind standalone CLI** (pinned version 3.4.x matching current Tailwind 3). Makefile target:
  ```make
  web-assets:
      tailwindcss -c web-src/tailwind.config.js -i web-src/styles/input.css -o internal/web/static/css/app.css --minify
  ```
  Document binary install/path. Optionally commit generated CSS and have CI verify it is up to date; otherwise Dockerfile builder downloads the pinned standalone CLI binary, compiles CSS, then runs `go build`. Either way, `go build` embeds final CSS and no Node is present in the runtime image.
- Dockerfile (`server/backend.Dockerfile`): multi-stage Go 1.25 builder; copy server sources, ensure `internal/web/static/css/app.css` exists (build with Tailwind CLI in a stage or prebuilt in CI), run `go build ./cmd/memesHub`; final Alpine image with binary only (plus existing images dir, config/banner volume expectations unchanged). Gateway binary serves embedded templates/static.
- Local dev: `make web-assets` once / when templates change class names, then run the Gateway (via compose or `go run ./cmd/memesHub`). Compose starts the imgproxy sidecar; the Gateway serves everything at `http://localhost:8080` (HTML + API + `/imgs` + proxied `/_img`). No Node `pnpm dev`; no separate client origin/rewrites.
- Font acquisition: download El Messiri 500 woff2 subsets once during migration and commit to `internal/web/static/fonts/` (check license/OFL, keep font naming).

### 10.2 Environment Configuration

Replace `NEXT_PUBLIC_*` (build-time injected into Next bundle) with gateway runtime env/config:

| New/Existing config | Source / default | Purpose |
|---|---|---|
| `PUBLIC_BASE_URL` | default `https://qasrelmemez.com`; dev `http://localhost:8080` | Canonical/OG URLs, absolute site links (share URL) |
| `GOOGLE_ANALYTICS_TAG` | from `NEXT_PUBLIC_GOOGLE_ANALYTICS_TAG`; default empty | GA script; empty disables analytics |
| `FEEDBACK_FORM_URL` | from `NEXT_PUBLIC_FEEDBACK_FORM_URL`; default empty | Feedback iframe modal; empty hides buttons |
| `APP_ENV` or existing debug flag | default `production`; dev `development` | Dev-only API indicator |
| `IMGPROXY_URL` | default `http://imgproxy:8080`; dev sidecar URL | Internal upstream for Gateway `/_img/*` reverse proxy |
| `IMGPROXY_PATH_PREFIX` | default `/_img` | Public/proxied path prefix; matches sidecar `IMGPROXY_PATH_PREFIX` |
| `IMGPROXY_KEY`, `IMGPROXY_SALT` | hex secrets, required for image resizing; dev sample values generated locally | Shared HMAC signing key/salt between Gateway and imgproxy; never exposed to templates/browser; comma-separated pairs supported for rotation |
| `IMGPROXY_ALLOWED_SOURCES` | prod: `https://imgs.qasrelmemez.com/imgs/,https://qasrelmemez.com/imgs/`; dev adds configured local origin; each prefix must end with `/` | Restricts source URLs accepted by imgproxy and controls whether the template emits proxy URLs or falls back to a direct `<img>` |
| Existing DB/R2/JWT/ADMIN/RATE config | unchanged | API/admin behavior |

- Extend `internal/config/config.go` with these fields (viper keys / env fallback; note current `config.yaml` loaded with `viper.SetConfigFile("config.yaml")` and `GetEnvOrDefault` for some secrets; choose env-first for deployment overrides while keeping defaults).
- Update `server/config/config.yaml.sample`, `server-configs/memeHub.com/docker-compose.yml`, `docker-compose.yml`, `development.docker-compose.yml` to pass the new env vars to backend and add the imgproxy sidecar service; remove client service from production/dev compose. Note: credentials in existing compose files are already committed; do not copy secrets into new docs/templates.
- CI workflow: remove `build-client` job and `client` path filter; `build-backend` builds the single image including Web_UI assets. Update trigger paths if needed.

### 10.3 Reverse Proxy / Production Cutover

- `server-configs/nginx-proxy-manager/data/nginx/proxy_host/1.conf`: change `set $server "nextjs-client";` to the gateway service host used by `/api` (`memeDB_gateway`) and port `8080` (align with actual production compose/network). `/api` and `/imgs` locations unchanged. Gateway handles `/_img/*` by reverse-proxying to the internal imgproxy sidecar. Keep `/robots.txt` alias or let gateway serve; ensure content matches.
- Update `server-configs/memeHub.com/docker-compose.yml`: remove `client` service/container; add the pinned internal imgproxy sidecar on the same network; expose backend port 8080 as today; network names consistent with nginx.
- Cloudflare: no Nginx/Go image cache; existing Cloudflare proxy caches `/_img/*` at the edge (verify no cache rule bypasses `/_img/`). Do not enable `Vary: Accept`-dependent format negotiation; each AVIF/WebP/fallback URL is distinct and deterministic.
- Rollback: before deleting old client image/container and `client/` directory, preserve ability to revert nginx upstream to `nextjs-client:3000` (keep image tagged / compose file in git history). After verification window, remove `client/` directory, client workflow, and client service; update README, `.kiro/steering/*`, notes.
- `robots.txt`: embed exact existing rules from `client/src/app/robots.txt` / production `server-configs/nginx-proxy-manager/data/robots/robots.txt` (confirm whether they differ; serve existing designed content per Requirement 11.8). Note current `client/src/app/robots.txt` lacks `Allow: /` for facebookexternalhit? It has `Allow: /` yes. Ensure trailing newline not important.

### 10.4 Image Resizing Sidecar (imgproxy)

- **Image:** pinned official OSS image `ghcr.io/imgproxy/imgproxy:v4.0.27` (Apache-2.0, libvips-based); verify latest patch at implementation time and update the pin deliberately. Add service to production and dev Compose on `memedb_network`; no published host port (internal only); set memory/CPU limits and a healthcheck; `restart: unless-stopped`.
- **Bind/path:** `IMGPROXY_BIND=:8080`, `IMGPROXY_PATH_PREFIX=/_img`, so signed URL paths returned by the Gateway (`/_img/<signature>/w:<width>/f:<format>/<base64url-raw-source>.<format>`) map directly to imgproxy when proxied to `http://imgproxy:8080`.
- **Signing:** `IMGPROXY_KEY` and `IMGPROXY_SALT` must be set to the same hex values in Gateway and sidecar; generated per environment (e.g. 32 random bytes hex-encoded) and passed via env file/secret, not committed. Generate and verify signatures in `internal/web/image.go`; keep old key/salt pairs comma-separated during rotation.
- **Source restrictions:** `IMGPROXY_ALLOWED_SOURCES` lists configured source origins with trailing slashes (`https://imgs.qasrelmemez.com/imgs/,https://qasrelmemez.com/imgs/`; dev adds its local origin). Keep `IMGPROXY_LOCAL_FILESYSTEM_ROOT` unset. In production disable private/loopback/link-local source addresses (`IMGPROXY_ALLOW_PRIVATE_SOURCE_ADDRESSES=false`, `IMGPROXY_ALLOW_LOOPBACK_SOURCE_ADDRESSES=false`, `IMGPROXY_ALLOW_LINK_LOCAL_SOURCE_ADDRESSES=false`). imgproxy fetches source images over HTTP(S) from the public image host; no R2 credentials are shared with it.
- **Bounds and options:** set `IMGPROXY_MAX_SRC_RESOLUTION`, `IMGPROXY_MAX_SRC_FILE_SIZE`, `IMGPROXY_MAX_RESULT_DIMENSION`, download/process timeouts, worker count, max clients, and queue size to bounded values; restrict `IMGPROXY_ALLOWED_PROCESSING_OPTIONS` to the resize/format/quality options used by presets (`rs`/`resize`, `rt`, `w`, `h`, `f`/`format`, `q`/`quality` and short forms actually emitted). Do not enable `IMGPROXY_AUTO_AVIF` or `IMGPROXY_AUTO_WEBP`; templates request explicit formats. Verify default `IMGPROXY_MAX_ANIMATION_FRAMES=1` and continue to bypass the proxy for GIFs.
- **Caching:** imgproxy OSS has no internal cache and that is intentional: Cloudflare handles edge caching. imgproxy's default `IMGPROXY_TTL` (1 year) supplies long-lived `Cache-Control` headers; deterministic signed URLs for immutable UUID source files make responses edge-cacheable. No `IMGPROXY_CACHE_USE`, Redis, disk cache, or Gateway image cache is introduced. If Cloudflare cache is bypassed, imgproxy processes on demand, so monitoring/limits matter.
- **Fallbacks/degradation:** Gateway proxies `/_img/*` errors/statuses without replacing them with HTML; template HTML renders independently of imgproxy health, so a sidecar outage degrades to broken/alt images rather than failing pages. Source URLs outside the allowlist bypass imgproxy and render directly as `<img>` in the template.
- **Dev/test:** local development runs the same sidecar via Compose (or a local pinned binary) with dev key/salt and allowed source origins; tests cover signing and proxy forwarding, and an integration/smoke check validates that a signed URL returns resized AVIF/WebP and that unsigned/mutated/disallowed-source URLs are rejected.

---

## 11. Security Considerations

1. **Escaping**: all templates use `html/template` auto-escaping; never build user text HTML with `fmt.Sprintf` or `template.HTML`. API-derived meme names/tags/names, search query values, URL params, error strings, banner text are escaped. `data-*` attributes with JSON use `json.Marshal` + `template` attribute escaping; JS reads via `dataset`/`JSON.parse` with try/catch.
2. **Banner links**: only linkify `^https?://` matches; validate via `url.Parse` and scheme check in Go; no `javascript:`/`data:`. Render anchor attributes from template, not raw HTML.
3. **Image URLs**: keep `getMemeUrl` behavior for stored values, but when rendering `<img src>`/links validate scheme `http`/`https` or root-relative path; avoid `javascript:`. Admin-style user-controlled URLs in memes are server-validated at upload (whitelist) but historical data may contain arbitrary URLs — template escaping prevents attribute breakout; adding scheme validation is safe. Only allowlisted image origins are passed to imgproxy; other valid http(s) URLs fall back to direct `<img>` rendering.
4. **Raw JSON embedding**: encoder with `SetEscapeHTML(true)` (default) to prevent `</script>` breakout; prefer `data-*`/separate JSON script tags with proper content type and escaping.
5. **Auth**: admin JWT remains in localStorage bearer header for existing API endpoints; admin fragment endpoints use existing `middleware.Auth`; no admin data in unauthenticated HTML. This preserves current risk posture; HttpOnly cookie auth is out of scope.
6. **CSRF**: bearer-token JSON/multipart APIs are not ambient-cookie authenticated; keep CORS behavior. If future cookie migration, add CSRF protections then.
7. **Headers**: static/HTML responses set `X-Content-Type-Options: nosniff` (optional but safe), proper `Content-Type: text/html; charset=utf-8`, avoid caching admin HTML (`Cache-Control: no-store` for `/admin`), public pages cache headers short or none. Feedback iframe URL configured server-side only; validate it starts with `https://`/`http://` before rendering to prevent injection (template escapes anyway).
8. **Upload validation**: client JS checks are UX only; existing gateway validation (size, MIME sniff, image decode, whitelist, auth, rate limit) remains authoritative.
9. **CSP**: not currently deployed; if added later, account for inline GA snippet and inline styles on banner/colors; out of scope. Avoid inline scripts beyond GA config or use nonce later.
10. **Logging**: don't log admin tokens/passwords; page errors log server-side with slog, user sees generic error/404 copy.
11. **Image proxy security**: all imgproxy URLs are signed server-side with `IMGPROXY_KEY`/`IMGPROXY_SALT` never exposed to templates/JS; the sidecar is not publicly reachable; source allowlist entries include trailing `/`; local filesystem and private/loopback/link-local sources are disabled in production; processing options, source size/resolution, result dimensions, timeouts, workers, and queues are bounded. Gateway only proxies `/_img/*` to the internal sidecar, does not gzip or rewrite image bodies, and preserves upstream status/cache headers. Signed URLs are not authentication for private content (all memes are public) but prevent open-proxy abuse and arbitrary transformations.

---

## 12. Testing Strategy

### 12.1 Go Unit/Handler Tests (`internal/server`, `internal/web`)

- **Slug parity**: table-driven tests reproducing every case in `client/src/utils/memeUrl.test.ts` (null/empty, spaces, empty name → first tag, emoji-only name, no name/tags → `meme`, special chars, Arabic `مضحك ميم` percent-encoded, encodeURIComponent behavior). Ensure Go uses `url.PathEscape`/matching JS `encodeURIComponent` for slug (note JS `encodeURIComponent` leaves `!'()*-._~` unescaped; Go `url.PathEscape` differs for some punctuation like `!`; implement equivalent escaping or document exact parity test).
- **Routing/status**: `/` 200, `/newest` 200 + noindex meta + no canonical, `/search` 200 with/without query, `/meme/{id}` 308 to slug, invalid/missing meme 404, `/meme/{id}/{slug}` 200/404, `/generator` 200, `/admin` 200 shell, `/en` and `/en/foo` 404 HTML, unknown route 404 HTML, POST to HTML route 405, JSON API routes unchanged, static assets 200 correct content-type, `/robots.txt` content.
- **Template/metadata tests**: assert `<title>`, meta description, canonical, OG tags, `dir="rtl"`, `lang="ar"`, robots noindex, search title minus undefined, meme description tag dedupe, banner escaping/linkification, 404 copy, GA absent/present based on config, feedback buttons conditional.
- **Rendering data**: mock `MemeServiceClient` (existing test mock pattern in `server/internal/server/server_test.go`) returning timelines/searches/memes; verify first-page cards present in raw HTML; empty timeline (OutOfRange) renders 200 empty; search no-match shows recommendations; meme fetch error handling; recommendations failure doesn't fail page; timeline fragment pagination attributes; admin auth required for admin fragments; admin fragment contains admin controls; XSS payloads escaped in name/tags/query/banner.
- **Image proxy URL generation and templates**: table tests for signer output (known imgproxy signing vectors/format, deterministic URLs, hex key/salt decoding, path prefix, encoded source, AVIF/WebP/fallback extensions, width presets, source URL with query chars); allowlist matching with/without trailing slash; GIF and disallowed-host direct fallback; rendered non-GIF card/detail/recommendation markup has `<picture>`, `srcset` at expected widths/formats, `sizes`, stored `width`/`height`, alt, eager/high priority for first cards and lazy for later cards; GIF markup is a plain direct `<img>`; download `data-image-url`, edit link, and `og:image` contain the original URL not `/_img`; `/_img/*` proxy handler streams status/body/content-type and is not gzipped. Optional compose smoke integration: signed URL returns resized AVIF/WebP, mutated/unsigned URL rejected, disallowed source rejected.
- **API compatibility**: existing tests continue passing; add tests for any helper refactors and `GetMeme` NotFound mapping; upload/edit/approve/delete/banner tests unchanged behavior.
- **Static assert**: grep tests/scripts ensure no `next`, `react`, `next-intl` imports/package files remain after removal; CI build.

### 12.2 Browser Testing (Automated or Manual Checklist)

- Manual/e2e (Playwright optional) checklist covering Requirement 14.8:
  - Home/newest infinite scroll until end, loading indicator, API failure retry/no loop; masonry responsiveness.
  - Meme card hover/mobile tap controls; share copies URL and shows check + GA/tracking POST; download filename blob from original full-resolution URL and tracking; edit link generator prefill with original URL; images load through signed `/_img` AVIF/WebP/fallback sources with correct responsive sizes and GIFs animate from direct original URLs.
  - Search form, tag toggle URL/state, no-match recommendations, error state, analytics event, mobile tags arrows, scroll-into-view.
  - Meme detail image/tags/recs (original `og:image` in raw HTML), 404 page; imgproxy outage does not break page navigation; Cloudflare cache hit/miss behavior verified in production.
  - Upload dialog validation (no image, >3MB, invalid image, tag autocomplete default/remote/create), success JSON with link, pending non-JSON, error, reset; mobile nav open; feedback modal.
  - Generator upload/`?img=`, add/drag text mouse+touch, font size/colors alpha, padding, border hover, download PNG filename, GA event, font rendering.
  - Admin login/logout, localStorage persistence, banner preview/save/clear reflected on next page load, pending approve/delete refresh, lookup ID/URL, admin timeline infinite scroll/edit/delete/counts, unauthorized state.
  - RTL/Arabic text, mobile breakpoints, reduced motion? (not current requirement).
  - Raw `curl` HTML checks for metadata, canonical, noindex, 404/308.

---

## 13. Migration Plan

1. **Foundation (branch)**
   - Move/copy `client/public/*`, `favicon.ico`, `robots.txt`, `localization/ar.json` (and en.json archive), icons, fonts into `server/internal/web/...`.
   - Set up Tailwind standalone CLI config/build; copy dark theme CSS.
   - Implement `internal/web/renderer.go`, view models, i18n loader, slug/meme URL helpers with unit tests.
   - Build base layout, header, banner, footer, mobile nav, dialogs shell; serve static assets and `/robots.txt` from gateway; add config fields.
   - Implement `internal/web/image.go` signer/presets and `partials/meme_picture.html`; add the imgproxy sidecar to dev/prod Compose and Gateway `/_img/*` reverse proxy; configure dev key/salt and allowed sources.
2. **Public read pages**
   - Add shared fetch helpers; implement home, newest, search, meme detail/redirect, 404, metadata (no `/en` routes).
   - Add partial timeline endpoints; render initial pages, empty/error handling; wire signed responsive pictures for non-GIF memes while keeping GIFs, downloads, shares, and OG images on original URLs.
3. **Interactivity**
   - Port core/analytics/tracking/scroll/mobile controls, card actions, timeline infinite scroll, search page enhancement, upload/edit dialogs, feedback modal, GA.
4. **Generator and Admin**
   - Port generator canvas/controls; implement admin shell/login/banner/pending/lookup/timeline/edit/delete; admin fragments.
5. **Parity verification and hardening**
   - Run Go unit/handler/template tests + existing API tests; verify imgproxy signing/security/integration behavior; compare visual pages side-by-side against current Next app; run browser checklist on desktop/mobile/raw HTML including responsive image selection, downloads from original URLs, and GIF rendering.
   - Update Dockerfile/compose/env/CI; verify imgproxy sidecar health, memory/CPU limits, Cloudflare `/_img/*` cache rules; update README/steering docs.
6. **Production cutover**
   - Deploy gateway with Web_UI and pinned imgproxy sidecar; switch nginx `/` upstream to gateway; verify `/`, `/newest`, `/search`, meme pages, admin, upload, engagement tracking, metadata via crawlers/curl, signed `/_img` image responses, and Cloudflare cache hit ratio for `/_img/*`.
   - Monitor logs/errors and imgproxy resource usage; keep rollback nginx switch documented.
7. **Decommission Next.js**
   - Remove client Dockerfile/compose service and client image build workflow; prune stale docs/notes mentioning client/Next as active runtime. Keep the original `client/` directory unchanged in the repository as inactive reference material per user instruction; do not build or deploy it.

Rollback: until step 7, revert nginx proxy host upstream to the old `nextjs-client:3000` container/image (keep old container/image stopped/available during verification window).

---

## 14. Risks and Open Questions

1. **imgproxy sidecar dependency and capacity**: resizing/optimization is retained via imgproxy, adding a libvips-based sidecar as a new runtime component with CPU/memory and patch/security responsibilities. Mitigations: pin and update the official image, isolate on the internal network, set worker/queue/timeout/source bounds, monitor resource use, and rely on Cloudflare edge caching (no application cache) so origin processing happens on cache misses. Verify cache hit ratio after cutover; tune widths/quality/AVIF effort if CPU is high. Custom resizing/ffmpeg remains out of scope unless the sidecar proves unsuitable.
2. **Masonry ordering**: CSS columns fill column-major; `masonic` places items row-major. Visual masonry is preserved, but reading/DOM order vs visual order differs slightly on desktop. If exact placement matters, add JS masonry after parity; otherwise document CSS-column approach.
3. **Display of recommendations**: current hardcoded page-1 newest may include the current meme; preserve or exclude current? Design preserves current; recommend confirm with owner (no recommendation endpoint in scope).
4. **Search UX**: full-page navigation on tag toggle/search submit differs from Next client-side transition; requirement says behavior/URL preserved, not transition. If snappiness matters, can add JS partial search update later.
5. **Admin token in localStorage**: preserved from current; moving to HttpOnly cookie would improve security but requires auth API changes (out of scope). Document as known risk.
6. **`/robots.txt` source mismatch**: `client/src/app/robots.txt` vs nginx `data/robots/robots.txt` should be diffed before cutover; serve the production behavior (currently nginx alias) or the client file if intended. Confirm.
7. **Locale cleanup**: confirm whether `en.json` should be removed or kept inactive; currently routing only supports Arabic and `/en` redirects are dropped. Design keeps `en.json` optionally archived, no switcher.
8. **Build tooling for Tailwind**: need a pinned standalone Tailwind binary (or committed compiled CSS plus CI diff check). Ensure Docker/CI has network/artifact access; no Node runtime.
9. **`GetMeme` error classification**: changing `MemeService.GetMeme` to return `codes.NotFound` for `sql.ErrNoRows` and gateway JSON status 404 is a small API behavior improvement; confirm acceptable (Next client already treated it as not found). Alternatively map errors only in HTML path.
10. **In-process MemeService vs gRPC**: `server.New` currently creates `NewMemeService(db, log, storage)` in-process (despite proto/gRPC interface), so page handlers use it directly; if deployment switches to remote gRPC, handlers remain interface-based and continue to work.
11. **GA event timing**: gtag snippet must load before module scripts run; `window.gtag` stub ensures early events queue via dataLayer. Verify against current behavior.
12. **Feedback iframe/GA env in production**: secrets/config moved from client build env to backend runtime env; ensure deployment config sets `PUBLIC_BASE_URL`, `GOOGLE_ANALYTICS_TAG`, `FEEDBACK_FORM_URL` (current CI secrets) so no runtime feature disappears.
13. **Cloudflare cache coverage and immutability**: if `/_img/*` is not proxied/cached or a cache rule bypasses it, every image request hits imgproxy. Verify cache rules and hit ratio in production. Explicit AVIF/WebP/fallback URLs avoid `Accept` variation; source filenames are UUID-based and treated as immutable. If an image can ever be overwritten at the same URL, add an imgproxy `cachebuster`/version option rather than purging Cloudflare.
14. **Signing/allowlist edge cases**: missing/mismatched `IMGPROXY_KEY`/`IMGPROXY_SALT` breaks image loading; validate config at startup and document key rotation with comma-separated pairs. Historical meme URLs pointing to unconfigured hosts bypass imgproxy and render directly as `<img>`, preserving compatibility though they will not be resized.
15. **AVIF encoding cost/quality**: AVIF encoding is CPU-heavier and imgproxy defaults use a fast speed setting; verify visual quality/file size vs WebP after cutover and tune `IMGPROXY_AVIF_SPEED`/format quality if needed while Cloudflare absorbs repeat traffic.

---

## 15. Requirement Traceability (Summary)

| Requirement | Design sections |
|---|---|
| 1 Remove Next runtime | 3, 4, 5, 10 |
| 2 URL contract | 6, 8.4 |
| 3 Page shell | 7.3, 7.4, 9.1 |
| 4 Home/newest/timeline/cards | 7.3, 8.1, 8.2, 9.2, 9.3 |
| 5 Search | 8.3, 9.5 |
| 6 Meme detail/recommendations | 8.4, 7.3 |
| 7 Upload/edit forms | 9.4, 8.6 |
| 8 Meme generator | 8.5, 9.6 |
| 9 Admin | 8.6, 9.7, 9.8 |
| 10 Interactions/analytics/mobile | 9.1–9.8 |
| 11 SEO metadata | 7.2, 7.3, 8.1–8.5 |
| 12 Styling/assets/fonts | 4, 7.4, 10.1 |
| 13 Localization/RTL | 4, 7.1, 9 |
| 14 Security/performance/testing | 6, 8, 10, 11, 12, 13 |
| 15 Image resizing/delivery with imgproxy | 3, 4, 6, 7.2–7.4, 8.4, 9.4, 9.8, 10.2, 10.4, 11, 12, 13, 14 |
