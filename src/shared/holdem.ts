// holdem.ts — Rafael's betting core (legalSet / applyAction / toPublicView) plus the next cut:
// blind posting, street advance with the per-street cap reset, side pots, rake and showdown.
// Pure TS, no I/O, no imports from fair/ or bots/.
import type { Card } from './cards.ts';
import { evalCards, describe } from './eval7.ts';

export type HAct = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';
export type Status = 'active' | 'folded' | 'allin' | 'out';
export const STREET_NAMES = ['preflop', 'flop', 'turn', 'river'] as const;

export interface HSeat {
  id: number; stack: number; street: number; total: number;   // street = committed this street
  status: Status; canRaise: boolean; acted: boolean;
  hole: [Card, Card] | null; shown: boolean;
}
export interface HAction { seat: number; street: number; kind: HAct | 'sb' | 'bb'; amount: number }
export interface HState {
  n: number; street: 0 | 1 | 2 | 3; board: Card[]; seats: HSeat[];
  button: number; toAct: number; currentBet: number; lastInc: number; bb: number; sb: number;
  agg: number; aggCap: number; over: boolean; handNo: number;
  actions: HAction[]; deck: Card[]; deckPos: number; dealt: { pos: number; card: Card; to: string }[];
  startStacks: number[]; result: HandResult | null; sawFlop: boolean;
}
export interface LegalSet {
  has(a: HAct): boolean;
  toCall: number; minRaiseTo: number; maxTo: number;
  list: HAct[];
}
export class IllegalAction extends Error {
  constructor(public reason: string, public legal: HAct[]) { super(reason); }
}

// ---------------- Rafael's betting core ----------------
export function legalSet(s: HState, seat: number): LegalSet {
  const p = s.seats[seat], list: HAct[] = [];
  const toCall = Math.max(0, s.currentBet - p.street);
  // A raise needs someone left who could respond: if every other live seat is all-in, only check/call/fold.
  const othersCanAct = s.seats.some(q => q.id !== seat && q.status === 'active');
  const room = s.agg < s.aggCap && p.canRaise && othersCanAct;
  const maxTo = p.street + p.stack;
  const minRaiseTo = Math.min(s.currentBet + s.lastInc, maxTo);
  if (p.status === 'active' && !s.over && s.toAct === seat) {
    if (toCall > 0) {
      list.push('fold', 'call');                         // call == call-all-in when stack <= toCall
      if (p.stack > toCall && room) {
        if (minRaiseTo < maxTo) list.push('raise');
        list.push('allin');                              // all-in strictly over the call: aggression
      }
    } else {
      list.push('check');
      if (p.stack > 0 && room) {
        if (minRaiseTo < maxTo) list.push(s.currentBet === 0 ? 'bet' : 'raise'); // BB option preflop is a raise
        list.push('allin');
      }
    }
  }
  return { list, toCall, minRaiseTo, maxTo, has: (a) => list.includes(a) };
}

export function applyAction(s: HState, seat: number, a: HAct, to = 0): void {
  if (s.over || seat !== s.toAct) throw new IllegalAction('not_your_turn', []);
  const L = legalSet(s, seat), p = s.seats[seat];
  if (!L.has(a)) throw new IllegalAction('illegal_action', L.list);   // no mutation, no debit
  if ((a === 'bet' || a === 'raise') && !(Number.isInteger(to) && to >= L.minRaiseTo && to < L.maxTo))
    throw new IllegalAction('bad_amount', L.list);
  let aggressive = false, amount = 0;
  switch (a) {
    case 'fold': p.status = 'folded'; break;
    case 'check': break;
    case 'call': {
      const c = Math.min(L.toCall, p.stack); p.stack -= c; p.street += c; p.total += c; amount = c;
      if (p.stack === 0) p.status = 'allin'; break;
    }
    default: {                                            // bet | raise | allin (over the call)
      const target = a === 'allin' ? L.maxTo : to;
      const inc = target - s.currentBet, full = inc >= s.lastInc;
      const put = target - p.street;
      p.stack -= put; p.street = target; p.total += put; amount = target;
      if (p.stack === 0) p.status = 'allin';
      s.currentBet = target; aggressive = true; s.agg++;  // short all-ins count toward the cap
      if (full) { s.lastInc = inc; for (const q of s.seats) if (q.id !== seat) q.canRaise = true; }
      else for (const q of s.seats) if (q.id !== seat && q.acted) q.canRaise = false; // incomplete raise: no reopen for seats that already acted
      for (const q of s.seats) if (q.id !== seat && q.status === 'active') q.acted = false;
    }
  }
  p.acted = true;
  if (aggressive) p.canRaise = false;                     // cannot re-raise own raise unaided
  s.actions.push({ seat, street: s.street, kind: a, amount });
  s.toAct = nextToAct(s, seat);                           // -1 when the round closes
  progress(s);
}

