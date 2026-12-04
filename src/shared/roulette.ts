// roulette.ts — European / French single-zero rules, bets, limits and settlement (brief §8). Pure, no I/O.
import { FairStream } from './fair.ts';
import { drawRouletteICs, simulateRoulette, PHYSICS_VERSION, PHYSICS_CONSTANTS_HASH, ROULETTE_PHYSICS_JSON, type RouletteSimResult } from './roulette-physics.ts';

export const WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
export const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const colourOf = (n: number): 'green' | 'red' | 'black' => n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black';

export type RBand = 'salon' | 'prestige';
export const R_BANDS: Record<RBand, { label: string; insideMin: number; insideMax: number; outsideMin: number; outsideMax: number; maxLiability: number }> = {
  salon: { label: 'Salon', insideMin: 1, insideMax: 100, outsideMin: 5, outsideMax: 1000, maxLiability: 5000 },
  prestige: { label: 'Prestige', insideMin: 10, insideMax: 1000, outsideMin: 50, outsideMax: 10000, maxLiability: 50000 },
};
export type RWheel = 'european' | 'french';
export type EvenRule = 'none' | 'la_partage' | 'en_prison';

export type BetType = 'straight' | 'split' | 'street' | 'corner' | 'sixline' | 'first_four'
  | 'column' | 'dozen' | 'red' | 'black' | 'odd' | 'even' | 'low' | 'high';
export const PAYS: Record<BetType, number> = {
  straight: 35, split: 17, street: 11, corner: 8, sixline: 5, first_four: 8,
  column: 2, dozen: 2, red: 1, black: 1, odd: 1, even: 1, low: 1, high: 1,
};
export const EVEN_MONEY: BetType[] = ['red', 'black', 'odd', 'even', 'low', 'high'];
export interface RBet { type: BetType; numbers: number[]; amount: number; prison?: number }

const colOf = (n: number) => (n - 1) % 3;          // 0,1,2 within a row of the layout (1-2-3, 4-5-6, ...)
const rowOf = (n: number) => Math.floor((n - 1) / 3);
const key = (ns: number[]) => [...ns].sort((a, b) => a - b).join('-');

/** All legal inside combinations, so a pasted or crafted bet can't cover an illegal set. */
const INSIDE = new Map<string, BetType>();
(function build() {
  for (let n = 0; n <= 36; n++) INSIDE.set(key([n]), 'straight');
  for (let n = 1; n <= 36; n++) {
    if (colOf(n) < 2) INSIDE.set(key([n, n + 1]), 'split');
    if (n + 3 <= 36) INSIDE.set(key([n, n + 3]), 'split');
    if (colOf(n) < 2 && n + 4 <= 36) INSIDE.set(key([n, n + 1, n + 3, n + 4]), 'corner');
  }
  for (const n of [1, 2, 3]) INSIDE.set(key([0, n]), 'split');
  INSIDE.set(key([0, 1, 2]), 'street'); INSIDE.set(key([0, 2, 3]), 'street');
  for (let r = 0; r < 12; r++) INSIDE.set(key([3 * r + 1, 3 * r + 2, 3 * r + 3]), 'street');
  for (let r = 0; r < 11; r++) INSIDE.set(key([1, 2, 3, 4, 5, 6].map(x => x + 3 * r)), 'sixline');
  INSIDE.set(key([0, 1, 2, 3]), 'first_four');
})();
export function insideType(numbers: number[]): BetType | null { return INSIDE.get(key(numbers)) ?? null; }

export function outsideNumbers(type: BetType, idx = 0): number[] {
  const all = Array.from({ length: 36 }, (_, i) => i + 1);
  switch (type) {
    case 'column': return all.filter(n => colOf(n) === idx);
    case 'dozen': return all.filter(n => Math.floor((n - 1) / 12) === idx);
    case 'red': return all.filter(n => REDS.has(n));
    case 'black': return all.filter(n => !REDS.has(n));
    case 'odd': return all.filter(n => n % 2 === 1);
    case 'even': return all.filter(n => n % 2 === 0);
    case 'low': return all.filter(n => n <= 18);
    case 'high': return all.filter(n => n >= 19);
    default: return [];
  }
}
export const isOutside = (t: BetType) => ['column', 'dozen', ...EVEN_MONEY].includes(t);

