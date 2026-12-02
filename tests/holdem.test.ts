import { describe, it, expect } from 'vitest';
import * as HE from '../src/shared/holdem.ts';
import { canonicalDeck } from '../src/shared/cards.ts';
import { FairStream } from '../src/shared/fair.ts';
import { AGG_CAP } from '../src/shared/fair.config.ts';

const deck = (seed = 1, nonce = 0) => new FairStream(new Uint8Array(32).fill(seed), 'test', nonce).shuffle(canonicalDeck(1));
const hand = (stacks: number[], button = 0, d = deck()) => HE.newHand({ stacks, button, sb: 25, bb: 50, aggCap: AGG_CAP, deck: d, handNo: 1 });

describe("Hold'em betting core (Rafael) and the cap", () => {
  it('blinds, BB is aggression #1, first to act is left of the BB', () => {
    const s = hand([5000, 5000, 5000, 5000, 5000, 5000]);
    expect(s.agg).toBe(1); expect(s.currentBet).toBe(50); expect(s.toAct).toBe(3);
    expect(s.seats[1].street).toBe(25); expect(s.seats[2].street).toBe(50);
    expect(HE.conserved(s)).toBe(true);
  });
  it('heads-up: the button posts the small blind and acts first preflop', () => {
    const s = hand([5000, 5000], 0);
    expect(s.seats[0].street).toBe(25); expect(s.toAct).toBe(0);
  });
  it('BB option preflop is a raise', () => {
    const s = hand([5000, 5000, 5000]);
    HE.applyAction(s, 0, 'call'); HE.applyAction(s, 1, 'call');
    expect(s.toAct).toBe(2); expect(HE.legalSet(s, 2).list).toEqual(['check', 'raise', 'allin']);
  });
  it('9-max raise war reaches exactly AGG_CAP, then only fold/call; resets each street; maxDecisionIdx ≤ 35', () => {
    const s = hand(new Array(9).fill(1_000_000));
    const idx = new Array(9).fill(0);
    let guard = 0;
    while (s.street === 0 && !s.over && guard++ < 100) {
      const L = HE.legalSet(s, s.toAct); idx[s.toAct]++;
      if (L.has('raise')) HE.applyAction(s, s.toAct, 'raise', L.minRaiseTo); else HE.applyAction(s, s.toAct, 'call');
      if (s.street === 0 && s.agg === AGG_CAP && s.toAct >= 0) expect(HE.legalSet(s, s.toAct).list).toEqual(['fold', 'call']);
    }
    expect(s.street).toBe(1); expect(s.agg).toBe(0); expect(s.currentBet).toBe(0); expect(s.lastInc).toBe(50);
    expect(s.seats.every(q => q.canRaise && !q.acted)).toBe(true);
    // three more raise wars on flop, turn, river
    for (let st = 1; st <= 3; st++) {
      let g = 0;
      while (s.street === st && !s.over && g++ < 100) {
        const L = HE.legalSet(s, s.toAct); idx[s.toAct]++;
        if (L.has('bet')) HE.applyAction(s, s.toAct, 'bet', L.minRaiseTo);
        else if (L.has('raise')) HE.applyAction(s, s.toAct, 'raise', L.minRaiseTo);
        else HE.applyAction(s, s.toAct, L.has('call') ? 'call' : 'check');
      }
    }
    expect(s.over).toBe(true);
    expect(Math.max(...idx) - 1).toBeLessThanOrEqual(35);
    expect(HE.conserved(s)).toBe(true);
  });
  it('a deep stack cannot shove at the cap; an all-in over the call counts as aggression', () => {
    const s = hand([1_000_000, 1_000_000, 1_000_000]);
    HE.applyAction(s, 0, 'allin');
    expect(s.agg).toBe(2);
    const t = hand([1_000_000, 300, 1_000_000]);      // seat 1 (SB) short
    HE.applyAction(t, 0, 'raise', 100);              // agg 2
    HE.applyAction(t, 1, 'allin');                   // 300 > call → aggression even though not a full reopen? (300-100=200 ≥ 50: full)
    expect(t.agg).toBe(3);
  });
  it('short all-in does not reopen betting for a seat that already acted', () => {
    const s = hand([10_000, 10_000, 10_000, 1_130]);  // seat 3 is UTG with a short stack
    HE.applyAction(s, 3, 'call');                     // UTG limps 50 (left: 1,080)
    HE.applyAction(s, 0, 'raise', 1_000);             // BTN raises to 1,000 (inc 950)
    HE.applyAction(s, 1, 'call');
    HE.applyAction(s, 2, 'call');
    HE.applyAction(s, 3, 'allin');                    // to 1,130: inc 130 < 950 → incomplete
    expect(s.agg).toBe(3);
    expect(s.toAct).toBe(0);
    expect(HE.legalSet(s, 0).list).toEqual(['fold', 'call']);   // BTN already acted: no reopen
  });
  it('illegal intents throw with the unchanged legal set and never mutate', () => {
    const s = hand([5000, 5000, 5000]);
    const snap = JSON.stringify(s);
    expect(() => HE.applyAction(s, 1, 'call')).toThrow(HE.IllegalAction);
    expect(() => HE.applyAction(s, 0, 'check')).toThrow(HE.IllegalAction);
    expect(() => HE.applyAction(s, 0, 'raise', 60)).toThrow(HE.IllegalAction);
    expect(JSON.stringify(s)).toBe(snap);
  });
  it('side pots with an all-in short stack, rake 5% capped at 3 bb only after a flop', () => {
    const s = hand([500, 5000, 5000], 0);
    HE.applyAction(s, 0, 'allin'); HE.applyAction(s, 1, 'call'); HE.applyAction(s, 2, 'call');
    while (!s.over) { const L = HE.legalSet(s, s.toAct); HE.applyAction(s, s.toAct, L.has('check') ? 'check' : 'call'); }
    expect(s.result!.pots.length).toBeGreaterThanOrEqual(1);
    expect(s.result!.rake).toBe(Math.min(Math.floor(1500 * 5 / 100), 150));
    expect(HE.conserved(s)).toBe(true);
  });
  it('no flop, no drop; uncalled bet returned', () => {
    const s = hand([5000, 5000, 5000]);
    HE.applyAction(s, 0, 'raise', 150); HE.applyAction(s, 1, 'fold'); HE.applyAction(s, 2, 'fold');
    expect(s.over).toBe(true); expect(s.result!.rake).toBe(0);
    expect(s.result!.uncalled).toEqual({ seat: 0, amount: 100 });
    expect(s.seats[0].stack).toBe(5075);
    expect(HE.conserved(s)).toBe(true);
  });
  it('toPublicView never carries hidden hole cards during the hand', () => {
    const s = hand([5000, 5000, 5000]);
    const v = HE.toPublicView(s);
    expect(JSON.stringify(v)).not.toMatch(/hole/);
    expect(v.seats.every(q => q.shownHole === null)).toBe(true);
    for (const q of s.seats) for (const c of q.hole!) expect(JSON.stringify(v)).not.toContain(`"${c}"`);
  });
  it('random hands always conserve chips (1,000 hands)', () => {
    for (let n = 0; n < 1000; n++) {
      const seats = 2 + (n % 8);
      const s = HE.newHand({ stacks: Array.from({ length: seats }, (_, i) => 500 + ((n * 7919 + i * 104729) % 9000)), button: n % seats, sb: 25, bb: 50, aggCap: AGG_CAP, deck: deck(n % 250, n), handNo: n });
      let g = 0;
      while (!s.over && g++ < 400) {
        const L = HE.legalSet(s, s.toAct); const pick = L.list[(n + g) % L.list.length];
        HE.applyAction(s, s.toAct, pick, pick === 'bet' || pick === 'raise' ? L.minRaiseTo : 0);
      }
      expect(s.over).toBe(true);
      expect(HE.conserved(s)).toBe(true);
    }
  });
});
