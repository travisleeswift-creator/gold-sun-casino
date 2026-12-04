// Gold Sun Casino Worker: static PWA, REST API under /api/v1, auth, admin. Tables are Durable Objects.
import { Env, json, err, sha256hex } from './env.ts';
import { tableInfo, TABLES } from '../shared/tables.ts';
import { assertMcSeedSource, FAIR_API_VERSION, AGG_CAP } from '../shared/fair.config.ts';
import { BOT_ENGINE_VERSION } from '../shared/bots/engine.ts';
import { PHYSICS_VERSION, PHYSICS_CONSTANTS_HASH } from '../shared/roulette-physics.ts';
import { ASSETS } from './assets.gen.ts';
export { LedgerDO } from './ledger.ts';
export { TableDO } from './table.ts';

const SEC = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const decoded = new Map<string, Uint8Array>();
function asset(path: string, acceptGzip = true): Response | null {
  const a = ASSETS[path]; if (!a) return null;
  let body = decoded.get(path);
  if (!body) { const bin = atob(a.b64); body = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) body[i] = bin.charCodeAt(i); decoded.set(path, body); }
  const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  const headers: Record<string, string> = { 'content-type': a.ct, 'cache-control': cache, vary: 'accept-encoding', ...SEC };
  if (!a.gz) return new Response(body as unknown as BodyInit, { headers });
  if (acceptGzip) return new Response(body as unknown as BodyInit, { headers: { ...headers, 'content-encoding': 'gzip' }, encodeBody: 'manual' } as ResponseInit);
  const plain = new Blob([body as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(plain, { headers });
}
function timingSafeEq(a: string, b: string) { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    assertMcSeedSource(env);                      // boot guard at the Worker as well as each TableDO
    const url = new URL(req.url);
    const p = url.pathname;
    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
      const gz = /\bgzip\b/i.test(req.headers.get('accept-encoding') ?? '');
      return asset(p === '/' ? '/index.html' : p, gz) ?? asset('/index.html', gz)!;
    }
    try { return await api(req, env, url); }
    catch (e) { console.error(e); return err(500, 'server error'); }
  },
};

