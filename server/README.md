# Sarthi server

My Express + TypeScript API for Sarthi. It owns auth, conversations,
presets, usage budgets, and every AI call — the browser never sees a
provider key.

## Run

```bash
npm install
npm run dev        # tsx watch, http://localhost:5000
npm test           # vitest + supertest (mock provider, in-memory MongoDB)
npm run typecheck
npm run build && npm start
```

With no `.env` at all it boots in demo mode: mock provider answers and an
in-memory MongoDB holds data until restart. Copy `.env.example` to `.env`
for real providers and a persistent database; every variable is documented
there.

## Layout

```
src/
  index.ts        boot: db connect, listen
  app.ts          express app factory (tests use this, no listen)
  config.ts       env reading, demo-mode detection
  db.ts           mongoose connect / in-memory fallback
  models/         User, RefreshToken, Conversation, Message, Preset,
                  UsageRecord, Analysis
  middleware/     auth (Bearer JWT), error shape
  providers/      catalog, mock, gemini, openai-compatible (groq/openrouter),
                  selection + fallback + smart-routing glue
  services/       cost, usage budgets, prompts (presets + modes), router, title
  routes/         auth, conversations, chat (SSE), presets, models, usage, tools
  utils/          jwt, sse, http errors
tests/            unit + API suites
```

## API summary

All under `/api`, JSON errors as `{error:{code,message}}`, everything
except register/login/health/models behind a Bearer access token
(15 min; rotating httpOnly refresh cookie at `/api/auth`).

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` |
| Conversations | `GET/POST /conversations` (`?q=` search), `GET/PATCH/DELETE /conversations/:id` |
| Chat (SSE) | `POST /conversations/:id/messages`, `.../regenerate`, `.../transform` |
| Presets | `GET/POST /presets`, `PATCH/DELETE /presets/:id` |
| Models | `GET /models` (catalog + availability + demo flag) |
| Usage | `GET /usage/today`, `GET /usage/history?days=7` |
| Tools | `POST/GET /tools/resume-jd`, `DELETE /tools/resume-jd/:id` |
| Health | `GET /health` |

Chat streams `meta` → `token`* → `done` (or `error`) SSE events. Daily
per-user token/request budgets are checked before any provider call and
return a plain 429 when finished.
