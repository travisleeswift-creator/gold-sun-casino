// LedgerDO — the single authoritative bank: accounts, wallets, immutable ledger rows, users, sessions,
// the 18+ gate records, feature flags and the table registry. SQLite-backed Durable Object storage.
import { DurableObject } from 'cloudflare:workers';
import { Env, randHex, sha256hex } from './env.ts';
import { Entry, LedgerError, Store, Row, postEntries, conservation } from './ledger-core.ts';
import { randomClientSeed, validClientSeed } from '../shared/fair.ts';

export const OPENING_GC = 10_000;
export const HOUSE_STAKE_GC = 2_500;
const SESSION_IDLE_MS = 30 * 60_000;
const DAY = 86_400_000;

class SqlStore implements Store {
  constructor(private sql: SqlStorage) {}
  balance(a: string) { const r = this.sql.exec('SELECT balance FROM accounts WHERE id=?', a).toArray()[0]; return r ? Number(r.balance) : 0; }
  setBalance(a: string, v: number) { this.sql.exec('INSERT INTO accounts(id,balance) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET balance=excluded.balance', a, v); }
  insertRow(r: Row) {
    this.sql.exec('INSERT INTO ledger(ts,user_id,type,from_acct,to_acct,amount,balance_after,table_id,hand_id,idem,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      r.ts, r.user ?? null, r.type, r.from, r.to, r.amount, r.balance_after, r.table ?? null, r.hand ?? null, r.idem, r.meta === undefined ? null : JSON.stringify(r.meta));
  }
  getIdem(k: string) { const r = this.sql.exec('SELECT result FROM idem WHERE key=?', k).toArray()[0]; return r ? String(r.result) : null; }
  setIdem(k: string, v: string) { this.sql.exec('INSERT INTO idem(key,result) VALUES(?,?)', k, v); }
  balances() { return this.sql.exec('SELECT id,balance FROM accounts').toArray().map(r => [String(r.id), Number(r.balance)] as [string, number]); }
  netFromRows() {
    const m = new Map<string, number>();
    for (const r of this.sql.exec('SELECT acct, SUM(n) AS n FROM (SELECT to_acct AS acct, amount AS n FROM ledger UNION ALL SELECT from_acct, -amount FROM ledger) GROUP BY acct').toArray()) m.set(String(r.acct), Number(r.n));
    return m;
  }
}

export interface UserRow { id: string; handle: string; client_seed: string; session_started_at: number; last_seen_at: number; reality_acks: number; reality_first_min: number; last_house_stake_at: number; created_at: number }

export class LedgerDO extends DurableObject<Env> {
  sql: SqlStorage; store: SqlStore;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql; this.store = new SqlStore(this.sql);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, balance INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, user_id TEXT, type TEXT NOT NULL,
        from_acct TEXT NOT NULL, to_acct TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), balance_after INTEGER,
        table_id TEXT, hand_id TEXT, idem TEXT NOT NULL, meta TEXT);
      CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, id);
      CREATE TABLE IF NOT EXISTS idem(key TEXT PRIMARY KEY, result TEXT);
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, handle TEXT NOT NULL, client_seed TEXT NOT NULL,
        device TEXT, created_at INTEGER NOT NULL, session_started_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
        reality_acks INTEGER NOT NULL DEFAULT 0, reality_first_min INTEGER NOT NULL DEFAULT 30, last_house_stake_at INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS age_pass(token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS device_block(device TEXT PRIMARY KEY, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS flags(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tables(id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, action TEXT NOT NULL, detail TEXT);
    `);
  }

  private post(idem: string, entries: Entry[]) {
    const ts = new Date().toISOString();
    return this.ctx.storage.transactionSync(() => postEntries(this.store, idem, entries, ts));
  }
  /** Money movement for tables. Returns {ok:false, reason} instead of throwing so the table can surface it. */
  async transfer(idem: string, entries: Entry[]): Promise<{ ok: boolean; reason?: string; wallet?: number }> {
    try { this.post(idem, entries); }
    catch (e) { if (e instanceof LedgerError) return { ok: false, reason: e.reason }; throw e; }
    const u = entries.find(x => x.user)?.user;
    return { ok: true, wallet: u ? this.store.balance('wallet:' + u) : undefined };
  }

  // ---------------- 18+ gate ----------------
  async ageVerify(day: number, month: number, year: number, device: string): Promise<{ ok: boolean; token?: string; reason?: string; blockedUntil?: number }> {
    const now = Date.now();
    if (!/^[a-f0-9]{16,64}$/.test(device)) return { ok: false, reason: 'bad device id' };
    const blk = this.sql.exec('SELECT until FROM device_block WHERE device=?', device).toArray()[0];
    if (blk && Number(blk.until) > now) return { ok: false, reason: 'blocked', blockedUntil: Number(blk.until) };
    const d = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year) || year < 1900 ||
      d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return { ok: false, reason: 'Please enter a real date of birth.' };
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now));
    const g = (t: string) => Number(parts.find(p => p.type === t)!.value);
    const [ty, tm, td] = [g('year'), g('month'), g('day')];
    let age = ty - year; if (tm < month || (tm === month && td < day)) age--;
    // the raw DOB is never stored
    if (age < 18) {
      const until = now + DAY;
      this.sql.exec('INSERT INTO device_block(device,until) VALUES(?,?) ON CONFLICT(device) DO UPDATE SET until=excluded.until', device, until);
      return { ok: false, reason: 'under18', blockedUntil: until };
    }
    const token = randHex(32);
    this.sql.exec('INSERT INTO age_pass(token_hash,created_at) VALUES(?,?)', await sha256hex(token), now);
    return { ok: true, token };
  }

  // ---------------- guests and sessions ----------------
  async createGuest(ageToken: string, device: string): Promise<{ ok: boolean; token?: string; reason?: string }> {
    if (typeof ageToken !== 'string') return { ok: false, reason: 'age check required' };
    const h = await sha256hex(ageToken);
    const ap = this.sql.exec('SELECT used FROM age_pass WHERE token_hash=?', h).toArray()[0];
    if (!ap) return { ok: false, reason: 'age check required' };
    if (Number(ap.used)) return { ok: false, reason: 'age token already used' };
    const id = randHex(8), token = randHex(32), now = Date.now(), th = await sha256hex(token);
    const handle = 'Guest-' + id.slice(0, 4).toUpperCase();
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('UPDATE age_pass SET used=1 WHERE token_hash=?', h);
      this.sql.exec('INSERT INTO users(id,token_hash,handle,client_seed,device,created_at,session_started_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?)',
        id, th, handle, randomClientSeed(), String(device).slice(0, 64), now, now, now);
    });
    this.post(`open:${id}`, [{ from: 'mint', to: 'wallet:' + id, amount: OPENING_GC, type: 'grant_open', user: id }]);
    return { ok: true, token };
  }
  async auth(token: string): Promise<UserRow | null> {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    const u = this.sql.exec('SELECT * FROM users WHERE token_hash=?', await sha256hex(token)).toArray()[0] as unknown as UserRow | undefined;
    if (!u) return null;
    const now = Date.now();
    if (now - Number(u.last_seen_at) > SESSION_IDLE_MS) {           // a new session after 30 min away
      this.sql.exec('UPDATE users SET session_started_at=?, reality_acks=0, last_seen_at=? WHERE id=?', now, now, u.id);
      u.session_started_at = now; u.reality_acks = 0;
    } else this.sql.exec('UPDATE users SET last_seen_at=? WHERE id=?', now, u.id);
    u.last_seen_at = now;
    return { ...u };
  }
  private user(uid: string): UserRow | null { return (this.sql.exec('SELECT * FROM users WHERE id=?', uid).toArray()[0] as unknown as UserRow) ?? null; }
  private realityState(u: UserRow) {
    const elapsed = Date.now() - Number(u.session_started_at);
    const first = Number(u.reality_first_min) * 60_000;
    const nextAt = first + Number(u.reality_acks) * 30 * 60_000;        // 30, 60, 90, 120 … (or 15, 45, 75 …)
    return { elapsedMs: elapsed, nextCheckAtMs: nextAt, due: elapsed >= nextAt };
  }
  private escrows(uid: string) { return this.sql.exec("SELECT id,balance FROM accounts WHERE id LIKE ? AND balance<>0", `escrow:${uid}:%`).toArray().map(r => ({ table: String(r.id).split(':')[2], amount: Number(r.balance) })); }
  async me(uid: string) {
    const u = this.user(uid); if (!u) return null;
    return {
      id: u.id, handle: u.handle, client_seed: u.client_seed, balance: this.store.balance('wallet:' + uid), escrow: this.escrows(uid),
      session_started_at: new Date(Number(u.session_started_at)).toISOString(), reality: this.realityState(u),
      reality_first_min: Number(u.reality_first_min), session_pl: this.sessionPL(u),
      house_stake_available: this.houseStakeAvailable(u),
    };
  }
  private sessionPL(u: UserRow): number {
    const since = new Date(Number(u.session_started_at)).toISOString();
    const r = this.sql.exec(`SELECT COALESCE(SUM(CASE WHEN type='payout' THEN amount WHEN type='void' THEN amount WHEN type='wager' THEN -amount ELSE 0 END),0) AS pl
      FROM ledger WHERE user_id=? AND ts>=?`, u.id, since).toArray()[0];
    return Number(r.pl);
  }
  private houseStakeAvailable(u: UserRow) {
    const total = this.store.balance('wallet:' + u.id) + this.escrows(u.id).reduce((a, e) => a + e.amount, 0);
    return total < 25 && Date.now() - Number(u.last_house_stake_at) >= DAY;
  }
  async patchMe(uid: string, p: { client_seed?: string; reality_first_min?: number }) {
    if (p.client_seed !== undefined) { if (!validClientSeed(p.client_seed)) return { ok: false, reason: 'client seed must be 3–64 characters' }; this.sql.exec('UPDATE users SET client_seed=? WHERE id=?', p.client_seed, uid); }
    if (p.reality_first_min !== undefined) { if (p.reality_first_min !== 15 && p.reality_first_min !== 30) return { ok: false, reason: 'reality check interval is 15 or 30 minutes' }; this.sql.exec('UPDATE users SET reality_first_min=? WHERE id=?', p.reality_first_min, uid); }
    return { ok: true };
  }
  async realityAck(uid: string) { this.sql.exec('UPDATE users SET reality_acks=reality_acks+1 WHERE id=?', uid); return { ok: true }; }
  async houseStake(uid: string) {
    const u = this.user(uid); if (!u) return { ok: false, reason: 'no user' };
    if (!this.houseStakeAvailable(u)) return { ok: false, reason: 'House stake is for an empty bankroll, once per 24 hours.' };
    this.post(`stake:${uid}:${Date.now()}`, [{ from: 'mint', to: 'wallet:' + uid, amount: HOUSE_STAKE_GC, type: 'grant_house_stake', user: uid }]);
    this.sql.exec('UPDATE users SET last_house_stake_at=? WHERE id=?', Date.now(), uid);
    return { ok: true };
  }
  async ledgerFor(uid: string, limit = 50) {
    return this.sql.exec('SELECT id,ts,type,from_acct,to_acct,amount,balance_after,table_id,hand_id FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT ?', uid, Math.min(200, limit)).toArray();
  }
  /** Everything a table needs before a new round: client seed, whether the table is on, reality check state, wallet. */
  async tableCtx(uid: string, kind: string, tableId: string) {
    const u = this.user(uid); if (!u) return null;
    this.sql.exec('INSERT OR IGNORE INTO tables(id,kind,user_id,created_at) VALUES(?,?,?,?)', tableId, kind, uid, Date.now());
    return { clientSeed: u.client_seed, enabled: this.flag('table:' + kind) !== '0', reality: this.realityState(u), wallet: this.store.balance('wallet:' + uid) };
  }
  private flag(k: string) { const r = this.sql.exec('SELECT value FROM flags WHERE key=?', k).toArray()[0]; return r ? String(r.value) : null; }
  async flags() { return Object.fromEntries(this.sql.exec('SELECT key,value FROM flags').toArray().map(r => [String(r.key), String(r.value)])); }

  // ---------------- admin ----------------
  async adminOverview() {
    const users = Number(this.sql.exec('SELECT COUNT(*) AS n FROM users').toArray()[0].n);
    const rows = Number(this.sql.exec('SELECT COUNT(*) AS n FROM ledger').toArray()[0].n);
    const tables = this.sql.exec('SELECT kind, COUNT(*) AS n FROM tables GROUP BY kind').toArray();
    return { users, ledger_rows: rows, conservation: conservation(this.store), flags: await this.flags(), tables,
      audit: this.sql.exec('SELECT ts,action,detail FROM audit ORDER BY id DESC LIMIT 20').toArray() };
  }
  async adminLedger(limit = 200) {
    return this.sql.exec('SELECT * FROM ledger ORDER BY id DESC LIMIT ?', Math.min(1000, limit)).toArray();
  }
  async adminUsers() {
    return this.sql.exec("SELECT u.id,u.handle,u.created_at,u.last_seen_at,COALESCE(a.balance,0) AS balance FROM users u LEFT JOIN accounts a ON a.id='wallet:'||u.id ORDER BY u.created_at DESC LIMIT 200").toArray();
  }
  async adminResetBalances() {
    const now = Date.now(); let n = 0;
    for (const r of this.sql.exec('SELECT id FROM users').toArray()) {
      const uid = String(r.id), bal = this.store.balance('wallet:' + uid), diff = OPENING_GC - bal;
      if (diff === 0) continue;
      this.post(`reset:${uid}:${now}`, [diff > 0 ? { from: 'mint', to: 'wallet:' + uid, amount: diff, type: 'admin_reset', user: uid } : { from: 'wallet:' + uid, to: 'mint', amount: -diff, type: 'admin_reset', user: uid }]);
      n++;
    }
    this.audit('reset_balances', `${n} wallets set to ${OPENING_GC} GC`);
    return { ok: true, wallets_reset: n };
  }
  async adminSetTable(kind: string, enabled: boolean) {
    this.sql.exec('INSERT INTO flags(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'table:' + kind, enabled ? '1' : '0');
    this.audit('toggle_table', `${kind} → ${enabled ? 'on' : 'off'}`);
    return { ok: true };
  }
  async tableIds() { return this.sql.exec('SELECT id FROM tables').toArray().map(r => String(r.id)); }
  audit(action: string, detail: string) { this.sql.exec('INSERT INTO audit(ts,action,detail) VALUES(?,?,?)', new Date().toISOString(), action, detail); }
  async adminAudit(action: string, detail: string) { this.audit(action, detail); return { ok: true }; }
}