async function body(req: Request): Promise<any> { try { return await req.json(); } catch { return {}; } }

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const p = url.pathname.replace(/^\/api\/v1/, '');
  const ledger = env.LEDGER.get(env.LEDGER.idFromName('main'));
  const M = req.method;
  if (p === '/health') return json({ ok: true, at: new Date().toISOString() });
  if (p === '/version') return json({ build: env.BUILD_SHA ?? 'dev', fair_api: FAIR_API_VERSION, bot_engine_version: BOT_ENGINE_VERSION, agg_cap: AGG_CAP,
    physics_version: PHYSICS_VERSION, physics_constants_hash: PHYSICS_CONSTANTS_HASH, roulette: 'server-side Q32.32 fixed-point integrator picks the pocket', test_hooks: env.TEST_HOOKS === '1' });
  if (p === '/help/responsible') return json({ links: [{ name: 'BeGambleAware', url: 'https://www.begambleaware.org/' }, { name: 'GamCare', url: 'https://www.gamcare.org.uk/' }] });
  if (p === '/age/verify' && M === 'POST') {
    const b = await body(req);
    const r = await ledger.ageVerify(Number(b.day), Number(b.month), Number(b.year), String(b.device ?? ''));
    return r.ok ? json(r) : err(r.reason === 'under18' || r.reason === 'blocked' ? 403 : 400, r.reason ?? 'refused', { blockedUntil: r.blockedUntil });
  }
  if (p === '/auth/guest' && M === 'POST') {
    const b = await body(req);
    const r = await ledger.createGuest(String(b.age_token ?? ''), String(b.device ?? ''));
    return r.ok ? json({ token: r.token }) : err(403, r.reason ?? 'refused');
  }
  if (p.startsWith('/admin/')) return admin(req, env, p, ledger);

  // ---- authenticated ----
  const tok = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const user = await ledger.auth(tok);
  if (!user) return err(401, 'sign in again (guest session not found)');
  const uid = user.id;
  if (p === '/me' && M === 'GET') return json(await ledger.me(uid));
  if (p === '/me' && M === 'PATCH') { const r = await ledger.patchMe(uid, await body(req)); return r.ok ? json(await ledger.me(uid)) : err(400, r.reason!); }
  if (p === '/me/reality-check' && M === 'POST') { await ledger.realityAck(uid); return json(await ledger.me(uid)); }
  if (p === '/me/house-stake' && M === 'POST') { const r = await ledger.houseStake(uid); return r.ok ? json(await ledger.me(uid)) : err(409, r.reason!); }
  if (p === '/me/ledger' && M === 'GET') return json({ rows: await ledger.ledgerFor(uid, Number(url.searchParams.get('limit') ?? 50)) });
  if (p === '/lobby/tables') { const f = await ledger.flags(); return json({ tables: TABLES.map(t => ({ ...t, enabled: f['table:' + t.kind] !== '0' })) }); }
  const m = p.match(/^\/tables\/([a-z0-9-]+)\/([a-z-]+)$/);
  if (m) {
    const [, kind, op] = m;
    if (!tableInfo(kind)) return err(404, 'no such table');
    if (op === 'admin-rotate') return err(403, 'forbidden');
    if (op === 'test-seed') {   // preview-only deterministic test hook: needs TEST_HOOKS=1 AND the admin key
      if (env.TEST_HOOKS !== '1') return err(404, 'not found');
      const key = req.headers.get('x-admin-key') ?? '';
      if (!env.ADMIN_KEY_SHA256 || !key || !timingSafeEq(await sha256hex(key), env.ADMIN_KEY_SHA256)) return err(401, 'bad admin key');
    }
    const stub = env.TABLE.get(env.TABLE.idFromName(`${kind}:${uid}`));
    return stub.fetch(new Request(`https://table/${op}`, { method: M, headers: { 'x-user': uid, 'x-kind': kind, 'content-type': 'application/json' }, body: M === 'POST' ? await req.text() : undefined }));
  }
  return err(404, 'not found');
}

async function admin(req: Request, env: Env, p: string, ledger: DurableObjectStub<import('./ledger.ts').LedgerDO>): Promise<Response> {
  if (!env.ADMIN_KEY_SHA256) return err(503, 'admin disabled: ADMIN_KEY_SHA256 secret not set');
  const key = req.headers.get('x-admin-key') ?? '';
  if (!key || !timingSafeEq(await sha256hex(key), env.ADMIN_KEY_SHA256)) return err(401, 'bad admin key');
  const M = req.method; const b = M === 'POST' ? await body(req) : {};
  if (p === '/admin/overview') return json(await ledger.adminOverview());
  if (p === '/admin/ledger') return json({ rows: await ledger.adminLedger(Number(new URL(req.url).searchParams.get('limit') ?? 200)) });
  if (p === '/admin/users') return json({ users: await ledger.adminUsers() });
  if (p === '/admin/reset-balances' && M === 'POST') return json(await ledger.adminResetBalances());
  if (p === '/admin/tables' && M === 'POST') {
    if (!tableInfo(String(b.kind))) return err(404, 'no such table');
    return json(await ledger.adminSetTable(String(b.kind), !!b.enabled));
  }
  if (p === '/admin/rotate-seeds' && M === 'POST') {
    const ids = await ledger.tableIds(); let rotated = 0; const skipped: string[] = [];
    for (const id of ids) {
      const i = id.indexOf(':'); const kind = id.slice(0, i), uid = id.slice(i + 1);
      const r = await env.TABLE.get(env.TABLE.idFromName(id)).fetch(new Request('https://table/admin-rotate', { method: 'POST', headers: { 'x-user': uid, 'x-kind': kind } }));
      if (r.ok) rotated++; else skipped.push(`${id} (${(await r.json() as any).error})`);
    }
    await ledger.adminAudit('rotate_seeds', `${rotated} rotated, ${skipped.length} skipped (mid-round)`);
    return json({ ok: true, rotated, skipped });
  }
  return err(404, 'not found');
}
