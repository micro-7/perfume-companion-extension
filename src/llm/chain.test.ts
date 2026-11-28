import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings';
import { geminiOk, jsonResponse, ollamaOk } from '../test/helpers';
import { AuthError, BadResponseError, describeError, NoProviderError, SearchUnavailableError } from './errors';
import { createLlm, type LlmRequest } from './index';

interface Obj {
  v: number;
}
const req: LlmRequest<Obj> = {
  system: 's',
  prompt: 'p',
  schema: { type: 'object' },
  parse: (raw) => {
    const o = raw as { v?: unknown };
    if (typeof o?.v !== 'number') throw new BadResponseError('v must be a number');
    return { v: o.v };
  },
};

const isGemini = (u: string) => u.includes('generativelanguage');
const isGroq = (u: string) => u.includes('api.groq.com');
const isOpenRouter = (u: string) => u.includes('openrouter.ai');
const isOllama = (u: string) => !isGemini(u) && !isGroq(u) && !isOpenRouter(u);

const compatOk = (value: unknown) => jsonResponse(200, { choices: [{ message: { content: JSON.stringify(value) } }] });
const geminiQuota = () => jsonResponse(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } });
const compatQuota = (retryAfter = '30') =>
  new Response('{"error":{"message":"rate limit"}}', { status: 429, headers: { 'retry-after': retryAfter } });
const status = (code: number) => new Response('{"error":{"message":"x"}}', { status: code });
const tags = () => jsonResponse(200, { models: [{ name: 'qwen3:8b', details: { parameter_size: '8B' } }] });

function setup(settings: Partial<Settings>, handler: (url: string, body: string) => Response | Promise<Response>) {
  let geminiCooldown = 0;
  let clock = 1_000_000;
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push(u);
    return handler(u, String(init?.body ?? ''));
  });
  const llm = createLlm({
    sleep: async () => undefined,
    getSettings: async () => ({ ...DEFAULT_SETTINGS, ...settings }),
    getCooldownUntil: async () => geminiCooldown,
    setCooldownUntil: async (t) => {
      geminiCooldown = t;
    },
    origin: 'chrome-extension://abc',
    now: () => clock,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    makeLimiter: () => ({ schedule: (fn) => fn() }),
  });
  return {
    llm,
    calls,
    advance: (ms: number) => {
      clock += ms;
    },
    count: (pred: (u: string) => boolean) => calls.filter(pred).length,
  };
}

const keys = { geminiApiKey: 'gem-key', groqApiKey: 'groq-key', openrouterApiKey: 'or-key' };

describe('fallback chain: Gemini, Groq, OpenRouter, Ollama', () => {
  it('Gemini out of quota with Groq set up: Groq answers', async () => {
    const t = setup({ geminiApiKey: 'g', groqApiKey: 'k' }, (u) => (isGemini(u) ? geminiQuota() : compatOk({ v: 5 })));
    const r = await t.llm.generate(req);
    expect(r).toEqual({ data: { v: 5 }, provider: 'groq' });
    expect(t.count(isOllama)).toBe(0);
  });

  it('Gemini and Groq out of quota: OpenRouter answers, and Groq is then left alone until its time is up', async () => {
    const t = setup(keys, (u) => (isGemini(u) ? geminiQuota() : isGroq(u) ? compatQuota('30') : compatOk({ v: 6 })));
    const first = await t.llm.generate(req);
    expect(first.provider).toBe('openrouter');
    t.calls.length = 0;
    await t.llm.generate(req); // Gemini cooldown + Groq cooldown
    expect(t.count(isGroq)).toBe(0);
    t.advance(31_000);
    await t.llm.generate(req);
    expect(t.count(isGroq)).toBe(1); // asked again after its 30 s
  });

  it('only OpenRouter set up: OpenRouter answers and Groq is never called', async () => {
    const t = setup({ geminiApiKey: 'g', openrouterApiKey: 'k' }, (u) => (isGemini(u) ? geminiQuota() : compatOk({ v: 7 })));
    const r = await t.llm.generate(req);
    expect(r.provider).toBe('openrouter');
    expect(t.count(isGroq)).toBe(0);
  });

  it('Gemini answering means Groq and OpenRouter are never called', async () => {
    const t = setup(keys, () => geminiOk({ v: 1 }));
    const r = await t.llm.generate(req);
    expect(r).toEqual({ data: { v: 1 }, provider: 'gemini' });
    expect(t.count((u) => isGroq(u) || isOpenRouter(u))).toBe(0);
  });

  it('with no Groq or OpenRouter key, Gemini quota still goes straight to Ollama, as before', async () => {
    const t = setup({ geminiApiKey: 'g' }, (u) => (isGemini(u) ? geminiQuota() : u.endsWith('/api/tags') ? tags() : ollamaOk({ v: 2 })));
    const r = await t.llm.generate(req);
    expect(r).toEqual({ data: { v: 2 }, provider: 'ollama' });
    expect(t.count((u) => isGroq(u) || isOpenRouter(u))).toBe(0);
  });

  it('no Gemini key but a Groq key: Groq answers', async () => {
    const t = setup({ groqApiKey: 'k' }, () => compatOk({ v: 8 }));
    const r = await t.llm.generate(req);
    expect(r.provider).toBe('groq');
    expect(t.count(isGemini)).toBe(0);
  });

  it('Gemini busy (503 after its retries) also moves to Groq', async () => {
    const t = setup({ geminiApiKey: 'g', groqApiKey: 'k' }, (u) => (isGemini(u) ? status(503) : compatOk({ v: 9 })));
    const r = await t.llm.generate(req);
    expect(r.provider).toBe('groq');
  });

  it('Groq busy once: this request goes on, the next request asks Groq again', async () => {
    let groqCalls = 0;
    const t = setup({ geminiApiKey: 'g', groqApiKey: 'k' }, (u) => {
      if (isGemini(u)) return geminiQuota();
      if (isGroq(u)) return ++groqCalls === 1 ? status(503) : compatOk({ v: 3 });
      return u.endsWith('/api/tags') ? tags() : ollamaOk({ v: 4 });
    });
    const first = await t.llm.generate(req);
    expect(first.provider).toBe('ollama');
    const second = await t.llm.generate(req);
    expect(second).toEqual({ data: { v: 3 }, provider: 'groq' });
  });

  it('a Groq answer that cannot be read twice moves on to the next AI', async () => {
    const t = setup({ geminiApiKey: 'g', groqApiKey: 'k', openrouterApiKey: 'o' }, (u) =>
      isGemini(u) ? geminiQuota() : isGroq(u) ? compatOk({ v: 'text' }) : compatOk({ v: 12 }),
    );
    const r = await t.llm.generate(req);
    expect(r.provider).toBe('openrouter');
    expect(t.count(isGroq)).toBe(2); // tried twice, as for every AI
  });
});

