# Requirements Document

## Introduction

MemeHub currently runs a Next.js 15 App Router application (`client/`) alongside a Go gateway (`server/`). Next.js owns every HTML route, page metadata, internationalization, static assets, and all user-facing interactivity, while the Go gateway provides the JSON API, image proxy, and authentication. The deployment therefore runs two application runtimes (Node.js and Go) and two container images.

The goal of this change is to remove Next.js entirely and have the Go gateway serve the HTML for every page directly, alongside the existing API and image endpoints. Image resizing/optimization previously provided by `next/image` is retained with a self-hosted imgproxy sidecar, using Cloudflare for edge caching. The public URL contract, Arabic RTL experience, visual design, SEO metadata, and client-side interactions described in this document must be preserved. Interactive browser features are retained with minimal static JavaScript served by the Go server; no React or Node.js runtime remains in production.

## Glossary

- **Gateway**: The Go HTTP service in `server/` (`cmd/memesHub`, `internal/server`, etc.) that currently serves `/api/*`, `/admin/*` (under `/api/admin`), and `/imgs/*`.
- **Client**: The existing Next.js frontend in `client/` that is being removed.
- **Web_UI**: The server-rendered HTML pages, fragments, static assets, and browser scripts served by the Gateway after this migration.
- **Page**: A full HTML document returned by the Gateway for a browser navigation.
- **Fragment**: An HTML response returned by the Gateway for a partial page update (for example, the next page of timeline cards).
- **View_Model**: The Go data structure passed to a template to render a Page or Fragment.
- **Timeline**: The masonry grid of `MemeCard` items with infinite scrolling.
- **Meme_Card**: The card component displaying a meme image, name, tags, and action controls (download, share, edit).
- **Image_Resizing_Service**: The self-hosted imgproxy sidecar (OSS, libvips-based) that resizes and converts meme images on demand from the original R2/public image URL.
- **Image_Proxy_URL**: A content-addressed, signed URL served under `/_img/*` that instructs the Image_Resizing_Service which source image, width, and output format to produce.
- **Meme_Generator**: The client-side canvas tool at `/generator` for adding text to an image and downloading a PNG.
- **Admin_Panel**: The authenticated interface at `/admin` for banner editing, pending-meme approval, meme lookup, editing, and deletion.
- **Localization**: Translation strings currently stored in `client/localization/ar.json` and `client/localization/en.json`.
- **Active_Locale**: The only locale currently routed by the Client, Arabic (`ar`, default, RTL, unprefixed URLs).
- **MemeService**: The Go meme service implementation used by the Gateway (`server/internal/server/meme_service.go` and the gRPC/proto client interface in `server/internal/server/server.go`).
- **Slug**: The URL segment generated from a meme name (or first tag, or `meme`) by the existing `memePagePath`/`slugify` logic in `client/src/utils/memeUrl.ts`.
- **Engagement_Tracking**: Browser-side calls to `POST /api/memes/{id}/download` and `POST /api/memes/{id}/share`, deduplicated per browser session using `sessionStorage`.
- **Analytics_Event**: A Google Analytics event sent with `window.gtag("event", ...)`.

## Requirements

### Requirement 1: Remove the Next.js Runtime and Build Pipeline

**User Story:** As a maintainer, I want the Go gateway to serve the entire website so that deployment has a Go application stack with no Next.js/Node.js runtime dependency.

#### Acceptance Criteria

1. THE Gateway SHALL serve all Web_UI Pages, Fragments, static assets, `/robots.txt`, and `/favicon.ico` in addition to the existing `/api/*` and `/imgs/*` endpoints, and SHALL reverse-proxy `/_img/*` requests to the Image_Resizing_Service.
2. WHEN the migration is complete, THE production/build pipeline SHALL NOT use Next.js application source, `next.config.*`, Next.js middleware, or `next`, `react`, `react-dom`, `next-intl`, or `@next/third-parties` dependencies at runtime or build time. The original `client/` directory MAY be preserved unchanged in the repository as inactive reference material (per user instruction) and SHALL NOT be built, deployed, or included in container images.
3. THE production deployment SHALL NOT run a Next.js server, Node.js process, or separate `client` container. It SHALL run the Gateway plus the Image_Resizing_Service sidecar on the internal network.
4. THE Gateway SHALL be deployable as a single Go binary/container containing the templates, compiled CSS, browser scripts, fonts, and public images needed by the Web_UI.
5. THE CI workflow SHALL stop building and publishing a `client` container image once the migration is complete; the backend image SHALL include the Web_UI assets, and the deployment SHALL use a pinned official imgproxy image for the Image_Resizing_Service.
6. THE existing JSON API routes, request formats, response formats, authentication, rate limiting, caching headers, and `/imgs/*` behavior SHALL remain backward compatible.
7. THE reverse proxy configuration SHALL route `/` to the Gateway so that the public site is served without a separate frontend upstream, while preserving existing `/api` and `/imgs` routing.
8. THE `/api` and `/imgs` reverse-proxy behavior MAY continue to point to the same Gateway and SHALL preserve current external URLs.

