import { describe, it, expect } from 'vitest';
import { MemStore, postEntries, conservation, LedgerError, Entry } from '../src/worker/ledger-core.ts';

function atomic(st: MemStore, f: () => void) {
  const snap = { bal: new Map(st.bal), rows: [...st.rows], idem: new Map(st.idem) };
  try { f(); } catch (e) { st.bal = snap.bal; st.rows = snap.rows; st.idem = snap.idem; throw e; }
}
const post = (st: MemStore, k: string, e: Entry[]) => atomic(st, () => postEntries(st, k, e, new Date().toISOString()));

describe('chip ledger and the conservation invariant', () => {
  it('grants, wagers, payouts, escrow and rake conserve', () => {
    const st = new MemStore();
    post(st, 'open:a', [{ from: 'mint', to: 'wallet:a', amount: 10000, type: 'grant_open', user: 'a' }]);
    post(st, 'open:b', [{ from: 'mint', to: 'wallet:b', amount: 10000, type: 'grant_open', user: 'b' }]);
    post(st, 'bj1', [{ from: 'wallet:a', to: 'house', amount: 500, type: 'wager', user: 'a' }]);
    post(st, 'bj1p', [{ from: 'house', to: 'wallet:a', amount: 1250, type: 'payout', user: 'a' }]);
    post(st, 'sit', [{ from: 'wallet:b', to: 'escrow:b:he-6max', amount: 5000, type: 'escrow_in', user: 'b' }]);
    post(st, 'he1', [{ from: 'escrow:b:he-6max', to: 'house', amount: 700, type: 'wager', user: 'b' }, { from: 'house', to: 'sink:rake', amount: 75, type: 'rake', user: 'b' }]);
    const c = conservation(st);
    expect(c.ok).toBe(true); expect(c.lhs).toBe(c.rhs); expect(c.grants).toBe(20000); expect(c.escrow).toBe(4300); expect(c.rake_and_fees).toBe(75);
  });
  it('a wallet can never go negative and a refused batch changes nothing', () => {
    const st = new MemStore();
    post(st, 'open:a', [{ from: 'mint', to: 'wallet:a', amount: 100, type: 'grant_open', user: 'a' }]);
    expect(() => post(st, 'x', [{ from: 'wallet:a', to: 'house', amount: 60, type: 'wager' }, { from: 'wallet:a', to: 'house', amount: 60, type: 'wager' }])).toThrow(LedgerError);
    expect(st.balance('wallet:a')).toBe(100); expect(st.rows.length).toBe(1); expect(conservation(st).ok).toBe(true);
  });
  it('idempotency: the same key never posts twice', () => {
    const st = new MemStore();
    post(st, 'open:a', [{ from: 'mint', to: 'wallet:a', amount: 100, type: 'grant_open' }]);
    post(st, 'open:a', [{ from: 'mint', to: 'wallet:a', amount: 100, type: 'grant_open' }]);
    expect(st.balance('wallet:a')).toBe(100);
  });
  it('drift is detected', () => {
    const st = new MemStore();
    post(st, 'open:a', [{ from: 'mint', to: 'wallet:a', amount: 100, type: 'grant_open' }]);
    st.setBalance('wallet:a', 101);
    expect(conservation(st).ok).toBe(false);
  });
});
