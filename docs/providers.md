# Providers

The provider layer is the one place that knows about Gemini, Groq and
OpenRouter. Everything above it — UI, API routes, database — talks to a
single interface.

## The adapter interface

```
streamChat(messages, options) -> stream of tokens, then usage
```

- `messages` is the history the API passes down: the system prompt from
  the active preset/mode, then user and assistant messages, truncated to
  the model's context budget.
- `options` carries the model, generation parameters, and an abort
  signal for the Stop button.
- The stream yields text tokens as they arrive, then a final usage
  record (prompt + completion tokens).

Adapters: Gemini (native REST + SSE), one OpenAI-compatible adapter
serving Groq and OpenRouter, and a deterministic mock used for demo mode
and tests. Adding a model is a catalog entry; adding a provider is one
adapter. The UI and database never change.

## Provider order and models

| Order | Provider | Models | Why |
|---|---|---|---|
| 1 | Gemini | `gemini-3.5-flash-lite` (default), `gemini-helium` (strong, rationed) | Best free quality; usable from day one without paying |
| 2 | Groq | `openai/gpt-oss-120b`, `openai/gpt-oss-20b` | Very fast; fallback when Gemini is down or rate-limited |
| 3 | OpenRouter | `openrouter/free` | Breadth of free models behind one endpoint; last resort |

Free tiers limit rate and scale, not quality — but the limits are real
and shared across the whole app (roughly: Gemini Flash-Lite ~500
requests/day, the strongest Gemini model ~20/day, Groq ~100/day,
OpenRouter ~50/day; providers change these and Google no longer
publishes exact numbers, so Gemini model ids are env-overridable).
That is why the strongest model is never picked automatically, why
per-user daily budgets exist, and why chat titles are derived locally
instead of burning a request.

## Fallback and smart routing

If a provider fails before the first token — down, timed out,
rate-limited — the layer falls back to the next provider instead of
failing the chat. Mid-stream failure saves the partial answer and shows
a clean error with Retry. Smart routing is the twin: on Auto, simple
questions go to a fast model and hard ones (coding, interviews, long
answers) to a strong one. Only free models ever appear in any fallback
list — a paid model in a fallback chain would silently bill.

## Keys live on the server only

API keys live only in the server environment. The browser never sees
them; all AI calls go through the Express API, which enforces login plus
per-user rate limits and daily budgets. With no keys at all, the mock
provider answers and the UI shows a demo-mode banner.

## Token and ₹ cost tracking

Providers report usage; I store it per message and estimate ₹ cost from
a static price table (an equivalent-paid-cost estimate — free tiers
cost ₹0). Daily aggregates drive the budget meter and the pre-call
budget check. Cost is visible, not a surprise.

## Privacy

Free-tier providers may use prompts to improve their models (Gemini's
free tier does). The UI says so plainly and tells users not to paste
sensitive personal data.

## Testing

Chat is tested with the mock adapter: a fake stream of chunks, so tests
assert saving, streaming format, budgets and error paths
deterministically, at zero API cost. Fallback is unit-tested with fake
adapters.

## Related docs

- `architecture.md` — the overall design.
- `features.md` — the feature list, including ₹ smart routing.
