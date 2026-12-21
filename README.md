# MemeHub

A microservice-based meme sharing platform for uploading and searching for relevant memes.

The choice to use a microservice architecture is for learning purposes and is not the most ideal choice.
The memeService currently stores the memes in R2

## Architecture:

![system designs](https://github.com/BassemHalim/memeDB/blob/master/docs/architecture_v1.excalidraw.png?raw=true)

The backend is made of 2 services:

-   **Gateway**: a single Go binary that serves the server-rendered web UI (embedded templates, CSS, scripts, fonts, and public images), the REST API, admin endpoints, and image serving.
-   **Image resizing sidecar**: a pinned internal-only `imgproxy` container used by the Gateway for signed `/_img/*` resizing requests.

## Local development

Prerequisites: Go 1.25, Docker, the [Tailwind CSS standalone CLI](https://github.com/tailwindlabs/tailwindcss/releases) (v3.4.x) on `PATH` (or pass `TAILWIND=/path/to/tailwindcss`), and [Deno](https://deno.com/) to edit the browser TypeScript source. No Node.js is required.

1. Run `make web-assets` in `server/` after changing Tailwind inputs/templates/scripts; this regenerates the committed, embedded `internal/web/static/css/app.css`. Run `make web-js` after changing `server/web-src/js/app.ts` (or `deno task build:web` from `server/`) for local/non-Docker builds; this type-checks and bundles/minifies the committed, embedded `internal/web/static/js/app.js`. Docker builds run the same TypeScript check/minify step automatically in a temporary Deno builder stage, so the image always embeds a fresh, minified `app.js`.
2. Start PostgreSQL with `make db-up`, then run the gateway with `make server-up` (or bring up the whole dev stack with `docker compose -f development.docker-compose.yml up --build`, which includes the `imgproxy` sidecar).
3. The gateway serves the site and API at `http://localhost:8080`. See `server/config/config.yaml.sample` for runtime configuration (`PUBLIC_BASE_URL`, `IMGPROXY_*`, analytics, feedback URL).

## Deployment

Build `server/backend.Dockerfile` from the `server/` context; it produces a Go-only Alpine image with the web assets embedded. Production Compose runs the backend plus the internal `ghcr.io/imgproxy/imgproxy:v4.0.27` sidecar on the internal network (no published imgproxy port). Set `IMGPROXY_KEY` and `IMGPROXY_SALT` (hex-encoded, matching on both services) and the other `PUBLIC_BASE_URL`/`IMGPROXY_*` variables via environment/secret; nginx proxies `/` and `/api`/`/imgs` to the gateway on port 8080.




