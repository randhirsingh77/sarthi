# Sarthi

An AI chat app for Indian students and job-seekers.

I built Sarthi by taking the concept from [LibreChat](https://github.com/danny-avila/LibreChat) — a self-hosted, multi-model AI chat interface — and scoping it down to what students and job-seekers in India actually need every day: study help, exam answers, and job preparation, with costs kept visible in rupees. LibreChat is my reference for features and architecture; all the code here is my own, written from scratch.

It runs entirely on free tiers. The models are strong — what free tiers limit is rate and scale, not quality — so the app is designed around spending a small daily request budget carefully: per-user budgets, smart routing, and a clear message when the day's quota is finished instead of a spinner that never ends.

## What it does

- **Multi-provider chat with streaming** — Gemini first, then Groq, then OpenRouter, behind one provider-adapter layer. If a provider is down or rate-limited, the next one answers. Replies stream token by token (SSE) with a Stop button and Regenerate.
- **Conversations** — save, rename, delete, and search (title and message content). Markdown rendering, no raw HTML injection.
- **Presets** — Study Tutor, Exam Prep, Mock Interview, Hinglish Dost, Code Mentor, Placement Prep, plus your own custom presets.
- **Token and ₹ cost tracking** — every message shows its tokens and estimated ₹ cost; a daily usage meter shows tokens, requests, and cost against your budget.
- **Accounts** — JWT auth with a short-lived access token and a rotating refresh cookie. Every conversation, preset, and usage record is scoped to its owner.

## Built for students and job-seekers

1. **Resume-vs-JD analyser** — paste your resume and a job description; get a match score, matched/missing skills, and concrete fixes. Analyses are saved so you can compare across applications.
2. **Mock Interview Mode** — pick a role and company type; the AI asks one question at a time, scores each answer against a rubric, and gives a final report when you end the interview.
3. **Exam-Answer Modes** — one tap rewrites any answer as a 5-mark short version, a 13-mark detailed version, or simple English.
4. **Hinglish / Samjhao** — a "Samjhao" button re-explains any answer in simple Hinglish, and a Hinglish mode answers that way from the start.
5. **₹ smart routing** — leave the model on Auto: simple questions go to a fast model, hard ones (coding, interviews, long answers) to a strong one, and the estimated ₹ cost is shown either way.

## Tech stack

- **Frontend:** React + TypeScript (Vite)
- **Backend:** Express + TypeScript (Node.js), proper layered structure — routes, services, providers, models, middleware
- **Database:** MongoDB (Mongoose)
- **Providers:** Gemini → Groq → OpenRouter free tiers behind one adapter interface; API keys live only in the server environment

Design details are in `docs/architecture.md`, the provider layer in `docs/providers.md`, and the feature list in `docs/features.md`.

## Run it locally

You need Node 20+. No API keys and no database are needed to try it — with nothing configured, the server runs in **demo mode** (built-in mock provider + in-memory MongoDB, data lost on restart).

```bash
# terminal 1 — API on http://localhost:5000
cd server
npm install
npm run dev

# terminal 2 — web app on http://localhost:5173
cd client
npm install
npm run dev
```

To use real models, copy `server/.env.example` to `server/.env` and fill in what you have — every key is optional, and the app uses whichever providers are configured:

| Variable | What it does |
|---|---|
| `GEMINI_API_KEY` | Free key from [AI Studio](https://aistudio.google.com/apikey) — the default provider |
| `GROQ_API_KEY` | Free key from [Groq Console](https://console.groq.com/keys) — fast fallback |
| `OPENROUTER_API_KEY` | Key from [OpenRouter](https://openrouter.ai/keys) — last-resort free models |
| `MONGODB_URI` | MongoDB connection string (a free Atlas cluster works); empty = in-memory demo DB |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Long random strings (`openssl rand -hex 32`) |
| `DAILY_TOKEN_BUDGET`, `DAILY_REQUEST_BUDGET` | Per-user daily caps across providers |

## Tests

```bash
cd server && npm test        # vitest + supertest, mock provider, in-memory MongoDB
cd server && npm run typecheck
cd client && npm run build   # typecheck + production build
```

The provider adapter is mocked in tests on purpose: real calls would make tests slow, flaky, and expensive.

## Deployment

The client is a static Vite build (Vercel or GitHub Pages; set `VITE_API_BASE` to the API URL). The server is a plain Express app (Render free tier works; set the env vars above and `CLIENT_ORIGIN` to the client's origin). Free hosting sleeps when idle, so the first request after a break can take a few seconds.

## Scope: essentials only

JWT auth, conversation CRUD, markdown chat UI, SSE streaming, provider adapters, presets, token/₹ cost tracking, search, and the five student/job-seeker features above.

## Deliberately out of scope for v1

Real RAG/vector search, AI agents/MCP, a code-interpreter sandbox, image generation, SSO, and an admin panel. Cutting these is a choice, not an oversight — the essentials done well beat a long feature list done thinly.

## Privacy note

Free-tier providers may use prompts to improve their models (Gemini's free tier does). Don't paste sensitive personal data — passwords, ID numbers, private documents — into any chat.

## License

MIT — see `LICENSE`.
