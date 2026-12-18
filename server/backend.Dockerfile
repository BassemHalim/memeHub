# syntax=docker/dockerfile:1

# Build stage
# The gateway embeds templates, browser scripts, fonts, public images, and the
# committed Tailwind output (internal/web/static/css/app.css) via //go:embed,
# so no Node.js/Next.js build step is needed. Run `make web-assets` before
# building the image if the CSS source changed.
FROM golang:1.25-alpine AS builder
WORKDIR /src

ENV CGO_ENABLED=0 \
    GOOS=linux

# Cache module downloads separately from the source tree.
COPY go.mod go.sum ./
RUN go mod download

# Copy the whole server build context (cmd/, internal/, ...). internal/web is
# required because templates/static/i18n/assets are embedded by the Go build.
COPY . .

# The compiled CSS is committed source-of-truth; fail early with a useful
# message instead of a confusing go:embed error when it is missing.
RUN test -s internal/web/static/css/app.css || \
    (echo "internal/web/static/css/app.css is missing or empty; run 'make web-assets' and commit the result" >&2 && exit 1)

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
