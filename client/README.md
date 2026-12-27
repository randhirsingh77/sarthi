# Sarthi client

My React + TypeScript chat UI for Sarthi (Vite). It talks only to the
Sarthi API — provider keys never reach the browser.

## Run

```bash
npm install
npm run dev        # http://localhost:5173, /api proxied to localhost:5000
npm run build      # typecheck + production build into dist/
```

Start the server first (see `../server/README.md`). For a deployed API,
set `VITE_API_BASE` (see `.env.example`); it defaults to `/api`.

## Layout

```
src/
  main.tsx            entry
  App.tsx             routes: /login, /register, / (chat), /resume-jd
  index.css           design system (marigold accent, dark sidebar, responsive)
  api/client.ts       fetch wrapper, in-memory access token, refresh-on-401,
                      SSE streaming parser with abort (Stop)
  context/            auth session state
  pages/              Login, Register, Chat, ResumeJd
  components/         Sidebar, MessageView (markdown), Composer, ModelPicker,
                      UsageMeter, MockInterviewModal, icons
```

Notes I care about: the access token lives in memory only (never
localStorage), the session restores from the httpOnly refresh cookie,
markdown renders without raw HTML, and streaming uses fetch +
ReadableStream rather than EventSource because chat is a POST with an
auth header and a Stop button.
