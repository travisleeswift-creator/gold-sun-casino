import type { LedgerDO } from './ledger.ts';
import type { TableDO } from './table.ts';
export interface Env {
  LEDGER: DurableObjectNamespace<LedgerDO>;
  TABLE: DurableObjectNamespace<TableDO>;
  ADMIN_KEY_SHA256?: string;
  MC_SEED_SOURCE?: string;
  BUILD_SHA?: string;
  TEST_HOOKS?: string;   // '1' only on the gold-sun-casino-3d preview Worker; never set in production
}
export const json = (o: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
export const err = (status: number, reason: string, extra: Record<string, unknown> = {}) => json({ error: reason, ...extra }, status);
export const randHex = (n: number) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); };
export async function sha256hex(s: string) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join(''); }