function nextToAct(s: HState, from: number): number {
  for (let i = 1; i <= s.n; i++) {
    const q = s.seats[(from + i) % s.n];
    if (q.status === 'active' && (!q.acted || q.street < s.currentBet)) return q.id;
  }
  return -1;
}

// ---- Projection: this is the ONLY thing bots/** and other clients see ----
export interface PublicSeat {
  id: number; stack: number; street: number; total: number; status: Status;
  shownHole: readonly [Card, Card] | null;
}
export interface PublicView {
  handNo: number; n: number; street: number; board: readonly Card[]; button: number; toAct: number;
  sb: number; bb: number; currentBet: number; lastInc: number; agg: number; aggCap: number; pot: number;
  over: boolean; finalTable: boolean;
  seats: readonly PublicSeat[];
  actions: readonly HAction[];
}
export function toPublicView(s: HState): PublicView {
  return {
    handNo: s.handNo, n: s.n, street: s.street, board: [...s.board], button: s.button, toAct: s.toAct,
    sb: s.sb, bb: s.bb, currentBet: s.currentBet, lastInc: s.lastInc, agg: s.agg, aggCap: s.aggCap,
    pot: s.seats.reduce((a, q) => a + q.total, 0), over: s.over, finalTable: false,
    seats: s.seats.map(q => ({
      id: q.id, stack: q.stack, street: q.street, total: q.total, status: q.status,
      // populated only after the hand, only for shown seats; never for folded or mucked
      shownHole: s.over && q.shown && q.status !== 'folded' && q.hole ? [q.hole[0], q.hole[1]] as const : null })),
    actions: s.actions.map(x => ({ ...x })),
  };
}

// ---------------- Next cut: hand setup, streets, pots, showdown ----------------
export interface HandResult {
  pots: { amount: number; eligible: number[]; winners: number[]; share: number[] }[];
  rake: number; uncalled: { seat: number; amount: number } | null;
  showdown: boolean; hands: { seat: number; score: number; label: string }[];
  delta: number[];
}

/** Starts a hand. deck is the shuffled 52-card deck from the fair stream (positions are published). */
export function newHand(opts: { stacks: number[]; button: number; sb: number; bb: number; aggCap: number; deck: Card[]; handNo: number }): HState {
  const n = opts.stacks.length;
  if (n < 2) throw new Error('need two seats');
  const seats: HSeat[] = opts.stacks.map((st, id) => ({ id, stack: st, street: 0, total: 0, status: st > 0 ? 'active' : 'out',
    canRaise: true, acted: false, hole: null, shown: false }));
  const s: HState = { n, street: 0, board: [], seats, button: opts.button, toAct: -1, currentBet: 0, lastInc: opts.bb, bb: opts.bb, sb: opts.sb,
    agg: 0, aggCap: opts.aggCap, over: false, handNo: opts.handNo, actions: [], deck: opts.deck, deckPos: 0, dealt: [],
    startStacks: [...opts.stacks], result: null, sawFlop: false };
  const live = seats.filter(q => q.status !== 'out').map(q => q.id);
  if (live.length < 2) throw new Error('need two players with chips');
  const after = (x: number) => { for (let i = 1; i <= n; i++) { const j = (x + i) % n; if (seats[j].status !== 'out') return j; } return x; };
  const sbSeat = live.length === 2 ? opts.button : after(opts.button);   // heads-up: the button posts the small blind
  const bbSeat = after(sbSeat);
  // deal: two rounds, one card at a time, starting left of the button
  for (let r = 0; r < 2; r++) for (let i = 1; i <= n; i++) {
    const q = seats[(opts.button + i) % n]; if (q.status === 'out') continue;
    const c = s.deck[s.deckPos]; s.dealt.push({ pos: s.deckPos, card: c, to: `seat${q.id}` }); s.deckPos++;
    if (!q.hole) q.hole = [c, c]; else q.hole[1] = c;
    if (r === 0) q.hole = [c, '' as Card];
  }
  post(s, sbSeat, opts.sb, 'sb'); post(s, bbSeat, opts.bb, 'bb');
  s.currentBet = opts.bb; s.lastInc = opts.bb;
  s.agg = 1;                                              // counting rule: the big blind is aggression #1 preflop
  s.toAct = nextToAct(s, bbSeat);
  progress(s);
  return s;
}
function post(s: HState, seat: number, amt: number, kind: 'sb' | 'bb') {
  const q = s.seats[seat], put = Math.min(amt, q.stack);
  q.stack -= put; q.street += put; q.total += put; if (q.stack === 0) q.status = 'allin';
  s.actions.push({ seat, street: 0, kind, amount: put });
}
function deal(s: HState, k: number, label: string) {
  s.dealt.push({ pos: s.deckPos, card: s.deck[s.deckPos], to: 'burn' }); s.deckPos++;
  for (let i = 0; i < k; i++) { const c = s.deck[s.deckPos]; s.dealt.push({ pos: s.deckPos, card: c, to: label }); s.board.push(c); s.deckPos++; }
}

