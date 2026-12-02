// api.ts — thin fetch wrapper. Token lives in localStorage (play-money guest session).
export const store = {
  get token() { return localStorage.getItem('gsc.token'); },
  set token(v: string | null) { v ? localStorage.setItem('gsc.token', v) : localStorage.removeItem('gsc.token'); },
  get device() {
    let d = localStorage.getItem('gsc.device');
    if (!d) { const b = new Uint8Array(16); crypto.getRandomValues(b); d = [...b].map(x => x.toString(16).padStart(2, '0')).join(''); localStorage.setItem('gsc.device', d); }
    return d;
  },
};
export class ApiError extends Error { constructor(public status: number, public reason: string, public data: any) { super(reason); } }
type Listener = (e: ApiError) => void;
const listeners: Listener[] = [];
export const onApiError = (f: Listener) => listeners.push(f);

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; admin?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (store.token) headers.authorization = 'Bearer ' + store.token;
  if (opts.admin) headers['x-admin-key'] = opts.admin;
  const r = await fetch('/api/v1' + path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new ApiError(r.status, data.error ?? r.statusText, data); listeners.forEach(f => f(e)); throw e; }
  return data as T;
}
export const fmt = (n: number) => Math.round(n).toLocaleString('en-GB');
