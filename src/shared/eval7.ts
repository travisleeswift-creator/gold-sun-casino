// eval7.ts — 5-to-7-card Hold'em evaluator. Integer score: higher wins. Category in the top nibble group.
import { type Card, rankOf, suitOf, RANK_NAMES, RANK_PLURAL } from './cards.ts';

export const CAT = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];

function topBits(mask: number, n: number): number[] {
  const out: number[] = [];
  for (let r = 12; r >= 0 && out.length < n; r--) if (mask & (1 << r)) out.push(r);
  return out;
}
function straightHigh(mask: number): number {
  for (let hi = 12; hi >= 4; hi--) {
    const m = 0b11111 << (hi - 4);
    if ((mask & m) === m) return hi;
  }
  if ((mask & 0b1000000001111) === 0b1000000001111) return 3;   // wheel A-2-3-4-5, five high
  return -1;
}
const score = (cat: number, ks: number[]) => {
  let s = cat;
  for (let i = 0; i < 5; i++) s = s * 16 + (ks[i] ?? 0);
  return s;
};

/** Ranks given as 0..12, suits 0..3 — fast path used by the bot Monte Carlo. */
export function evalRS(ranks: number[], suits: number[]): number {
  const cnt = new Array(13).fill(0); const sm = [0, 0, 0, 0]; const sc = [0, 0, 0, 0];
  let mask = 0;
  for (let i = 0; i < ranks.length; i++) { cnt[ranks[i]]++; sm[suits[i]] |= 1 << ranks[i]; sc[suits[i]]++; mask |= 1 << ranks[i]; }
  for (let s = 0; s < 4; s++) if (sc[s] >= 5) {
    const sh = straightHigh(sm[s]);
    if (sh >= 0) return score(8, [sh]);
    return score(5, topBits(sm[s], 5));
  }
  let quad = -1, trips: number[] = [], pairs: number[] = [];
  for (let r = 12; r >= 0; r--) {
    if (cnt[r] === 4) quad = r; else if (cnt[r] === 3) trips.push(r); else if (cnt[r] === 2) pairs.push(r);
  }
  if (quad >= 0) return score(7, [quad, topBits(mask & ~(1 << quad), 1)[0]]);
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const t = trips[0]; const p = Math.max(trips[1] ?? -1, pairs[0] ?? -1);
    return score(6, [t, p]);
  }
  const sh = straightHigh(mask);
  if (sh >= 0) return score(4, [sh]);
  if (trips.length) return score(3, [trips[0], ...topBits(mask & ~(1 << trips[0]), 2)]);
  if (pairs.length >= 2) return score(2, [pairs[0], pairs[1], topBits(mask & ~(1 << pairs[0]) & ~(1 << pairs[1]), 1)[0]]);
  if (pairs.length === 1) return score(1, [pairs[0], ...topBits(mask & ~(1 << pairs[0]), 3)]);
  return score(0, topBits(mask, 5));
}

export function evalCards(cards: Card[]): number {
  return evalRS(cards.map(rankOf), cards.map(suitOf));
}
export const categoryOf = (s: number) => Math.floor(s / 16 ** 5);

/** Human label for the showdown highlighter, e.g. "Two pair, Aces and Kings, Queen kicker". */
export function describe(s: number): string {
  const cat = categoryOf(s);
  const k = [4, 3, 2, 1, 0].map(i => Math.floor(s / 16 ** i) % 16);
  const N = (r: number) => RANK_NAMES[r], P = (r: number) => RANK_PLURAL[r];
  switch (cat) {
    case 8: return k[0] === 12 ? 'Royal flush' : `Straight flush, ${N(k[0])} high`;
    case 7: return `Four ${P(k[0])}, ${N(k[1])} kicker`;
    case 6: return `Full house, ${P(k[0])} full of ${P(k[1])}`;
    case 5: return `Flush, ${N(k[0])} high`;
    case 4: return `Straight, ${N(k[0])} high`;
    case 3: return `Three ${P(k[0])}, ${N(k[1])} kicker`;
    case 2: return `Two pair, ${P(k[0])} and ${P(k[1])}, ${N(k[2])} kicker`;
    case 1: return `Pair of ${P(k[0])}, ${N(k[1])} kicker`;
    default: return `${N(k[0])} high`;
  }
}
