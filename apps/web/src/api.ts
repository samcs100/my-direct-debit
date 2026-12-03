import type { ClientConfig, Debit, Notice, Investigation, Doc, Scoreboard } from './types.ts';

export class ApiError extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

/** Optional bearer token provider, set by the host page when AUTH_MODE=oidc. */
let tokenProvider: (() => Promise<string | null>) | null = null;
export const setTokenProvider = (fn: typeof tokenProvider) => { tokenProvider = fn; };

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json');
  if (init.body) headers.set('content-type', 'application/json');
  const token = tokenProvider ? await tokenProvider() : null;
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'HTTP_' + res.status, body?.error?.message ?? 'Request failed');
  return body as T;
}
const q = (date?: string) => (date ? `?date=${encodeURIComponent(date)}` : '');

export const api = {
  config: () => call<ClientConfig>('/api/v1/config'),
  debits: (date?: string) => call<Debit[]>(`/api/v1/debits${q(date)}`),
  notices: (date?: string) => call<Notice[]>(`/api/v1/notices${q(date)}`),
  skip: (mandateId: string, debitDate: string, date?: string) =>
    call<{ skipped: boolean; simulatedOutcome: string }>(`/api/v1/notices/skip${q(date)}`, { method: 'POST', body: JSON.stringify({ mandateId, date: debitDate }) }),
  unskip: (mandateId: string, debitDate: string, date?: string) =>
    call<{ skipped: boolean }>(`/api/v1/notices/unskip${q(date)}`, { method: 'POST', body: JSON.stringify({ mandateId, date: debitDate }) }),
  action: (mandateId: string, action: { type: 'PAUSE'; until: string } | { type: 'STOP' } | { type: 'RESUME' }, date?: string) =>
    call<{ id: string }>(`/api/v1/debits/${encodeURIComponent(mandateId)}/actions${q(date)}`, {
      method: 'POST', body: JSON.stringify(action), headers: { 'idempotency-key': crypto.randomUUID().replace(/-/g, '') },
    }),
  investigate: () => call<Investigation>('/api/v1/investigations', { method: 'POST' }),
  latest: () => call<Investigation>('/api/v1/investigations/latest'),
  documents: () => call<Doc[]>('/api/v1/documents'),
  scoreboard: () => call<Scoreboard>('/api/v1/scoreboard'),
};
