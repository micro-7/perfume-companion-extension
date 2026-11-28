# Design

## Context

All AI calls go through one router (`src/llm/index.ts`, `createLlm().generate`). Today it tries Gemini (with its own rate limiter, 2 s/6 s retries on 5xx, 45 s timeout, a global quota cooldown and a separate web-search cooldown), then Ollama. Callers see `LlmResult.provider` (`'gemini' | 'ollama'`) and use it in three places:

- `session.ts` sends `provider:fallback` the first time a lookup gets an Ollama answer; the panel shows the fixed badge "Using local model".
- `notes.ts` and `dupes/orchestrate.ts` skip saving when any answer came from Ollama.
- `detect.ts` runs its local-model checks only when the answer came from Ollama.

Groq and OpenRouter both expose the OpenAI-style chat endpoint (`POST /v1/chat/completions` with `Authorization: Bearer <key>`): `https://api.groq.com/openai/v1/chat/completions` and `https://openrouter.ai/api/v1/chat/completions`. Their free tiers (about 1,000 requests a day per model on Groq; 50 a day on OpenRouter without paid credit) and their JSON-schema support vary by model.

## Goals / Non-Goals

**Goals:**
- Add the two providers without changing any behaviour when their keys are empty: every existing test keeps passing unchanged in meaning.
- Keep Gemini's path (requests, retries, cooldowns, web search) byte-for-byte the same.

**Non-Goals:**
- No web search on Groq or OpenRouter.
- No reordering or disabling of providers by the user beyond leaving a key empty.
- No paid OpenRouter features (credits, web plugin).

## Decisions

### 1. One OpenAI-compatible client for both
A new `src/llm/openaiCompat.ts` sends the chat request for either service, given base URL, key and model. Both services speak the same format, so one client means one set of tests.
*Alternative:* a client per service. Rejected: almost identical code.

### 2. JSON mode plus the schema in the prompt, not strict schema mode
The request sets `response_format: { type: "json_object" }` and the system prompt includes the expected JSON schema and "answer with JSON only". The answer goes through the existing `extractJson` and the request's own `parse`, with the existing one retry on an unreadable answer.
*Why not `json_schema` strict mode:* Groq documents it for selected models only, and users report it being ignored or rejected on `openai/gpt-oss-120b`; OpenRouter's support varies by model. JSON mode plus validation already works for Ollama.
*Fallback:* if a service answers 400 because the model does not support `response_format`, the client repeats the request once without it (the prompt still asks for JSON).

### 3. Error mapping matches the Gemini/Ollama rules
| Response | Error | Router action |
|---|---|---|
| 429 | `QuotaExceededError` (retry time from `retry-after`, default 60 s) | cooldown for that service only, next AI |
| 401 / 403 | `ProviderKeyError(provider)` (new) | skip for this lookup, warning to the panel, next AI |
| 5xx, timeout (45 s), no connection | `ServerError` | next AI for this request, no cooldown |
| unreadable JSON | `BadResponseError` | existing one retry, then the next AI (an error is shown only if no AI is left) |

No 2 s/6 s retry loop for Groq/OpenRouter: the next AI is the faster recovery, and retrying spends their small daily quota.

### 4. Router: an ordered chain
`generate` becomes: Gemini (unchanged code, unchanged rule that a bad Gemini key is shown, not hidden) → for each of Groq, OpenRouter: skip if no key or in cooldown, else try → Ollama (unchanged). Each service gets its own cooldown time kept in `chrome.storage.session` like Gemini's, and its own rate limiter (Groq 25/min, OpenRouter 18/min, both under their published per-minute caps). `Provider` becomes `'gemini' | 'groq' | 'openrouter' | 'ollama'`. `NoProviderError` lists which AIs were tried and why, so the panel message stays specific.

### 5. Badge and key warning
`provider:fallback` gains a `provider` field. The panel keeps a set of the non-Gemini AIs that answered during the lookup and renders "Using Groq", "Using OpenRouter", "Using local model", or several joined ("Using Groq, local model"). The router reports a rejected key with the answer: `LlmResult` gains an optional `rejectedKeys` list (the providers skipped because their key was refused), and the session turns each into a new `provider:keyRejected` message; the panel shows one short line under the badge ("Groq rejected its key. Check it in Options.") once per lookup.

### 6. Saving and checks key off "local" vs "cloud", and "Gemini" vs "other"
- Saving: `notes.ts` and `dupes/orchestrate.ts` already test `provider === 'ollama'`; Groq and OpenRouter answers are therefore saved with no change there. A test pins this.
- Detection checks: `detect.ts` switches its condition from `provider === 'ollama'` to `provider !== 'gemini'`. Gemini behaviour is identical; Groq/OpenRouter get the checks.

### 7. Settings and Options
`Settings` gains `groqApiKey`, `groqModel` (default `openai/gpt-oss-120b`), `openrouterApiKey`, `openrouterModel` (default `openrouter/free`). Old saved settings merge with the defaults, so existing installs get empty keys (skipped). The options page reuses the Gemini key pattern (mask, Replace key, Remove key) through a small shared helper, and each section has a Test button that sends one tiny JSON request and reports "works", "key rejected", "out of quota" or the error.

### 8. Permissions and secrets
Add `https://api.groq.com/*` and `https://openrouter.ai/*` to `host_permissions`. Extend `scripts/check-no-secrets.mjs` with the `gsk_` and `sk-or-` key patterns.

## Risks / Trade-offs

- [Free model quality varies, especially `openrouter/free`, which picks a model at random] → answers go through the same validation as today, and detection gets the local-model checks (Decision 6).
- [The free models can change or disappear] → the model is a text field in Options; the Test button shows whether it still works.
- [Page text now also goes to Groq or OpenRouter when they answer] → only for users who saved those keys; README and product spec say so.
- [New host permissions] → for an unpacked install, reloading the extension applies them without a prompt; noted in the release notes.
- [A reasoning model on Groq can be slow] → the 45 s timeout moves the request on to the next AI.

## Migration Plan

Settings migrate by merge with defaults (no stored data is rewritten). Rollback is reinstalling v1.0.0; saved Groq/OpenRouter keys would simply be ignored by it. `CACHE_FORMAT` does not change: saved notes, dupes and prices stay valid.

## Open Questions

- Exact free per-minute limits move over time; the limiter values (25 and 18 per minute) can be tuned after real use without changing the specs.
