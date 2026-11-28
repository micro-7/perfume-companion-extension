# Tasks

## 1. Baseline

- [x] 1.1 Before any change, record the current results: `npm test` (400 tests), `npm run build`, `node e2e/phase23.mjs` (59 checks without Ollama), and `node e2e/phase1.mjs` with the temporary test Ollama on port 11435 (22 checks); verify all pass so later failures can only come from this change

## 2. Settings and secrets

- [x] 2.1 Add `groqApiKey`, `groqModel` (default `openai/gpt-oss-120b`), `openrouterApiKey`, `openrouterModel` (default `openrouter/free`) to `Settings` and `DEFAULT_SETTINGS`; verify with a settings unit test that old saved settings without these fields load with empty keys and the default models, and the existing settings tests still pass
- [x] 2.2 Extend `scripts/check-no-secrets.mjs` with the `gsk_` and `sk-or-` key patterns; verify `npm run build` still passes and that a temporary file containing a fake `gsk_…` key in `src/` makes it fail (then remove the file)
- [x] 2.3 Add `https://api.groq.com/*` and `https://openrouter.ai/*` to `host_permissions` in `public/manifest.json`; verify the built `dist/manifest.json` contains them

## 3. OpenAI-compatible client

- [x] 3.1 Create `src/llm/openaiCompat.ts`: chat request with Bearer key, `response_format: json_object`, the schema and "JSON only" in the system prompt, 45 s timeout, answer read through `extractJson`; on a 400 that rejects `response_format`, repeat once without it; verify with unit tests using a fake fetch (request URL, headers and body; JSON answer; fenced JSON answer)
- [x] 3.2 Map responses to errors: 429 → `QuotaExceededError` with `retry-after` (default 60 s), 401/403 → new `ProviderKeyError(provider)`, 5xx / timeout / no connection → `ServerError`, empty or non-JSON answer → `BadResponseError`; verify each with a unit test

## 4. Router chain

- [x] 4.1 Extend `Provider` to `'gemini' | 'groq' | 'openrouter' | 'ollama'` and add the chain Gemini → Groq → OpenRouter → Ollama in `src/llm/index.ts`, leaving the Gemini code path and the Ollama call unchanged; skip an AI without a key; verify all existing `index.test.ts` tests pass unchanged
- [x] 4.2 Give Groq and OpenRouter each their own cooldown (kept like Gemini's) and rate limiter (25/min and 18/min); quota error → cooldown + next AI; server error/timeout → next AI without cooldown; verify with unit tests for each spec scenario ("Groq out of quota", "Groq busy once", "Gemini out of quota, Groq out of quota", "Only OpenRouter set up")
- [x] 4.3 On `ProviderKeyError`, skip that AI and report it in a new optional `rejectedKeys` field of `LlmResult`; a rejected Gemini key still throws as today; verify with unit tests ("Wrong Groq key", "A bad key is still shown")
- [x] 4.4 Never send web-search (grounding) requests to Groq or OpenRouter; verify with a unit test that a grounded request during a Gemini cooldown with a Groq key set throws `SearchUnavailableError` and makes no Groq call
- [x] 4.5 Extend `NoProviderError` and `describeError` to name the AIs that were tried and why; verify the existing message tests pass unchanged when no Groq/OpenRouter key is set, plus a new test for the message when all four fail

## 5. Session, badge and warning

- [x] 5.1 Send `provider:fallback` with the provider for each non-Gemini AI the first time it answers in a lookup, and `provider:keyRejected` for each provider in `rejectedKeys`; verify with session unit tests
- [x] 5.2 Panel: badge built from the set of non-Gemini AIs that answered ("Using Groq", "Using OpenRouter", "Using local model", or joined with ", "); one warning line per rejected key ("Groq rejected its key. Check it in Options."); reset both on a new lookup; verify with panel unit tests, including that a lookup answered only by the local model still shows exactly "Using local model"

## 6. Saving and detection checks

- [x] 6.1 Verify with unit tests that notes and dupe lists answered by Groq or OpenRouter are saved and those answered by Ollama are still not saved (no code change expected in `notes.ts` and `dupes/orchestrate.ts`)
- [x] 6.2 In `detect.ts`, apply the checks to every non-Gemini answer (`provider !== 'gemini'`); verify with unit tests for the spec scenarios ("OpenRouter names a perfume from the sidebar", "Groq gives another product's price") and that all existing detection tests, including the Gemini ones, still pass

## 7. Options page

- [x] 7.1 Add Groq and OpenRouter sections between Gemini and Ollama in `src/options.html`, each with masked key, Replace key, Remove key, model field and Test button, reusing the Gemini key logic through a shared helper; Ollama last; verify in the browser test that the sections appear in order and that Remove key deletes the key at once and survives a reload
- [x] 7.2 Test button: one tiny JSON request, reporting "works", "key rejected", "out of quota" or the error; verify in the browser test with scripted answers for each case

## 8. Browser tests

- [x] 8.1 In `e2e/phase23.mjs`, script Groq and OpenRouter with `context.route` like Gemini; add checks: Gemini 429 → Groq answers and badge "Using Groq"; Gemini and Groq 429 → OpenRouter answers; Groq 401 → next AI plus the key warning; no Groq/OpenRouter key → behaviour as before; verify the new checks pass and all previous checks still pass
- [x] 8.2 Run the full regression: `npm test`, `npm run build`, `node e2e/phase23.mjs`, and `node e2e/phase1.mjs` with the temporary test Ollama (stopped afterwards); verify every check passes with counts at least the baseline from 1.1

## 9. Documentation and release

- [x] 9.1 Update `README.md`: first-time setup and "Set up the AI" describe Groq and OpenRouter as optional, how to get each free key, the fallback order, the badge, and that page text goes to whichever AI answers; verify every link and default model name in it matches the code
- [x] 9.2 Update `Perfume Companion – Chrome Extension Spec.md` (Technical Notes and Decisions) with the fallback chain and the privacy note; verify it matches the specs of this change
- [x] 9.3 Bump the version to 1.1.0 in `public/manifest.json`, `package.json` and the lockfile; verify the Options footer shows "Version 1.1.0"
- [x] 9.4 Build, zip the contents of `dist/` with `manifest.json` at the root as `perfume-companion-v1.1.0.zip`, and verify the zip matches `dist/` file for file and contains no key (Gemini, Groq or OpenRouter patterns, or the user's own key)
- [ ] 9.5 Update the zip name in the README install steps, commit (author micro-7 only, no co-author line) and push; create GitHub release v1.1.0 with the zip and notes (new optional AIs, new site permissions applied on reload); verify the release is marked latest and the downloaded zip matches the built one

## Workflow follow-up

- Archive the change (`openspec archive add-groq-openrouter`) after the user confirms it works in their own Chrome, then verify `openspec validate --specs --strict` passes.
