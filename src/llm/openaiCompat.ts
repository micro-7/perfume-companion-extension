import { BadResponseError, ProviderKeyError, QuotaExceededError, ServerError } from './errors';
import { extractJson } from './json';
import type { JsonSchema } from '../shared/validate';

/** The two cloud AIs that speak the OpenAI-style chat format. */
export type CompatProvider = 'groq' | 'openrouter';

export const COMPAT_ENDPOINT: Record<CompatProvider, string> = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
};

export const COMPAT_LABEL: Record<CompatProvider, string> = { groq: 'Groq', openrouter: 'OpenRouter' };

const DEFAULT_TIMEOUT_MS = 45_000;
/** Used when a quota error comes without a retry time. */
const DEFAULT_COOLDOWN_MS = 60_000;

export interface CompatCall {
  provider: CompatProvider;
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  schema: JsonSchema;
  signal?: AbortSignal;
  /** Give up on a request after this long (default 45 s). */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

/** Reads the error message out of a JSON error body, or returns a short piece of the text. */
function errorMessage(text: string, status: number): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string };
    const m = typeof j.error === 'string' ? j.error : j.error?.message;
    if (m) return m;
  } catch {
    // not JSON
  }
  return text.trim().slice(0, 200) || `HTTP ${status}`;
}

/** "retry-after: 30" (seconds) -> 30000 ms, or null if missing or unreadable. */
function retryAfterMs(res: Response): number | null {
  const v = Number.parseFloat(res.headers.get('retry-after') ?? '');
  return Number.isFinite(v) && v > 0 ? Math.ceil(v * 1000) : null;
}

/**
 * One chat request to Groq or OpenRouter. Asks for a JSON object (the schema is written into the
 * prompt, because strict JSON-schema mode is not reliable on every free model); the caller checks
 * the shape with the request's own parser.
 */
export async function compatGenerate(call: CompatCall): Promise<unknown> {
  const doFetch = call.fetchImpl ?? fetch;
  const label = COMPAT_LABEL[call.provider];
  const system = `${call.system}\n\nAnswer with only one JSON object that matches this JSON schema:\n${JSON.stringify(call.schema)}`;

  const timeout = AbortSignal.timeout(call.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;

  async function send(jsonMode: boolean): Promise<Response> {
    const body: Record<string, unknown> = {
      model: call.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: call.prompt },
      ],
    };
    if (jsonMode) body.response_format = { type: 'json_object' };
    try {
      return await doFetch(COMPAT_ENDPOINT[call.provider], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${call.apiKey}` },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (call.signal?.aborted) throw e; // the caller cancelled: not an error to report
      if (timeout.aborted) throw new ServerError(`${label} took too long to answer`, false);
      throw new ServerError(`Could not reach ${label}`);
    }
  }

  let res = await send(true);
  let errText = '';
  if (!res.ok) {
    errText = await readText(res);
    // Some free models do not accept a JSON response format: ask again without it (the prompt still asks for JSON).
    if (res.status === 400 && /response_format|json_object|json mode|json_schema|structured/i.test(errText)) {
      res = await send(false);
      errText = res.ok ? '' : await readText(res);
    }
  }

  if (!res.ok) {
    const message = errorMessage(errText, res.status);
    // 402 is OpenRouter's "no credits left", which for a free key is the same as a used-up quota.
    if (res.status === 429 || res.status === 402) {
      throw new QuotaExceededError(retryAfterMs(res) ?? DEFAULT_COOLDOWN_MS, `${label}: ${message}`);
    }
    if (res.status === 401 || res.status === 403) throw new ProviderKeyError(call.provider, message);
    if (res.status >= 500 || res.status === 404 || res.status === 408) throw new ServerError(`${label}: ${message}`);
    throw new BadResponseError(`${label}: ${message}`);
  }

  let json: { choices?: Array<{ message?: { content?: string | null } }> };
  try {
    json = JSON.parse(await res.text());
  } catch {
    throw new BadResponseError(`${label} returned an unreadable answer`);
  }
  const content = json.choices?.[0]?.message?.content ?? '';
  if (!content.trim()) throw new BadResponseError(`${label} returned an empty answer`);
  return extractJson(content);
}