export function normaliseBet(b: RBet): RBet {
  if (!b || typeof b !== 'object' || !(b.type in PAYS)) throw new Error('bad bet type');
  if (!Number.isInteger(b.amount) || b.amount <= 0) throw new Error('bad amount');
  if (isOutside(b.type)) {
    const cands = b.type === 'column' || b.type === 'dozen' ? [0, 1, 2].map(i => outsideNumbers(b.type, i)) : [outsideNumbers(b.type)];
    const want = key(b.numbers ?? []);
    const hit = cands.find(c => key(c) === want) ?? (cands.length === 1 ? cands[0] : null);
    if (!hit) throw new Error('bad outside bet');
    return { type: b.type, numbers: hit, amount: b.amount };
  }
  const nums = (b.numbers ?? []).map(Number);
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 36) || new Set(nums).size !== nums.length) throw new Error('bad numbers');
  const t = insideType(nums);
  if (t !== b.type) throw new Error(`numbers do not form a ${b.type}`);
  return { type: t, numbers: [...nums].sort((a, b2) => a - b2), amount: b.amount };
}

/** Racetrack call bets (French tables). One chip unit per piece. */
export function announced(call: string, unit: number, n = 0): RBet[] {
  const S = (a: number) => ({ type: 'straight' as BetType, numbers: [a], amount: unit });
  const P = (a: number, b: number) => ({ type: 'split' as BetType, numbers: [a, b], amount: unit });
  const nb = (x: number, d: number) => WHEEL_ORDER[(WHEEL_ORDER.indexOf(x) + d + 37) % 37];
  switch (call) {
    case 'voisins': return [{ type: 'street', numbers: [0, 2, 3], amount: unit * 2 }, P(4, 7), P(12, 15), P(18, 21), P(19, 22),
      { type: 'corner', numbers: [25, 26, 28, 29], amount: unit * 2 }, P(32, 35)];
    case 'tiers': return [P(5, 8), P(10, 11), P(13, 16), P(23, 24), P(27, 30), P(33, 36)];
    case 'orphelins': return [S(1), P(6, 9), P(14, 17), P(17, 20), P(31, 34)];
    case 'jeu_zero': return [P(0, 3), P(12, 15), S(26), P(32, 35)];
    case 'neighbours': return [-2, -1, 0, 1, 2].map(d => S(nb(n, d)));
    default: throw new Error('unknown call');
  }
}

export function validateBets(bets: RBet[], band: RBand): RBet[] {
  const lim = R_BANDS[band];
  if (!Array.isArray(bets) || bets.length === 0) throw new Error('place at least one bet');
  if (bets.length > 200) throw new Error('too many bets');
  const out = bets.map(normaliseBet);
  // merge identical spots so limits apply per spot
  const merged = new Map<string, RBet>();
  for (const b of out) { const k = b.type + ':' + key(b.numbers); const m = merged.get(k); if (m) m.amount += b.amount; else merged.set(k, { ...b }); }
  for (const b of merged.values()) {
    const [mn, mx] = isOutside(b.type) ? [lim.outsideMin, lim.outsideMax] : [lim.insideMin, lim.insideMax];
    if (b.amount < mn || b.amount > mx) throw new Error(`${b.type} must be ${mn}–${mx} GC`);
  }
  const res = [...merged.values()];
  const liab = maxLiability(res);
  if (liab > lim.maxLiability) throw new Error(`Maximum liability of ${lim.maxLiability.toLocaleString('en-GB')} GC per spin (this layout risks ${liab.toLocaleString('en-GB')} GC)`);
  return res;
}
/** Largest net amount the house could pay on any pocket. */
export function maxLiability(bets: RBet[]): number {
  let worst = 0;
  for (let p = 0; p <= 36; p++) {
    let net = 0;
    for (const b of bets) net += b.numbers.includes(p) ? b.amount * PAYS[b.type] : -b.amount;
    worst = Math.max(worst, net);
  }
  return worst;
}