/** After every action: close the round, deal streets, or finish the hand. */
function progress(s: HState) {
  for (;;) {
    if (s.over) return;
    const inHand = s.seats.filter(q => q.status === 'active' || q.status === 'allin');
    if (inHand.length === 1) { finish(s); return; }
    if (s.toAct !== -1) return;
    if (s.street === 3) { finish(s); return; }
    // street advance: per-street reset (cap counter, bet level, increment, acted, reopen)
    s.street = (s.street + 1) as 1 | 2 | 3;
    deal(s, s.street === 1 ? 3 : 1, STREET_NAMES[s.street]);
    if (s.street === 1) s.sawFlop = true;
    s.agg = 0; s.currentBet = 0; s.lastInc = s.bb;
    for (const q of s.seats) { q.street = 0; q.acted = false; q.canRaise = true; }
    const canAct = s.seats.filter(q => q.status === 'active');
    s.toAct = canAct.length >= 2 ? nextToAct(s, s.button) : -1;   // everyone else all-in: run the board out
  }
}

export function computePots(s: HState) {
  const contrib = s.seats.map(q => q.total);
  const live = s.seats.filter(q => q.status !== 'folded' && q.status !== 'out' && q.total > 0).map(q => q.id);
  const levels = [...new Set(live.map(i => contrib[i]))].sort((a, b) => a - b);
  const pots: { amount: number; eligible: number[]; contributors: number }[] = [];
  let prev = 0;
  for (const L of levels) {
    let amount = 0, contributors = 0;
    for (let i = 0; i < s.n; i++) { const part = Math.min(contrib[i], L) - Math.min(contrib[i], prev); if (part > 0) { amount += part; contributors++; } }
    if (amount > 0) pots.push({ amount, eligible: live.filter(i => contrib[i] >= L), contributors });
    prev = L;
  }
  // folded chips above the top live level (rare) join the last pot
  const rest = contrib.reduce((a, c) => a + Math.max(0, c - prev), 0);
  if (rest > 0 && pots.length) pots[pots.length - 1].amount += rest;
  return pots;
}

function finish(s: HState) {
  s.over = true; s.toAct = -1;
  const inHand = s.seats.filter(q => q.status === 'active' || q.status === 'allin');
  // uncalled bet: the top contributor's excess over the next-highest contribution goes straight back, never raked
  let uncalled: HandResult['uncalled'] = null;
  const byTotal = [...s.seats].sort((a, b) => b.total - a.total);
  if (byTotal.length > 1 && byTotal[0].total > byTotal[1].total) {
    const q = byTotal[0], amt = q.total - byTotal[1].total;
    q.total -= amt; q.stack += amt; uncalled = { seat: q.id, amount: amt };
  }
  const raw = computePots(s);
  const contested = raw.reduce((a, p) => a + p.amount, 0);
  let rake = s.sawFlop ? Math.min(Math.floor(contested * 5 / 100), 3 * s.bb) : 0;   // 5%, cap 3 bb, no flop no drop
  const showdown = inHand.length >= 2;
  const hands: HandResult['hands'] = [];
  const score = new Map<number, number>();
  if (showdown) for (const q of inHand) {
    const sc = evalCards([...q.hole!, ...s.board]); score.set(q.id, sc); q.shown = true;
    hands.push({ seat: q.id, score: sc, label: describe(sc) });
  }
  const order = Array.from({ length: s.n }, (_, i) => (s.button + 1 + i) % s.n);   // odd chip: first winner left of the button
  const pots: HandResult['pots'] = [];
  for (const p of raw) {
    let amount = p.amount;
    const take = Math.min(rake, amount); amount -= take; rake -= take;
    let winners: number[];
    if (!showdown) winners = [inHand[0].id];
    else { const best = Math.max(...p.eligible.map(i => score.get(i)!)); winners = p.eligible.filter(i => score.get(i) === best); }
    winners.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const each = Math.floor(amount / winners.length); let odd = amount - each * winners.length;
    const share = winners.map(() => each);
    for (let i = 0; odd > 0; i = (i + 1) % winners.length, odd--) share[i]++;
    winners.forEach((w, i) => { s.seats[w].stack += share[i]; });
    pots.push({ amount: p.amount, eligible: p.eligible, winners, share });
  }
  const rakeTaken = (s.sawFlop ? Math.min(Math.floor(contested * 5 / 100), 3 * s.bb) : 0) - rake;
  for (const q of s.seats) { q.street = 0; }
  s.result = { pots, rake: rakeTaken, uncalled, showdown, hands, delta: s.seats.map((q, i) => q.stack - s.startStacks[i]) };
}

/** Chip conservation inside one hand: stacks + rake must equal the starting stacks. */
export function conserved(s: HState): boolean {
  const start = s.startStacks.reduce((a, b) => a + b, 0);
  const now = s.seats.reduce((a, q) => a + q.stack + (s.over ? 0 : q.total), 0) + (s.result?.rake ?? 0);
  return start === now;
}
