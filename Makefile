.PHONY: dev test build up down logs backup seed
dev:      ; npm run dev
test:     ; npm test
# The build number is the commit count, so it goes up with every commit. It is shown at the bottom of the menu.
VERSION_ENV = APP_BUILD=$$(git rev-list --count HEAD) APP_COMMIT=$$(git rev-parse --short HEAD) APP_BUILT=$$(date +%Y-%m-%d)
build:    ; $(VERSION_ENV) docker compose build
up:       ; $(VERSION_ENV) docker compose up -d --build
down:     ; docker compose down
logs:     ; docker compose logs -f app
backup:   ; docker compose exec app node dist/backupCli.js
seed:     ; docker compose exec app node dist/seed.js
