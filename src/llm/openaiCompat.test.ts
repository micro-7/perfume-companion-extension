import { describe, expect, it, vi } from 'vitest';
import { BadResponseError, ProviderKeyError, QuotaExceededError, ServerError } from './errors';
import { compatGenerate, type CompatCall } from './openaiCompat';

const base: Omit<CompatCall, 'fetchImpl'> = {
  provider: 'groq',
  apiKey: 'test-key-1234',
  model: 'openai/gpt-oss-120b',
  system: 'You are helpful.',
  prompt: 'Name a perfume.',
  schema: { type: 'object', properties: { name: { type: 'string' } } },
};

const ok = (content: string | null) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

describe('OpenAI-style client (Groq and OpenRouter)', () => {
  it('sends the Groq address, the key, JSON mode and the schema, and returns the parsed answer', async () => {
    const fetchImpl = vi.fn(async () => ok('{"name":"Sauvage"}'));
    const r = await compatGenerate({ ...base, fetchImpl: asFetch(fetchImpl) });
    expect(r).toEqual({ name: 'Sauvage' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key-1234');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('openai/gpt-oss-120b');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('You are helpful.');
    expect(body.messages[0].content).toContain('"name"'); // the schema is written into the prompt
    expect(body.messages[1]).toEqual({ role: 'user', content: 'Name a perfume.' });
  });

  it('uses the OpenRouter address for OpenRouter', async () => {
    const fetchImpl = vi.fn(async () => ok('{"name":"x"}'));
    await compatGenerate({ ...base, provider: 'openrouter', model: 'openrouter/free', fetchImpl: asFetch(fetchImpl) });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe('https://openrouter.ai/api/v1/chat/completions');
  });

  it('reads JSON out of a fenced block', async () => {
    const fetchImpl = vi.fn(async () => ok('Here you go:\n```json\n{"name":"Y"}\n```'));
    expect(await compatGenerate({ ...base, fetchImpl: asFetch(fetchImpl) })).toEqual({ name: 'Y' });
  });

  it('repeats once without JSON mode when the model does not accept response_format', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'This model does not support response_format json_object' } }), { status: 400 }))
      .mockResolvedValueOnce(ok('{"name":"Z"}'));
    expect(await compatGenerate({ ...base, fetchImpl: asFetch(fetchImpl) })).toEqual({ name: 'Z' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const second = JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    expect(second.response_format).toBeUndefined();
  });

  it('does not repeat a 400 that is about something else', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Bad prompt' } }), { status: 400 }));
    await expect(compatGenerate({ ...base, fetchImpl: asFetch(fetchImpl) })).rejects.toBeInstanceOf(BadResponseError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('error mapping', () => {
  const failing = (status: number, headers: Record<string, string> = {}, body = '{"error":{"message":"nope"}}') =>
    vi.fn(async () => new Response(body, { status, headers }));

  it('429 is a quota error with the retry-after time', async () => {
    const err = await compatGenerate({ ...base, fetchImpl: asFetch(failing(429, { 'retry-after': '30' })) }).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExceededError);
    expect((err as QuotaExceededError).retryDelayMs).toBe(30_000);
    expect((err as QuotaExceededError).message).toContain('Groq');
  });

  it('429 without a retry time waits 60 seconds', async () => {
    const err = await compatGenerate({ ...base, fetchImpl: asFetch(failing(429)) }).catch((e) => e);
    expect((err as QuotaExceededError).retryDelayMs).toBe(60_000);
  });

  it('402 (OpenRouter: no credits) counts as quota', async () => {
    const err = await compatGenerate({ ...base, provider: 'openrouter', fetchImpl: asFetch(failing(402)) }).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExceededError);
  });

  it('401 and 403 are a rejected key, naming the provider', async () => {
    for (const status of [401, 403]) {
      const err = await compatGenerate({ ...base, provider: 'openrouter', fetchImpl: asFetch(failing(status)) }).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderKeyError);
      expect((err as ProviderKeyError).provider).toBe('openrouter');
    }
  });

  it('5xx and an unknown model (404) are server errors', async () => {
    for (const status of [500, 503, 404]) {
      await expect(compatGenerate({ ...base, fetchImpl: asFetch(failing(status)) })).rejects.toBeInstanceOf(ServerError);
    }
  });

  it('no connection is a server error', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(compatGenerate({ ...base, fetchImpl: asFetch(fetchImpl) })).rejects.toBeInstanceOf(ServerError);
  });

  it('a request that takes too long is a server error that is not worth retrying', async () => {
    const fetchImpl = vi.fn(
      (_url: unknown, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const err = await compatGenerate({ ...base, timeoutMs: 20, fetchImpl: asFetch(fetchImpl) }).catch((e) => e);
    expect(err).toBeInstanceOf(ServerError);
    expect((err as ServerError).retryable).toBe(false);
  });

  it('a cancelled request is passed on as the cancellation, not as an error to report', async () => {
    const ac = new AbortController();
    const fetchImpl = vi.fn(
      (_url: unknown, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const p = compatGenerate({ ...base, signal: ac.signal, fetchImpl: asFetch(fetchImpl) });
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('an empty or non-JSON answer is an unreadable-answer error', async () => {
    await expect(compatGenerate({ ...base, fetchImpl: asFetch(vi.fn(async () => ok(null))) })).rejects.toBeInstanceOf(BadResponseError);
    await expect(compatGenerate({ ...base, fetchImpl: asFetch(vi.fn(async () => ok('sorry, no'))) })).rejects.toBeInstanceOf(BadResponseError);
  });
});