describe('a rejected Groq or OpenRouter key', () => {
  it('skips that AI, answers with the next one and reports the key', async () => {
    const t = setup({ geminiApiKey: 'g', groqApiKey: 'bad' }, (u) =>
      isGemini(u) ? geminiQuota() : isGroq(u) ? status(401) : u.endsWith('/api/tags') ? tags() : ollamaOk({ v: 2 }),
    );
    const r = await t.llm.generate(req);
    expect(r.provider).toBe('ollama');
    expect(r.rejectedKeys).toEqual(['groq']);
  });

  it('a rejected key does not stop OpenRouter from answering', async () => {
    const t = setup(keys, (u) => (isGemini(u) ? geminiQuota() : isGroq(u) ? status(401) : compatOk({ v: 2 })));
    const r = await t.llm.generate(req);
    expect(r).toEqual({ data: { v: 2 }, provider: 'openrouter', rejectedKeys: ['groq'] });
  });

  it('a rejected Gemini key is still an error, and no other AI is used', async () => {
    const t = setup(keys, (u) => (isGemini(u) ? status(403) : compatOk({ v: 1 })));
    const err = await t.llm.generate(req).catch((e) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(describeError(err)).toBe('Gemini rejected the API key. Check it in Options.');
    expect(t.count((u) => isGroq(u) || isOpenRouter(u) || isOllama(u))).toBe(0);
  });
});

describe('web search stays with Gemini', () => {
  it('a grounded request is never sent to Groq or OpenRouter', async () => {
    const grounded: LlmRequest<Obj> = { ...req, grounding: { site: 'x.com' } };
    const t = setup(keys, (u) => (isGemini(u) ? geminiQuota() : compatOk({ v: 1 })));
    await t.llm.generate(req); // Gemini quota: now in cooldown, Groq answers
    t.calls.length = 0;
    await expect(t.llm.generate(grounded)).rejects.toBeInstanceOf(SearchUnavailableError);
    expect(t.calls).toEqual([]);
  });

  it('with no Gemini key a grounded request fails at once and nothing is sent', async () => {
    const grounded: LlmRequest<Obj> = { ...req, grounding: {} };
    const t = setup({ groqApiKey: 'k' }, () => compatOk({ v: 1 }));
    await expect(t.llm.generate(grounded)).rejects.toBeInstanceOf(SearchUnavailableError);
    expect(t.calls).toEqual([]);
  });
});

describe('when every AI fails', () => {
  it('names the AIs that were tried and says Ollama is not reachable', async () => {
    const t = setup(keys, (u) => {
      if (isOllama(u)) throw new TypeError('fetch failed');
      return isGemini(u) ? geminiQuota() : isGroq(u) ? compatQuota() : status(503);
    });
    const err = await t.llm.generate(req).catch((e) => e);
    expect(err).toBeInstanceOf(NoProviderError);
    const text = describeError(err);
    expect(text).toContain('Gemini');
    expect(text).toContain('Groq');
    expect(text).toContain('OpenRouter');
    expect(text).toContain('Ollama is not reachable');
  });

  it('keeps the old messages when no Groq or OpenRouter key is set', async () => {
    const t = setup({ geminiApiKey: 'g' }, (u) => {
      if (isOllama(u)) throw new TypeError('fetch failed');
      return geminiQuota();
    });
    const err = await t.llm.generate(req).catch((e) => e);
    expect(describeError(err)).toBe('Gemini is out of quota and Ollama is not reachable. Start Ollama (see Options) or try again later.');
  });

  it('reports an unreadable answer when that was the last thing that went wrong and Ollama is not reachable', async () => {
    const t = setup({ groqApiKey: 'k' }, (u) => {
      if (isOllama(u)) throw new TypeError('fetch failed');
      return compatOk({ v: 'text' });
    });
    await expect(t.llm.generate(req)).rejects.toBeInstanceOf(BadResponseError);
  });
});
