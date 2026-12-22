# syntax=docker/dockerfile:1

# Build the minified browser script from its TypeScript source. This runs in a
# temporary build stage only; the final production image remains Go-only
# (no Deno/Node).
FROM denoland/deno:alpine-2.9.7 AS web-assets
WORKDIR /src

COPY deno.json ./
COPY web-src/js/app.ts ./web-src/js/app.ts
RUN mkdir -p internal/web/static/js && \
    deno task check:web && \
    deno task build:web

# Build stage
# The gateway embeds templates, browser scripts, fonts, public images, and the
# committed Tailwind output (internal/web/static/css/app.css) via //go:embed,
# so no Node.js/Next.js build step is needed. Run `make web-assets` before
# building the image if the CSS source changed. Browser scripts are regenerated
# from web-src/js/app.ts in the web-assets stage above.
FROM golang:1.26-alpine AS builder
WORKDIR /src

ENV CGO_ENABLED=0 \
    GOOS=linux

# Cache module downloads separately from the source tree.
COPY go.mod go.sum ./
RUN go mod download

# Copy the whole server build context (cmd/, internal/, ...). internal/web is
# required because templates/static/i18n/assets are embedded by the Go build.
COPY . .

# Always embed JS compiled from the current TypeScript source, even if the
# committed app.js is stale.
COPY --from=web-assets /src/internal/web/static/js/app.js ./internal/web/static/js/app.js

# The compiled CSS is committed source-of-truth; fail early with a useful
# message instead of a confusing go:embed error when it is missing.
RUN test -s internal/web/static/css/app.css || \
    (echo "internal/web/static/css/app.css is missing or empty; run 'make web-assets' and commit the result" >&2 && exit 1)
RUN test -s internal/web/static/js/app.js || \
    (echo "internal/web/static/js/app.js is missing or empty" >&2 && exit 1)

RUN go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/memesHub

# Final stage: Go binary only (plus CA certificates for outbound TLS and the
# images directory expected by the existing compose volume mounts).
FROM alpine:latest

WORKDIR /app

RUN apk add --no-cache ca-certificates && \
    mkdir -p /app/images

COPY --from=builder /out/server /app/server

EXPOSE 8080
CMD ["/app/server"]