export interface SpinSettlement { pocket: number; returned: number; lines: { bet: RBet; ret: number; note: string }[]; prison: RBet[] }
/** Settle bets on a pocket. prison entries are even-money bets already en prison from earlier zeros. */
export function settle(bets: RBet[], pocket: number, rule: EvenRule): SpinSettlement {
  const lines: SpinSettlement['lines'] = []; const prison: RBet[] = []; let returned = 0;
  for (const b of bets) {
    const win = b.numbers.includes(pocket);
    let ret = 0, note = '';
    if (b.prison) {
      if (pocket === 0) {
        if (b.prison >= 2) { ret = Math.floor(b.amount / 2); note = 'Second prison cap reached: La Partage, half returned'; }
        else { prison.push({ ...b, prison: b.prison + 1 }); note = 'Zero again: stays en prison'; }
      } else if (win) { ret = b.amount; note = 'Released from prison: stake returned'; }
      else note = 'Lost from prison';
    } else if (win) { ret = b.amount * (PAYS[b.type] + 1); note = `Wins ${PAYS[b.type]}:1`; }
    else if (pocket === 0 && EVEN_MONEY.includes(b.type) && rule === 'la_partage') { ret = Math.floor(b.amount / 2); note = 'La Partage: half returned'; }
    else if (pocket === 0 && EVEN_MONEY.includes(b.type) && rule === 'en_prison') { prison.push({ ...b, prison: 1 }); note = 'En prison: rides the next spin'; }
    else note = 'Lose';
    returned += ret; lines.push({ bet: b, ret, note });
  }
  return { pocket, returned, lines, prison };
}

/**
 * Spin result (roulette-fp/1.0.0). Draw order on the spin's nonce: the initial conditions (wheelW, ballW, releaseA,
 * releaseH, salt, wheelPhase), each integer rejection-sampled from the HMAC stream. Anika's Q32.32 fixed-point
 * integrator then runs at 120 Hz with a 900-step cap and a deterministic force-settle rule; the pocket is wherever
 * the ball settles. Pure integer maths, so the browser verifier and the Python vector generator reproduce it exactly.
 */
export function drawSpin(s: FairStream) {
  const ics = drawRouletteICs(s);
  const sim = simulateRoulette(ics);
  return { ics, pocketIndex: sim.pocketIndex, pocket: sim.pocket, settleStep: sim.settleStep, finalHash: sim.finalHash, sim, cursor: s.cursor, word: s.word };
}
/** Compact trajectory for the client: [tMs, r, y, thetaBall, thetaWheel] at 30 Hz, 5 decimals. Rendering only. */
export function animFrames(sim: RouletteSimResult) {
  const q = (x: number) => Math.round(x * 1e5) / 1e5;
  return { frames: sim.frames.map(f => [f.tMs, q(f.r), q(f.y), q(f.thetaBall), q(f.thetaWheel)]), events: sim.events.map(e => [e.tMs, e.kind === 'diamond' ? 1 : e.kind === 'fret' ? 2 : 3, Math.round(e.impulse * 100) / 100]) };
}
/** Visual duration: the integrator's settle time plus a short tail (deterministic, from the initial conditions). */
/** Pre-1.0 spins (roulette "v1-2d", physics_constants_hash null): the pocket was rejection-sampled straight from the
 *  stream after the logged ICs. Kept only so transcripts recorded before the integrator shipped still verify. */
export function drawSpinLegacy(s: FairStream) {
  const ics = { wheelW: 2100 + s.int(601), ballW: 18000 + s.int(10001), releaseA: s.int(65536), releaseH: s.int(1001), salt: s.uint32() };
  const pocketIndex = s.int(37);
  return { ics, pocketIndex, pocket: WHEEL_ORDER[pocketIndex] };
}
export const spinDurationMs = (settleStep: number) => Math.round(settleStep * 1000 / 120) + 100;
export { PHYSICS_VERSION, PHYSICS_CONSTANTS_HASH, ROULETTE_PHYSICS_JSON };
