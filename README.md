# Santorini Battle

Santorini Battle is a web implementation of vanilla Santorini with local play, websocket rooms, spectators, chat, and optional OpenRouter-backed CPU players.

## Development

```bash
pnpm install
pnpm dev
```

The web client runs on `http://localhost:5173` and proxies API/websocket traffic to the server on `http://localhost:4173`.

## Docker

```bash
docker compose up --build
```

The production server listens on port `4173`. Put nginx in front of it and enable websocket forwarding.
