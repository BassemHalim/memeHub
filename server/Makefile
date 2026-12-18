.PHONY: db-up db-down server-up start stop gateway moderator web-assets

COMPOSE = sudo docker compose -f $(shell pwd)/docker-compose.yml

# Tailwind CSS standalone CLI (v3.4.x). No Node.js required. Install it from
# https://github.com/tailwindlabs/tailwindcss/releases and put it on PATH, or
# override, e.g. `make web-assets TAILWIND=./bin/tailwindcss`.
TAILWIND ?= tailwindcss

db-up:
	$(COMPOSE) up postgres -d
db-down:
	$(COMPOSE) stop postgres

server-up:
	ln -s config/config.yaml .
	export $(cat 'memeService/.env' | xargs) && go run cmd/memesHub/memesHub.go

docker-up:
	$(COMPOSE) up backend -d

local: db-up server-up

server: server-up

stop: db-down
	rm config.yaml

# Regenerate the committed/embedded stylesheet after changing templates,
# scripts, or web-src/styles/input.css. The generated
# internal/web/static/css/app.css is embedded by `go build` (and by the
# Docker build); it is not built at runtime.
web-assets:
	$(TAILWIND) -c web-src/tailwind.config.js -i web-src/styles/input.css -o internal/web/static/css/app.css --minify
