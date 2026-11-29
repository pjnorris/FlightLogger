.PHONY: dev test build up down logs backup seed
dev:      ; npm run dev
test:     ; npm test
build:    ; docker compose build
up:       ; docker compose up -d --build
down:     ; docker compose down
logs:     ; docker compose logs -f app
backup:   ; docker compose exec app node dist/backupCli.js
seed:     ; docker compose exec app node dist/seed.js