### Requirement 2: Preserve the Public URL Contract

**User Story:** As a visitor or search engine, I want every existing URL to keep working so that bookmarks, shared links, and search results do not break.

#### Acceptance Criteria

1. THE Gateway SHALL serve the following HTML routes:
   - `GET /` — home timeline
   - `GET /search` — search page with `query` and `tags` query parameters
   - `GET /newest` — newest-sorted timeline
   - `GET /meme/{id}` — legacy canonicalizing redirect
   - `GET /meme/{id}/{slug}` — meme detail page
   - `GET /generator` — meme generator with optional `img` query parameter
   - `GET /admin` — admin panel
2. No `/en` or `/en/{path}` locale routes or redirects SHALL be registered; requests to those paths SHALL fall through to the standard 404 response.
3. WHEN a client requests `/meme/{id}` without a slug THEN the Gateway SHALL return a permanent redirect (308) to `/meme/{id}/{slug}` computed with the existing Slug algorithm.
4. THE Slug algorithm SHALL match `client/src/utils/memeUrl.ts`: NFKD normalize, strip combining diacritics, remove characters that are not Unicode letters/numbers/spaces/hyphens, trim, replace whitespace runs with `-`, collapse repeated `-`, trim leading/trailing `-`, fall back to the first tag, then to `meme`; non-Latin characters such as Arabic SHALL be preserved and URL-encoded in the path.
5. WHEN a meme ID is invalid or no meme exists for the requested ID THEN `GET /meme/{id}` and `GET /meme/{id}/{slug}` SHALL return the custom 404 page with HTTP status 404.
6. WHEN an unknown HTML path is requested THEN the Gateway SHALL return the custom 404 page with HTTP status 404.
7. WHEN a meme exists for `GET /meme/{id}/{slug}` THEN the page SHALL render regardless of whether the supplied slug matches the computed slug, matching current behavior.
8. THE Gateway SHALL preserve `GET /robots.txt` with the existing crawler rules and `GET /favicon.ico`.
9. THE Gateway SHALL serve existing public assets at their current paths at minimum: `/logo.png`, `/hero.png`, `/og.png`, and any other image referenced by existing templates.
10. THE all-locale path `/ar/...` SHALL NOT be exposed as a new URL form; the Active_Locale is unprefixed as today.
11. THE HTTP methods for HTML routes SHALL be `GET` (and `HEAD` where supported by Go's HTTP server); other methods SHALL receive `405 Method Not Allowed`.

### Requirement 3: Server-Rendered Page Shell

**User Story:** As a visitor, I want the site's header, navigation, banner, footer, font, and theme to look and behave as they do today, with HTML delivered by the server.

#### Acceptance Criteria

1. EVERY Page SHALL be a complete HTML document with `<html lang="ar" dir="rtl">`, the dark theme, and the El Messiri 500 Arabic/Latin font.
2. THE Page `<head>` SHALL include the viewport configuration equivalent to `interactiveWidget: "resizes-content"` (`<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">`), page-specific title and description, Open Graph tags, canonical link, and other metadata specified in Requirement 11.
3. THE Page shell SHALL render the sticky header with: the logo linking to `/`, the site title, a "Create" link to `/generator`, an "Upload" button that opens the upload dialog, and a feedback button that opens an embedded feedback iframe modal when `FEEDBACK_FORM_URL` is configured; desktop shows Create/Upload on the left and feedback on the right, mobile shows feedback on the left (when configured), logo in the center, title on the right.
4. THE Page shell SHALL render the banner from the banner configuration (`banner.json` via the Gateway banner endpoint semantics) when `text` is non-empty; banner text SHALL be HTML-escaped and `http(s)` URLs within it SHALL be rendered as safe external links with `target="_blank"` and `rel="noopener noreferrer"`; the banner SHALL use `dir="rtl"` and `lang="ar"` and apply configured background/foreground colors with existing defaults (`#1d4ed8`, `#ffffff`).
5. THE Page shell SHALL render the desktop footer with the existing content and copyright, hidden on mobile (`md` breakpoint behavior).
6. THE Page shell SHALL render the mobile bottom navigation drawer (hidden at `md` and above) with upload action and conditional Home/Search/Create links matching current rules: Home shown on `/search` and `/generator`, Search hidden on `/search`, Create hidden on `/generator`.
7. THE Page shell SHALL show a development-only API host indicator when running in development mode; production SHALL NOT show it.
8. WHEN a Google Analytics tag is configured THEN every Page SHALL load Google Analytics and expose `window.gtag` before user interactions; a missing tag SHALL disable analytics without breaking the page.
9. THE shell SHALL load the feedback iframe modal only when opened, with the configured `FEEDBACK_FORM_URL`; when unconfigured, feedback controls SHALL be omitted.

### Requirement 4: Homepage, Newest Route, Timeline, and Meme Cards

**User Story:** As a visitor or crawler, I want the timeline pages to render content in the initial HTML and support infinite scrolling and meme actions.

#### Acceptance Criteria

1. WHEN `GET /` is requested THEN the Page SHALL include the hero section with the site title, tagline, and search form from `Home` translations, and the first 20 memes sorted by `most_downloaded` rendered in the initial HTML.
2. WHEN `GET /newest` is requested THEN the Page SHALL include the same hero/search section and the first 20 memes sorted by `newest` rendered in the initial HTML.
3. THE home Page SHALL include a screen-reader-only link to `/newest` labeled as the newest memes link, matching current SEO internal linking.
4. WHEN the initial Timeline HTML is rendered THEN each Meme_Card SHALL contain the meme image, name linked to `/search?query={name}`, and each tag linked to `/search?query={tag}` (displayed as `#tag` with spaces replaced by `_` and `dir="rtl"` when the tag contains Arabic characters), matching current markup semantics and classes closely enough for visual parity.
5. THE Timeline SHALL lay out Meme_Cards in a masonry-style multi-column grid with desktop column width approximately 350px and 10px gutters, collapsing appropriately on mobile, preserving the current visual presentation.
6. WHEN a visitor scrolls near the end of the Timeline and more pages exist THEN the browser SHALL request the next page and append cards without a full navigation, using a loading indicator while fetching; loading SHALL stop when `page >= total_pages` or the API reports no more pages.
7. page size and sort parameters, page numbering, and request paths SHALL match current behavior: home uses `most_downloaded` with page size 20; `/newest` uses `newest` with page size 20.
8. WHEN the API returns no memes (including gRPC `OutOfRange` from `GetTimelineMemes`) THEN the Page SHALL render successfully with an empty timeline instead of an error page, and infinite scroll SHALL not loop on failed requests.
9. EACH Meme_Card in the initial HTML SHALL be usable without JavaScript for viewing the image and following name/tag links; download, share, edit, and admin controls MAY require JavaScript.
10. THE first visible images in the timeline SHALL use eager loading and high fetch priority where applicable, while later images use lazy loading; non-GIF images SHALL be served as responsive AVIF/WebP/fallback sources through signed Image_Proxy_URLs (Requirement 15), GIFs SHALL render as plain `<img>` directly from the original URL without the image proxy, and all images SHALL reserve space via width/height attributes.
11. WHEN a visitor activates Share on a Meme_Card THEN the browser SHALL copy `https://qasrelmemez.com/meme/{id}` to the clipboard, show the confirmation icon state for about 1.5 seconds, send the `meme_share` Analytics_Event, and invoke Engagement_Tracking for a share without blocking the copy action; tracking failures SHALL be silent.
12. WHEN a visitor activates Download on a Meme_Card THEN the browser SHALL fetch the meme image, download it as `qasrelmemez_{sanitizedName}{_tags}.{extension}` using the current sanitization rules (trim, spaces to `_`, keep Unicode letters/numbers/underscore), disable the control while downloading, send the `meme_download` Analytics_Event, and invoke Engagement_Tracking for a download without blocking the download; failures SHALL NOT crash the page.
13. WHEN a Meme_Card is not a GIF THEN it SHALL expose an Edit link to `/generator?img={encodedMemeURL}`.
14. Meme_Card action controls SHALL be hover-revealed on desktop and toggle visibility on card tap on small screens, matching current behavior.
15. Engagement_Tracking SHALL keep the existing sessionStorage keys `memedb_downloaded_memes` and `memedb_shared_memes`, deduplicate per meme per action per session, tolerate unavailable storage, and only record an action after a successful API response.
16. WHEN timeline API requests fail THEN the page SHALL retain already-rendered cards, show a non-destructive error/loading state, and allow subsequent requests to be retried by scrolling or reloading.

### Requirement 5: Search Page

**User Story:** As a visitor, I want to search memes by text and tags with the same URLs and behavior as today.

#### Acceptance Criteria

1. WHEN `GET /search` is requested with a `query` parameter THEN the Page SHALL contain the hero (title/tagline), search form prefilled or preserving the query, and results from `GET /api/memes/search` semantics using the combined query `[query, ...selectedTags].join(" ")` with page size 100, rendered in the initial HTML.
2. WHEN `tags` is provided as a comma-separated query parameter THEN the Page SHALL treat each non-empty comma-separated value as a selected tag; selected tags SHALL be included in the search query tokens and shown pressed in the tag list.
3. WHEN `GET /search` is requested without a `query` parameter THEN the Page SHALL render the hero and search form with an empty result area and SHALL NOT fetch results or show the no-match message; a user submitting the form SHALL navigate to `/search?query={encodedQuery}`.
4. THE search form SHALL submit via GET navigation to `/search?query={query}` (no client-side URL rewriting required), preserving current user-visible navigation behavior.
5. THE search results SHALL include a tag toggle list derived from the deduplicated tags of the returned memes; activating a tag SHALL navigate to `/search` preserving the query and updating the `tags` parameter to the comma-separated pressed tags.
6. WHEN results exist THEN the Page SHALL render the results Timeline without infinite-scroll controls (all up to 100 results are fetched at once, current behavior).
7. WHEN the search returns no `memes` for a non-empty query THEN the Page SHALL display the no-match message, the "you might like" label, and a Timeline of 10 recommended memes sorted by `newest` (current search fallback behavior).
8. WHEN the search request fails THEN the Page SHALL display the existing error message text and preserve the search form.
9. THE search Page SHALL fire the `memes_search` Analytics_Event with the query when a query is present.
10. THE mobile tag-list overflow controls SHALL allow shifting the tag row left/right by half the screen width in the existing clamped manner; if implemented as links/scroll container, the tag row SHALL remain usable on touch screens.
11. THE search input SHALL preserve the mobile behavior of scrolling into view below the sticky header on focus after the virtual keyboard resizes the viewport.

### Requirement 6: Meme Detail Page and Recommendations

**User Story:** As a visitor or crawler, I want a server-rendered meme page with correct metadata, image, tags, and recommendations.

#### Acceptance Criteria

1. WHEN `GET /meme/{id}/{slug}` resolves to an existing meme THEN the Page SHALL render the Meme_Card in page variant (always-visible controls, larger text styling), a screen-reader-only link to `/newest`, and a recommendations section with up to 4 memes fetched using the current recommendation source (newest first page, page size 4) and the localized recommendations heading.
2. THE Meme detail metadata SHALL include: title `{Metadata.title} | {meme.name}`; description `{Metadata.description} | {lowercased tags and name joined with " - "}` including duplicate tags/name deduplicated case-insensitively; `og:type=article`; `og:url` and canonical `https://qasrelmemez.com/meme/{id}/{slug}` using the computed Slug; `og:title`; `og:description`; and `og:image` using the meme image URL logic (`media_url` if it starts with `http`, otherwise prefixed with `https://imgs.qasrelmemez.com`).
3. WHEN the meme cannot be fetched for metadata or rendering THEN the Page SHALL still return 404 with the localized/fallback metadata behavior currently used, without crashing the Gateway.
4. THE custom 404 page SHALL display the existing English not-found copy and HTTP status 404.
5. THE recommendations cards SHALL show image, name, and first 4 tags, and link to the meme page path (`/meme/{id}/{name}` or the Slug path; current RecommendationCard links to `/meme/{id}/{meme.name}` and the server/route resolves it).
6. THE meme image SHALL render with its stored aspect ratio/dimensions, alt text `ميم | رياكشن | {name}`, responsive signed Image_Proxy_URLs for non-GIF images, and direct original-URL rendering for GIFs (without optimization), per Requirement 15.
7. THE Meme detail page SHALL show the banner and shell defined in Requirement 3.

### Requirement 7: Upload and Edit Meme Forms

**User Story:** As a visitor or admin, I want to upload and edit memes from modal dialogs with the same validation and feedback as today.

#### Acceptance Criteria

1. THE upload dialog SHALL be openable from the header Upload button and the mobile bottom navigation Upload action; opening it SHALL send the `open_upload_form` Analytics_Event.
2. THE upload dialog SHALL contain the localized title, description, duplicate-check reminder, offensive-content note, fields for name (required), tags (at least one, creatable, with async tag suggestions from `GET /api/tags/search?query=` after 3 characters and default options `فيلم`, `مسلسل`, `مسرحية`, `تمبلت`), image URL (optional valid URL), and image file (optional), plus cancel and submit controls and success/pending/error states.
3. THE form SHALL require either an image URL or an image file, SHALL enforce the existing `MAX_FILE_SIZE` (3 MiB) for files, SHALL validate that a file is a decodable image before upload, and SHALL show validation messages near invalid fields.
4. WHEN the form is valid and submitted THEN the browser SHALL send a `multipart/form-data` `POST /api/meme` request with a `meme` JSON part `{name, media_url, mime_type, tags}` and an optional `image` file part, matching current payload shape, and SHALL prevent duplicate submissions while loading.
5. WHEN the upload response is `application/json` THEN the dialog SHALL show the localized success state and, if the response contains an `id`, a link to `/meme/{id}`; WHEN the response is a non-JSON success response THEN the dialog SHALL show the pending/success state handling matching current behavior without showing a broken link.
6. WHEN the upload fails (HTTP error, size limit, disallowed URL, network error) THEN the dialog SHALL show the localized error title/description and icon without losing the page.
7. Closing or cancelling the upload dialog SHALL reset fields and state.
8. THE admin edit dialog SHALL be openable from admin timeline cards, prefill the existing name and tags, support name/tags/image URL/image file changes, submit `PATCH /api/admin/meme/{id}` as multipart form data with the `meme` JSON part containing `{name, media_url, mime_type, tags}` and bearer token, and show success/error states.
9. THE edit form SHALL validate image files with the same size/image checks and SHALL allow editing without replacing the image, matching current `Patch` behavior.
10. THE forms SHALL preserve the existing English/Arabic UI strings exposed by Localization keys under `uploadMeme` (labels, placeholders, notes, errors, success) and any hardcoded fallback strings currently shown for missing keys.

### Requirement 8: Meme Generator

**User Story:** As a visitor, I want the canvas meme generator to keep working after Next.js is removed.

#### Acceptance Criteria

1. WHEN `GET /generator` is requested THEN the Page SHALL render the localized generator title, subtitle, instructions with emphasis markup, controls card, and canvas preview in the initial HTML, with generator-specific SEO metadata.
2. WHEN the URL includes `?img={url}` THEN the generator SHALL load that image into the canvas and hide/omit the file upload input; otherwise it SHALL allow choosing an image file from the device.
3. THE generator SHALL preserve current canvas behavior: display width `min(window.innerWidth - 20, 700)`; height proportional to image; optional top/bottom padding of 20% of the scaled height; white background; `El Messiri` bold text drawing with black 2px outline; draggable text boxes clamped within the canvas; default text element `{x:100, y:100, fontSize:24, bgColor:"rgba(255,255,255,0)", color:"#ffffff"}`.
4. THE generator SHALL allow adding text boxes, editing each box's text, font size (range 0–60), text color, and background color with alpha support, and SHALL show a dashed selection border on hover.
5. Drag handling SHALL work with both mouse and touch events.
6. WHEN Download is clicked THEN the browser SHALL export the canvas as PNG, download it as `qasrelmemez_{sanitizedText}.png` when text exists or `qasrelmemez.png` otherwise, and send the `meme_generated` Analytics_Event with text element count and `source_url` when `img` was provided.
7. THE generator SHALL ensure the El Messiri font is loaded before drawing text on the canvas so exported images match the site font.
8. THE generator page SHALL be usable on mobile and desktop at the existing responsive widths.

### Requirement 9: Admin Panel

**User Story:** As an administrator, I want to log in, edit the banner, approve/delete pending memes, look up memes, and edit/delete memes in the timeline as I do today.

#### Acceptance Criteria

1. WHEN an unauthenticated visitor opens `/admin` THEN the Page SHALL show the admin login form (username, password, submit, error message) with `dir="ltr"`, and shall not expose admin-only data.
2. WHEN valid credentials are submitted THEN the browser SHALL call `POST /api/login` with HTTP Basic auth, store the returned `{token, role}` in `localStorage` under `user`, and reveal the Admin_Panel; invalid credentials SHALL show `Invalid username or password`.
3. THE Admin_Panel SHALL render with `dir="ltr"` and include: header with title and Logout button (clears `localStorage.user` and reloads), banner editor, pending approvals section, meme lookup form, and admin timeline.
4. THE banner editor SHALL load the current banner from `/api/banner`, show a live preview when text is non-empty, allow editing text, background color, and text color, and save/clear via `PUT /api/admin/banner` with JSON `{text, bgColor, fgColor}` and bearer authorization.
5. THE pending approvals section SHALL fetch `/api/admin/memes/pending` with bearer authorization, show loading/empty/list states and count, render each pending meme with image, name, comma-joined tags, Approve and Delete buttons; Approve SHALL call `PATCH /api/admin/meme/{id}/approve` and refresh on success; Delete SHALL confirm and call `DELETE /api/admin/meme/{id}` and refresh on success; failures SHALL alert the admin.
6. THE meme lookup form SHALL accept a meme ID or a URL (using the last non-empty path segment as ID), fetch the authenticated fragment `/partials/admin/meme/{id}` with bearer authorization, show the meme in an admin Timeline on success, and alert `Meme not found` on failure.
7. THE admin timeline SHALL load pages of 20 memes sorted by `most_downloaded` from the authenticated fragment `/partials/admin/memes` with bearer authorization, show download/share counts, Delete (confirm then `DELETE /api/admin/meme/{id}`), Edit (opens edit dialog), and the Meme_Card; infinite scrolling SHALL work as on the public timeline.
8. WHEN an API request returns 401 or token is absent THEN the Admin_Panel SHALL not show protected data; session/expiry handling SHALL fail safely toward the login state.
9. THE admin panel SHALL preserve its current layout, styling, and browser-only behavior without Next.js routing or React.
10. THE banner configuration written by the admin SHALL be reflected by server-rendered pages on subsequent requests (with existing 60-second caching expectations preserved or improved to immediate visibility).

### Requirement 10: Client-Side Interactions, Analytics, and Mobile Behavior

**User Story:** As a visitor, I want the interactive browser behaviors and analytics events to remain intact.

#### Acceptance Criteria

1. THE Web_UI SHALL include a minimal browser JavaScript layer for: timeline infinite scroll, Meme_Card download/share/edit controls, upload/edit dialogs, tag autocomplete, generator, admin panel, feedback modal, mobile bottom nav upload trigger, and search input focus scrolling.
2. THE Analytics_Event names SHALL be preserved: `open_upload_form`, `open_feedback_form`, `meme_download`, `meme_share`, `memes_search`, `meme_generated`.
3. WHEN JavaScript is disabled or fails to load THEN public reading flows SHALL still work: home, newest, search results/form submission, meme detail, tag/name links, and image rendering. Upload, generator, admin, and share/download enhancements MAY require JavaScript.
4. THE search input focus behavior on touch devices SHALL scroll the focused input just below the sticky header after a 300ms delay with a 16px gap, matching `scrollInputIntoView`.
5. THE mobile bottom navigation SHALL hide/show links based on the current pathname per Requirement 3 and open the upload dialog from its Upload action.
6. THE feedback modal SHALL open as an overlay with iframe and close button/backdrop click, and send `open_feedback_form`.
7. Browser interactions SHALL handle network failures gracefully without unhandled promise rejections or broken UI states.

### Requirement 11: SEO and Metadata Parity

**User Story:** As a site owner, I want search engines and social platforms to receive the same or better metadata from server-rendered HTML.

#### Acceptance Criteria

1. EVERY Page SHALL include a `<title>`, meta description, Open Graph `og:type`, `og:url`, `og:title`, `og:description`, `og:image`, and canonical link where specified below, rendered in the initial HTML `<head>` (no streaming metadata dependency).
2. Root/home metadata SHALL use `Metadata.title`, `Metadata.description`, `og:type=website`, `og:url=https://qasrelmemez.com`, image `https://qasrelmemez.com/og.png` (1200×630, alt `Qasr El Memez`), and canonical `https://qasrelmemez.com`.
3. Search metadata SHALL use title `{Metadata.title} - {query}` when a query is present (and `{Metadata.title}` when absent), `Metadata.description`, `og:url=https://qasrelmemez.com/search`, and canonical `https://qasrelmemez.com/search` with `?query={encodedQuery}` when query is present.
4. Generator metadata SHALL use `generatorMetadata.title`, `generatorMetadata.description`, `og:type=website`, `og:url=https://qasrelmemez.com/generator`, `og:image=https://qasrelmemez.com/og.png`, and canonical `https://qasrelmemez.com/generator`.
5. Meme detail metadata SHALL follow Requirement 6; fallback metadata on fetch failure SHALL use `Qasr El Memez | قصر الميمز`, `Metadata.description`, and canonical `https://qasrelmemez.com/meme/{id}` when applicable.
6. `/newest` SHALL render `<meta name="robots" content="noindex, follow">` and SHALL omit/emit no canonical link (`canonical: null` behavior).
7. Meme pages and home SHALL include internal links to `/newest` (screen-reader-only, as today).
8. `/robots.txt` SHALL preserve the exact existing content served in production (the nginx/project `robots.txt` rules including Twitterbot/Googlebot/Googlebot-Image/MSNBot-Media/facebookexternalhit/Bingbot/ia_archiver entries and crawl-delay).
9. HTML error pages SHALL return appropriate 404 status codes; redirects SHALL return 308 status codes; successful pages SHALL return 200.
10. THE Page `<head>` SHALL include favicon reference and render correctly for RTL Arabic.

### Requirement 12: Styling, Assets, and Fonts

**User Story:** As a visitor, I want the site to look the same with no Node-based asset pipeline required at runtime.

#### Acceptance Criteria

1. THE Web_UI SHALL reproduce the existing Tailwind-based dark theme tokens, typography, spacing, card styles, button styles, dialog styles, animations (`fade-in-scale`), responsive breakpoints, and layout classes from `globals.css`, `tailwind.config.ts`, and existing components.
2. THE El Messiri font (weight 500, Arabic and Latin subsets) SHALL be self-hosted and loaded via `@font-face` with appropriate `unicode-range`/fallback so text and canvas rendering match current appearance.
3. THE existing public images (`logo.png`, `hero.png`, `hero_search.jpeg`, `ali_rabi3.jpg`, `og.png`, `favicon.ico`) SHALL remain available at their current URL paths with equivalent cache behavior.
4. Icons currently provided by `lucide-react` (e.g., search, mail, upload, square-plus, home, download, share, clipboard-check, pencil-line, trash, edit, loader, plus, triangle-alert, x, chevron-left/right, languages, download, etc.) SHALL be rendered as inline or static SVGs matching their visual appearance and sizes.
5. Static assets SHALL be cache-busted/fingerprinted or served with appropriate immutable cache headers; HTML pages SHALL be gzip-compressed when the client accepts gzip.
6. CSS SHALL be precompiled during the build; the Gateway SHALL NOT depend on a Tailwind CDN or runtime CSS compilation.

### Requirement 13: Localization and RTL

**User Story:** As an Arabic-speaking visitor, I want the site copy and RTL direction preserved exactly.

#### Acceptance Criteria

1. THE Active_Locale SHALL remain Arabic (`ar`), default, unprefixed URLs, and RTL document direction; all existing Arabic strings from `client/localization/ar.json` SHALL be available to templates and browser scripts, including the `Metadata`, `generatorMetadata`, `Home`, `search`, `uploadMeme`, `memeGenerator`, and `MemePage` namespaces.
2. THE site SHALL NOT expose a locale switcher, English locale routes, or `/en`/`/en/*` redirect endpoints; those paths SHALL be handled by the standard 404 fallback.
3. `client/localization/en.json` MAY be preserved as reference/archived copy or migrated into the server localization directory, but SHALL NOT change routing/default behavior.
4. Arabic layout SHALL remain RTL for page content and banner, while the header, footer, admin panel, and specific tag directions preserve the current explicit `dir` attributes (`ltr` on header/footer/admin, per-tag RTL detection for Arabic script).
5. Browser scripts that need translated strings SHALL receive them from server-rendered data attributes or embedded JSON rather than importing translations at runtime or fetching a locale API.

### Requirement 14: Security, Performance, Operations, and Testing

**User Story:** As a maintainer, I want the server-rendered implementation to be safe, fast, maintainable, and verifiable before removing Next.js.

#### Acceptance Criteria

1. ALL user-controlled values in templates (meme names, tags, search queries, banner text, URLs, error messages) SHALL be contextually escaped by `html/template`; only trusted, sanitized constructs MAY be marked as safe HTML; banner URLs SHALL be validated to be `http(s)` before link rendering.
2. Existing backend validation SHALL remain enforced: upload size limit, MIME sniffing, image decode validation, URL whitelist, UUID validation, admin JWT authorization, rate limiting, and engagement browser-request validation.
3. THE Gateway SHALL preserve CORS behavior required by the existing same-origin site and API clients while serving HTML on the same origin; browser scripts SHALL use relative `/api/...` URLs by default.
4. THE Gateway SHALL return HTML `Content-Type: text/html; charset=utf-8`, set appropriate cache headers, and compress HTML and fragments with gzip for clients that accept it.
5. Page rendering SHALL reuse the Gateway's existing service layer/caching instead of making HTTP loopback calls to its own JSON API, avoiding added latency and port dependency.
6. Configuration currently provided through `NEXT_PUBLIC_*` variables SHALL move to Gateway runtime configuration/environment variables (API/site base URL, Google Analytics tag, feedback form URL, image proxy URL/key/salt/allowed sources) with documented defaults; production secrets SHALL NOT be exposed to browser templates.
7. THE Gateway SHALL not break existing JSON API tests and SHALL add tests covering: route dispatch and status codes; `/en` 404 fallback and `/meme/{id}` redirects; Slug generation (all existing Jest test cases, including Arabic and emoji cases); HTML escaping; page rendering for home, newest, search, meme detail, 404, generator, admin; timeline/search empty and error states; upload/edit/banner/admin endpoint compatibility; HTML fragment pagination; static asset serving; imgproxy URL signing/presets, picture/srcset rendering, GIF bypass, original-URL preservation for download/share/OG/generator, and `/_img/*` proxy forwarding/error handling.
8. Browser-side behavior SHALL be smoke-tested (manual checklist and/or automated browser tests) for timeline infinite scroll, search, meme download/share, upload dialog, generator export, admin login/approve/edit/delete, mobile nav, RTL layout, optimized image loading/responsiveness, and metadata in raw HTML responses.
9. THE production rollout SHALL be reversible: the existing Next.js deployment can be restored via reverse-proxy switch until the server-rendered site is verified; after verification, the `client` container/image/workflow SHALL be removed. The original `client/` directory SHALL be preserved untouched in the repository (per user instruction) and SHALL NOT be built or deployed.
10. THE Gateway image SHALL build and run without Node.js installed at runtime, and the production stack SHALL run the Gateway with the pinned imgproxy sidecar; build-time asset compilation and sidecar configuration SHALL be documented and reproducible.

### Requirement 15: Image Resizing and Delivery with imgproxy

**User Story:** As a visitor, I want meme images resized, served in modern formats, and delivered efficiently so that removing Next.js does not regress image performance.

#### Acceptance Criteria

1. THE production stack SHALL include a pinned OSS imgproxy container as the Image_Resizing_Service, reachable only on the internal container network, with the Gateway exposing signed image URLs at `/_img/*` under the public site origin.
2. THE Gateway SHALL generate deterministic, signed imgproxy URLs using server-only key/salt configuration and SHALL restrict imgproxy source URLs to configured image origins (the R2 public image host and configured development origins), rejecting other sources.
3. THE Image_Resizing_Service SHALL be configured to disable local filesystem image serving and reject private/loopback/link-local source addresses in production, with allowed source prefixes including a trailing slash, bounded source size/resolution/processing time, and processing options restricted to those required for resizing/format conversion.
4. NON-GIF meme images SHALL render through `<picture>`/`<img>` markup with responsive `srcset`/`sizes` variants at multiple widths (card, detail, recommendation sizes) and AVIF, WebP, and fallback-format sources, where the source image host is allowed; if a stored image URL uses an unconfigured host, the template SHALL fall back to a direct original `<img>` URL rather than emitting a broken proxy URL.
5. THE first visible images SHALL remain eager/high priority where applicable and later images lazy/async, with `width`/`height` attributes and existing alt text preserved.
6. GIF meme images SHALL bypass the Image_Resizing_Service and render directly from the original URL, matching current unoptimized behavior and preserving animation.
7. Download and share actions, the generator `?img=` prefill, `og:image`, and admin pending thumbnails (which are currently unoptimized) SHALL continue to use the original image URL so full-resolution downloads and exports are unchanged; upload preview `blob:` URLs SHALL remain direct `<img>` elements.
8. Image URLs and format variants SHALL be cacheable at Cloudflare's edge without application-level image caching in the Gateway; imgproxy SHALL return long-lived cache headers, and explicit format URLs SHALL be used rather than relying on `Accept`-based format negotiation so Cloudflare cache keys do not need header variation. No custom disk/Redis image cache or gateway-side resizer SHALL be introduced.
9. WHEN an image request to the Image_Resizing_Service fails THEN page rendering, navigation, and non-image functionality SHALL continue to work; the broken image SHALL degrade gracefully without breaking the page or API.
10. THE Gateway SHALL expose signed URL generation and proxy handling only for `/_img/*`; existing `/imgs/*` behavior and URLs SHALL remain unchanged.

## Out of Scope

- Adding new product features beyond those described above (e.g., changing search ranking, adding new sort controls, building a recommendation endpoint, adding sitemaps, adding new locales).
- Database schema changes and MemeService gRPC API changes.
- Changing the public JSON API contract, auth scheme, or image storage/R2 layout.
- Implementing a custom image resizer (Go/libvips bindings or ffmpeg), an application-level image cache, or image transformations beyond resizing/format conversion.

## Dependencies and Assumptions

- The Go Gateway already has access to the `MemeServiceClient` interface (gRPC or in-process implementation) and can call `GetMeme`, `GetTimelineMemes`, `SearchMemes`, `SearchTags`, upload/delete/update/approve, and engagement increment methods directly.
- The existing `client/` directory is the source of truth for UI markup, styling, translations, and metadata until it is removed.
- Production currently serves `/` through nginx to `nextjs-client:3000` and `/api` and `/imgs` to `memeDB_gateway:8080`; the migration assumes nginx can be pointed at the Gateway for `/`.
- Production images are publicly reachable at `https://imgs.qasrelmemez.com/imgs/*` (R2 custom domain) and Cloudflare handles edge caching for the site; no application-level image cache is required.
- The Gateway and Image_Resizing_Service run in the same Compose network and can reach the public image host for source images.
- The `/admin` route in the Next.js app is fronted at `/admin` on the site (not to be confused with `/api/admin/*` gateway endpoints).
