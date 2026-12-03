import type { ModelPort, ModelRequest } from '@mdd/core';
import { FakeModel } from '@mdd/core/testing';
import type { Config } from './config.ts';

export class ProviderError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null) { super(message); this.status = status; }
}

type Fetch = typeof fetch;
interface Log { info(o: object, m?: string): void; warn(o: object, m?: string): void; }
export interface NamedModel extends ModelPort { readonly name: string; readonly isMock: boolean; }

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const MAX_RESPONSE_CHARS = 20_000;

/** POST JSON with a timeout and one retry on transient errors. Never logs prompts, keys or response bodies. */
async function postJson(fetchImpl: Fetch, url: string, headers: Record<string, string>, body: unknown,
  timeoutMs: number, log: Log, meta: object): Promise<unknown> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now();
    let res: Response;
    try {
      res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      log.warn({ ...meta, attempt, ms: Date.now() - started, err: (e as Error).name }, 'model call failed');
      if (attempt === 2) throw new ProviderError('model request failed', null);
      continue;
    }
    log.info({ ...meta, attempt, status: res.status, ms: Date.now() - started }, 'model call');
    if (res.ok) return res.json();
    await res.body?.cancel();
    if (attempt === 1 && RETRYABLE.has(res.status)) {
      const ra = Number(res.headers.get('retry-after'));
      await new Promise((r) => setTimeout(r, Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 2000) : 500));
      continue;
    }
    throw new ProviderError(`model returned HTTP ${res.status}`, res.status);
  }
  throw new ProviderError('unreachable', null);
}

const cap = (s: unknown): string => {
  if (typeof s !== 'string') throw new ProviderError('model reply had no text', null);
  return s.slice(0, MAX_RESPONSE_CHARS);
};
const chatMessages = (r: ModelRequest) => [{ role: 'system', content: r.system }, { role: 'user', content: r.user }];

export function createModel(cfg: Config, log: Log, fetchImpl: Fetch = fetch): NamedModel | null {
  const t = cfg.MODEL_TIMEOUT_MS;
  switch (cfg.MODEL_PROVIDER) {
    case 'none':
      return null;
    case 'mock': {
      const fake = new FakeModel();
      return { name: 'mock (scripted, not a real model)', isMock: true, complete: (r) => fake.complete(r) };
    }
    case 'azure-openai': {
      const url = `${cfg.AZURE_OPENAI_ENDPOINT!.replace(/\/+$/, '')}/openai/deployments/${encodeURIComponent(cfg.AZURE_OPENAI_DEPLOYMENT!)}/chat/completions?api-version=${encodeURIComponent(cfg.AZURE_OPENAI_API_VERSION)}`;
      return {
        name: `azure-openai:${cfg.AZURE_OPENAI_DEPLOYMENT}`, isMock: false,
        async complete(r) {
          const j = await postJson(fetchImpl, url, { 'api-key': cfg.AZURE_OPENAI_API_KEY! },
            { messages: chatMessages(r), temperature: 0, max_tokens: cfg.MODEL_MAX_TOKENS }, t, log, { provider: 'azure-openai', task: r.task }) as any;
          return cap(j?.choices?.[0]?.message?.content);
        },
      };
    }
    case 'openai-compatible': {
      const url = `${cfg.OPENAI_BASE_URL!.replace(/\/+$/, '')}/chat/completions`;
      return {
        name: `openai-compatible:${cfg.OPENAI_MODEL}`, isMock: false,
        async complete(r) {
          const j = await postJson(fetchImpl, url, cfg.OPENAI_API_KEY ? { authorization: `Bearer ${cfg.OPENAI_API_KEY}` } : {},
            { model: cfg.OPENAI_MODEL, messages: chatMessages(r), temperature: 0, max_tokens: cfg.MODEL_MAX_TOKENS }, t, log, { provider: 'openai-compatible', task: r.task }) as any;
          return cap(j?.choices?.[0]?.message?.content);
        },
      };
    }
    case 'anthropic': {
      const url = `${cfg.ANTHROPIC_BASE_URL.replace(/\/+$/, '')}/v1/messages`;
      return {
        name: `anthropic:${cfg.ANTHROPIC_MODEL}`, isMock: false,
        async complete(r) {
          const j = await postJson(fetchImpl, url, { 'x-api-key': cfg.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' },
            { model: cfg.ANTHROPIC_MODEL, max_tokens: cfg.MODEL_MAX_TOKENS, temperature: 0, system: r.system, messages: [{ role: 'user', content: r.user }] },
            t, log, { provider: 'anthropic', task: r.task }) as any;
          const parts = Array.isArray(j?.content) ? j.content.filter((p: any) => p?.type === 'text').map((p: any) => p.text) : [];
          return cap(parts.length ? parts.join('') : undefined);
        },
      };
    }
  }
}
