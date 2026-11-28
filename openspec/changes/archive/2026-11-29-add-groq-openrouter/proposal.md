# Proposal

## Why

A free Gemini key has a small daily limit per model, and one lookup uses a few dozen requests. When the limit runs out, the extension drops to the local Ollama model, which is slow on a typical laptop and makes more mistakes (or fails, if Ollama is not installed). Groq (about 1,000 free requests a day per model) and OpenRouter (free `:free` models) offer free cloud AIs that can take over in between, so a lookup stays fast and accurate after Gemini's limit is used up.

## What Changes

- Two new, optional cloud AIs: **Groq** (second AI) and **OpenRouter** (third AI). The fallback order becomes Gemini → Groq → OpenRouter → Ollama. An AI without a key is skipped, so with no Groq or OpenRouter key the extension behaves exactly as today.
- Options page: a section for Groq and one for OpenRouter between Gemini and Ollama, each with key (masked, Replace, Remove), model and a Test button. Ollama moves to the last place.
- Groq and OpenRouter take over for the same reasons Ollama does today: Gemini's quota ran out, or Gemini is busy, timed out or unreachable. A Groq or OpenRouter quota or busy error moves on to the next AI.
- A rejected Groq or OpenRouter key does not stop the lookup: that AI is skipped and the panel shows a short warning to check the key. (A rejected Gemini key still shows an error, as today.)
- The panel's badge names the AI that answered: "Using Groq", "Using OpenRouter", "Using local model".
- Notes and dupe lists answered by Groq or OpenRouter are saved like Gemini's; only the local model's stay unsaved.
- The checks that guard the local model's perfume detection (name in title or address, wrong price, second try) also apply to Groq and OpenRouter answers, because free models vary in quality. Gemini answers stay unchecked, as today.
- Google Search (blocked-shop prices, Fragrantica list from other sites) stays Gemini-only; Groq and OpenRouter have no free equivalent.
- The extension gets access to `api.groq.com` and `openrouter.ai`. No key is ever in the code.
- README, the product spec and the release are updated; released as **v1.1.0**.

## Capabilities

### New Capabilities

None. Groq and OpenRouter are new providers inside the existing AI layer.

### Modified Capabilities

- `llm-provider`: the fallback chain gains Groq and OpenRouter between Gemini and Ollama; new requirements for their keys and models, skipping a rejected key, the badge naming the AI, and Remove key no longer meaning "local model only".
- `notes-card`: notes from Groq and OpenRouter are saved like Gemini's.
- `dupe-suggestions`: dupe lists from Groq and OpenRouter are saved like Gemini's.
- `perfume-detection`: the detection checks that apply to the local model also apply to Groq and OpenRouter.

## Impact

- Code: `src/llm/` (new OpenAI-compatible client used by both, router fallback chain, errors and messages), `src/shared/settings.ts` (new keys and models), `src/options.html` and `src/options/main.ts` (two new sections, Ollama last), `src/background/session.ts` and `src/shared/messages.ts` (badge per AI, key warning), `src/sidepanel/panel.ts` (badge text), `src/background/detect.ts` (checks for all non-Gemini answers).
- Manifest: two new host permissions.
- Tests: new unit tests for the client and the chain; existing tests must still pass unchanged in meaning; browser tests extended with scripted Groq and OpenRouter answers.
- Privacy: when Groq or OpenRouter answers, the page text goes to that service instead of Gemini. README and product spec say so.
- Docs and release: README, `Perfume Companion – Chrome Extension Spec.md`, version 1.1.0, new zip and GitHub release.
