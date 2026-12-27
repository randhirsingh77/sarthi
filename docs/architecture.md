# Architecture

Sarthi is a scoped, original AI chat app for Indian students and
job-seekers: one chat window for several LLM providers, with study and
placement-prep modes that the reference product (LibreChat) does not have.
It is not a copy of LibreChat — LibreChat is the reference for the feature
list and the architecture shape only. This doc describes the design as
built.

## Stack

| Layer | Choice |
|---|---|
| Frontend | React + TypeScript (Vite) |
| Backend | Express + TypeScript (Node.js) |
| Database | MongoDB (Mongoose) |
| AI providers | Gemini first, then Groq and OpenRouter (all on free tiers) |
| Streaming | Server-Sent Events (SSE) |
| Deployment | Client static (Vercel/GitHub Pages), API on Render |

## Layout

Monorepo-lite — one repo, two packages, no workspace tooling:

```
sarthi/
  client/     # React + TypeScript chat UI
  server/     # Express + TypeScript API
  docs/       # architecture.md (this file), features.md, roadmap.md, providers.md
```

TypeScript strict on both sides. API keys live only in the server
environment — never in the frontend or in Git. With no keys configured
the server runs in demo mode (mock provider + optional in-memory
MongoDB), so the whole app is tryable before any account exists.

## How a chat message flows

1. The user sends a message; the client POSTs to the API (nothing is
   saved locally as the source of truth).
2. The API checks the user's daily token/request budget, saves the user
   message, and calls the selected provider adapter with the history
   (truncated to that model's context budget).
3. The provider streams tokens; the API forwards them as SSE
   (`meta` → `token` → `done`), so the answer renders token by token.
4. When the stream ends, the API saves the assistant message with token
   usage and estimated ₹ cost, and records the day's usage.

## Why SSE, not WebSockets

Chat replies are one-way: server to client. SSE runs over plain HTTP,
works through proxies, and needs no socket server. The client uses
fetch + ReadableStream rather than EventSource because chat is a POST
with an auth header and a Stop button. Stop aborts the fetch; the server
aborts the provider request and saves the partial message marked stopped.
Regenerate re-runs the last prompt. A provider failure before the first
token falls back to the next provider; mid-stream failure saves the
partial and shows a clean error with Retry.

## Provider adapter pattern

The chat code never talks to Gemini or Groq directly. It talks to one
interface — `streamChat(messages, options)` yielding tokens then usage —
with one adapter per provider (Gemini, an OpenAI-compatible adapter for
Groq/OpenRouter, and a deterministic mock for demo mode and tests).
Adding a model means adding a catalog entry or an adapter; the UI and
database never change. See `providers.md`.

## API shape

REST under `/api`, JWT-protected except register/login/health/models:

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` |
| Conversations | `GET/POST /conversations` (`?q=` search), `GET/PATCH/DELETE /conversations/:id` |
| Chat (SSE) | `POST /conversations/:id/messages`, `.../regenerate`, `.../transform` |
| Presets | `GET/POST /presets`, `PATCH/DELETE /presets/:id` |
| Models | `GET /models` |
| Usage | `GET /usage/today`, `GET /usage/history` |
| Tools | `POST/GET /tools/resume-jd`, `DELETE /tools/resume-jd/:id` |

Conversations are always filtered by the user id from the verified
token — never by a user id taken from the request body.

## Authentication

Bcrypt-hashed passwords, a 15-minute JWT access token kept in memory on
the client, and a rotating refresh token in an httpOnly cookie (stored
hashed server-side; reuse of an old token revokes all sessions).

## MongoDB schemas

- **User** — name, unique email, passwordHash.
- **RefreshToken** — userId, token hash, expiry, revokedAt.
- **Conversation** — userId (indexed with updatedAt), title (derived
  locally from the first message), model, presetId, message count,
  total ₹ cost.
- **Message** — conversationId, role, markdown content (text-indexed for
  search), model/provider, prompt/completion tokens, ₹ cost estimate,
  mode, stopped flag.
- **Preset** — userId, name, description, systemPrompt, model. Built-in
  presets (Study Tutor, Exam Prep, Mock Interview, Hinglish Dost, Code
  Mentor, Placement Prep) live in code.
- **UsageRecord** — userId + date (Asia/Kolkata), tokens, requests, ₹
  cost; unique per user per day. Drives the budget meter and the
  pre-call budget check.
- **Analysis** — resume-vs-JD results: score, matched/missing skills,
  fixes, summary.

## Token and ₹ cost tracking

Providers report usage; the API stores it per message and estimates ₹
cost from a static price table (labelled an estimate — free tiers cost
₹0, the number shows equivalent paid value). Daily aggregates feed the
budget meter and ₹ smart routing: simple questions go to a fast model,
hard ones (coding, interviews, long answers) to a strong one, and the
rationed strongest model is never picked automatically.

## Long conversations

History is truncated to each model's context budget (approximate tokens
= characters/4), always keeping the latest message. Groq's free tier has
a small per-minute token cap, so it receives a shorter history.

## Security notes

- **API keys**: server environment only; the browser never sees them.
- **Markdown/XSS**: rendered with react-markdown, no raw HTML.
- **Quota abuse**: per-user daily token + request budgets checked before
  each call; one user cannot burn the whole free tier.
- **Ownership**: every read/write is scoped to the token's user id;
  another user's resources return 404, not 403.

## Testing

Vitest + Supertest against an in-memory MongoDB with the mock provider
adapter — deterministic, no API spend. Covering auth (including refresh
rotation/reuse), conversation CRUD and ownership isolation, search, SSE
chat, budgets, presets, resume-JD, cost math, routing, and provider
fallback with fake adapters.

## Deliberately not in v1

Real RAG/vector search, AI agents/MCP, a code-interpreter sandbox, image
generation, SSO/LDAP, an admin panel, and paid speech APIs.

## Related docs

- `features.md` — the feature list and what is built.
- `providers.md` — the provider layer.
- `roadmap.md` — product phases.
