// ledger-core.ts — double-entry chip ledger. Every movement is a transfer between two accounts, so the
// conservation invariant (brief §13) is: sum(wallets) + sum(open escrow) + house_float + sinks = sum(grants).
// Accounts: wallet:<uid>, escrow:<uid>:<table>, house, sink:rake, sink:fee, mint (mint = −grants).
export interface Entry { from: string; to: string; amount: number; type: string; user?: string; table?: string; hand?: string; meta?: unknown }
export interface Row extends Entry { ts: string; idem: string; balance_after: number | null }
export interface Store {
  balance(acct: string): number;
  setBalance(acct: string, v: number): void;
  insertRow(r: Row): void;
  getIdem(key: string): string | null;
  setIdem(key: string, v: string): void;
  balances(): [string, number][];
  netFromRows(): Map<string, number>;
}
export class LedgerError extends Error { constructor(public reason: string) { super(reason); } }
export const TYPES = new Set(['grant_open', 'grant_house_stake', 'admin_reset', 'wager', 'payout', 'rake', 'fee', 'void', 'escrow_in', 'escrow_out']);
const nonNegative = (a: string) => a.startsWith('wallet:') || a.startsWith('escrow:');

/** Applies entries atomically (caller wraps in a transaction). Idempotent on key. */
export function postEntries(st: Store, idem: string, entries: Entry[], ts: string): { replay: boolean; result: string } {
  if (!idem) throw new LedgerError('idempotency key required');
  const prev = st.getIdem(idem);
  if (prev !== null) return { replay: true, result: prev };
  for (const e of entries) {
    if (!Number.isSafeInteger(e.amount) || e.amount <= 0) throw new LedgerError('bad amount');
    if (!TYPES.has(e.type)) throw new LedgerError('bad type ' + e.type);
    if (e.from === e.to) throw new LedgerError('self transfer');
    const fb = st.balance(e.from) - e.amount;
    if (nonNegative(e.from) && fb < 0) throw new LedgerError('insufficient_funds');
    st.setBalance(e.from, fb);
    st.setBalance(e.to, st.balance(e.to) + e.amount);
    const wallet = e.from.startsWith('wallet:') ? e.from : e.to.startsWith('wallet:') ? e.to : null;
    st.insertRow({ ...e, ts, idem, balance_after: wallet ? st.balance(wallet) : null });
  }
  const result = 'ok';
  st.setIdem(idem, result);
  return { replay: false, result };
}

export function conservation(st: Store) {
  let wallets = 0, escrow = 0, house = 0, sinks = 0, mint = 0, sum = 0;
  const rows = st.netFromRows(); const drift: string[] = [];
  for (const [a, b] of st.balances()) {
    sum += b;
    if (a.startsWith('wallet:')) wallets += b; else if (a.startsWith('escrow:')) escrow += b;
    else if (a === 'house') house += b; else if (a.startsWith('sink:')) sinks += b; else if (a === 'mint') mint += b;
    if ((rows.get(a) ?? 0) !== b) drift.push(a);
    if (nonNegative(a) && b < 0) drift.push(a + ' negative');
  }
  for (const [a, n] of rows) if (n !== 0 && st.balance(a) !== n && !drift.includes(a)) drift.push(a);
  const grants = -mint;
  return {
    ok: sum === 0 && drift.length === 0,
    formula: 'sum(wallets) + sum(open escrow) + house_float = grants − rake − fees',
    wallets, escrow, house_float: house, rake_and_fees: sinks, grants,
    lhs: wallets + escrow + house, rhs: grants - sinks, drift,
  };
}

export class MemStore implements Store {
  bal = new Map<string, number>(); rows: Row[] = []; idem = new Map<string, string>();
  balance(a: string) { return this.bal.get(a) ?? 0; }
  setBalance(a: string, v: number) { this.bal.set(a, v); }
  insertRow(r: Row) { this.rows.push(r); }
  getIdem(k: string) { return this.idem.get(k) ?? null; }
  setIdem(k: string, v: string) { this.idem.set(k, v); }
  balances() { return [...this.bal.entries()]; }
  netFromRows() { const m = new Map<string, number>(); for (const r of this.rows) { m.set(r.from, (m.get(r.from) ?? 0) - r.amount); m.set(r.to, (m.get(r.to) ?? 0) + r.amount); } return m; }
}
