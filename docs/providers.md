# Providers

> Planning document. No code exists yet. This doc describes the provider layer —
> the part of the design that talks to the AI models — so the code can be written
> against it rather than improvised.

I want Sarthi to work with several AI models through one chat window, without the
chat code knowing which provider is answering. The provider layer is the one place
that knows about Gemini, Groq and OpenRouter. Everything above it — the UI, the API
routes, the database — talks to a single interface.

## The adapter interface

One interface, one adapter per provider:

```
sendMessage(messages, options) -> stream of tokens + usage
```

- `messages` is the conversation history the API passes down: the system prompt
  from the active preset, then the user and assistant messages so far.
- `options` carries the model, the generation parameters, and a way to stop the
  stream.
- The stream yields text tokens as they arrive, then a final usage record with
  the prompt and completion token counts.

Adding a model means adding an adapter behind this interface. The UI and the
database never change when a model is added — that is the whole point, and it is
the pattern the reference product (LibreChat) is built on.

## Provider order

| Order | Provider | Why |
|---|---|---|
| 1 | Gemini | First adapter. Free tier, so the app is usable from day one without paying for API calls. |
| 2 | Groq | Second adapter. Fast responses on its free tier, and a fallback when Gemini is down or rate-limited. |
| 3 | OpenRouter | Later. It speaks the OpenAI-compatible shape, so one adapter covers the many models behind it. |

Gemini first is a deliberate choice: the app has to work for students who will
not pay for a subscription, and the free tier is what makes that possible. Groq
comes next for speed and as a second source; OpenRouter last because its value is
breadth, not the core chat experience.

## Fallback

If a provider fails — down, timed out, rate-limited — the adapter layer can fall
back to the next provider instead of failing the chat outright. The user sees a
clean error message and a Retry button, never a spinner that runs forever. The
fallback is the reliability twin of the ₹ smart-routing feature: routing picks the
cheapest provider that can handle the task, fallback picks the next one that is
actually up.

## Keys live on the server only

API keys live only in the server `.env`. The browser never sees them — all AI
calls go through my Express API, which enforces login plus per-user rate limits
and daily token budgets. A key can never be stolen from the frontend because the
frontend never has one.

## Token and ₹ cost tracking

Provider responses include usage — prompt tokens and completion tokens. I store
those counts per message, and compute the estimated ₹ cost as tokens × the model's
price from a static price table. The counts are aggregated per user per day into a
UsageRecord, which drives the daily budget meter in the UI and the per-user budget
check the API runs before each call. Cost is visible, not a surprise: the same
records feed the ₹ smart-routing feature, which sends simple questions to a
cheap/fast model and hard ones (coding, interviews) to the strong model.

## Testing

I test the chat feature without spending API money by mocking the provider
adapter: a fake stream of chunks, so tests can assert saving, the streaming format
and the error paths deterministically. Mocking the provider is a deliberate choice
— real calls would make tests slow, flaky and expensive.

## Related docs

- `architecture.md` — the overall design; this doc expands its adapter-pattern section.
- `features.md` — the feature list, including ₹ smart routing.
- `roadmap.md` — the build roadmap.
