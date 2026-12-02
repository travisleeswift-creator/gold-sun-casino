// blackjack.ts — pure rules engine (brief §6). No I/O. The table supplies draw() from the provably-fair shoe.
import { type Card, rankOf, suitOf } from './cards.ts';

export type BJVariantId = 'vegas-s17' | 'vegas-h17' | 'euro6' | 'euro2';
export interface BJRules { id: BJVariantId; label: string; decks: number; hole: boolean; h17: boolean; cut: number }
export const BJ_VARIANTS: Record<BJVariantId, BJRules> = {
  'vegas-s17': { id: 'vegas-s17', label: 'Vegas shoe · S17 · 6 decks · hole card + peek', decks: 6, hole: true, h17: false, cut: 234 },
  'vegas-h17': { id: 'vegas-h17', label: 'Vegas shoe · H17 · 6 decks · hole card + peek', decks: 6, hole: true, h17: true, cut: 234 },
  'euro6': { id: 'euro6', label: 'European · S17 · 6 decks · no hole card', decks: 6, hole: false, h17: false, cut: 234 },
  'euro2': { id: 'euro2', label: 'European · S17 · 2 decks · no hole card', decks: 2, hole: false, h17: false, cut: 78 },
};
export const BJ_BANDS = [
  { min: 25, max: 500 }, { min: 100, max: 2000 }, { min: 500, max: 10000 }, { min: 1000, max: 25000 },
];
export const BJ_SEATS = 5;
export const BJ_MAX_BOXES = 3;
export const BJ_MAX_SPLITS = 3;

export type BJAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender';
export interface BJHand {
  cards: Card[]; bet: number; doubled: boolean; done: boolean; surrendered: boolean;
  fromSplit: boolean; splitAces: boolean; outcome?: string; ret?: number;
}
export interface BJBox {
  seat: number; main: number; pp: number; t213: number; hands: BJHand[];
  splits: number; insurance: number; insuranceDecided: boolean;
  ppResult?: string; ppRet: number; t213Result?: string; t213Ret: number; insRet: number;
}
export interface BJRound {
  variant: BJVariantId; band: number;
  boxes: BJBox[]; dealer: Card[]; dealerHoleHidden: boolean;
  phase: 'insurance' | 'play' | 'settled';
  active: [number, number] | null;
  staked: number;          // total GC wagered this round (main + side + doubles + splits + insurance)
  returned: number;        // total GC returned at settlement (stakes + winnings)
  dealerResult?: string;
  log: string[];
}
export interface BetSpec { seat: number; main: number; pp?: number; t213?: number }
export class BJError extends Error { constructor(public reason: string) { super(reason); } }

const isTen = (c: Card) => rankOf(c) >= 8 && rankOf(c) <= 11;          // T J Q K
const isAce = (c: Card) => rankOf(c) === 12;
export function cardValue(c: Card): number { const r = rankOf(c); return r === 12 ? 11 : r >= 8 ? 10 : r + 2; }
export function total(cards: Card[]): { total: number; soft: boolean } {
  let t = 0, aces = 0;
  for (const c of cards) { t += cardValue(c); if (isAce(c)) aces++; }
  while (t > 21 && aces > 0) { t -= 10; aces--; }
  return { total: t, soft: aces > 0 };
}
export const isNatural = (h: BJHand) => !h.fromSplit && h.cards.length === 2 && total(h.cards).total === 21;
const dealerBJ = (d: Card[]) => d.length === 2 && total(d).total === 21;
const isRed = (c: Card) => c[1] === 'd' || c[1] === 'h';

export function perfectPairs(a: Card, b: Card): [string, number] | null {
  if (rankOf(a) !== rankOf(b)) return null;
  if (suitOf(a) === suitOf(b)) return ['Perfect pair', 25];
  if (isRed(a) === isRed(b)) return ['Coloured pair', 12];
  return ['Mixed pair', 6];
}
export function twentyOnePlus3(cs: Card[]): [string, number] | null {
  const r = cs.map(rankOf).sort((x, y) => x - y), s = cs.map(suitOf);
  const flush = s[0] === s[1] && s[1] === s[2];
  const trips = r[0] === r[1] && r[1] === r[2];
  const straight = (r[0] + 1 === r[1] && r[1] + 1 === r[2]) || (r[0] === 0 && r[1] === 1 && r[2] === 12);
  if (trips && flush) return ['Suited three of a kind', 100];
  if (straight && flush) return ['Straight flush', 40];
  if (trips) return ['Three of a kind', 30];
  if (straight) return ['Straight', 10];
  if (flush) return ['Flush', 5];
  return null;
}

export function validateBets(bets: BetSpec[], band: number): void {
  const b = BJ_BANDS[band]; if (!b) throw new BJError('bad_band');
  if (!Array.isArray(bets) || bets.length < 1 || bets.length > BJ_MAX_BOXES) throw new BJError('play 1 to 3 boxes');
  const seen = new Set<number>();
  for (const x of bets) {
    if (!Number.isInteger(x.seat) || x.seat < 0 || x.seat >= BJ_SEATS || seen.has(x.seat)) throw new BJError('bad_seat');
    seen.add(x.seat);
    if (!Number.isInteger(x.main) || x.main < b.min || x.main > b.max) throw new BJError(`main bet must be ${b.min}–${b.max}`);
    for (const side of [x.pp ?? 0, x.t213 ?? 0])
      if (!Number.isInteger(side) || side < 0 || side > b.max) throw new BJError('side bet out of range');
  }
}
/** Total stake needed to deal these bets (main + side bets). */
export const betsStake = (bets: BetSpec[]) => bets.reduce((a, x) => a + x.main + (x.pp ?? 0) + (x.t213 ?? 0), 0);

export function startRound(variant: BJVariantId, band: number, bets: BetSpec[], draw: () => Card): BJRound {
  validateBets(bets, band);
  const rules = BJ_VARIANTS[variant];
  const sorted = [...bets].sort((a, b) => a.seat - b.seat);       // seat order left to right
  const boxes: BJBox[] = sorted.map(x => ({
    seat: x.seat, main: x.main, pp: x.pp ?? 0, t213: x.t213 ?? 0, splits: 0, insurance: 0, insuranceDecided: false,
    ppRet: 0, t213Ret: 0, insRet: 0,
    hands: [{ cards: [], bet: x.main, doubled: false, done: false, surrendered: false, fromSplit: false, splitAces: false }],
  }));
  const r: BJRound = { variant, band, boxes, dealer: [], dealerHoleHidden: rules.hole, phase: 'play', active: null,
    staked: betsStake(bets), returned: 0, log: [] };
  for (const bx of boxes) bx.hands[0].cards.push(draw());
  r.dealer.push(draw());
  for (const bx of boxes) bx.hands[0].cards.push(draw());
  if (rules.hole) r.dealer.push(draw());
  // side bets settle on the deal
  for (const bx of boxes) {
    const [a, b] = bx.hands[0].cards;
    if (bx.pp) { const pp = perfectPairs(a, b); bx.ppResult = pp ? pp[0] : 'No pair'; bx.ppRet = pp ? bx.pp * (pp[1] + 1) : 0; }
    if (bx.t213) { const t = twentyOnePlus3([a, b, r.dealer[0]]); bx.t213Result = t ? t[0] : 'No hand'; bx.t213Ret = t ? bx.t213 * (t[1] + 1) : 0; }
    if (isNatural(bx.hands[0])) bx.hands[0].done = true;
  }
  if (isAce(r.dealer[0])) { r.phase = 'insurance'; r.log.push('Insurance offered (dealer shows an Ace)'); return r; }
  if (rules.hole && isTen(r.dealer[0])) { if (peek(r)) return r; }
  return advance(r, draw);
}

/** Vegas peek. Returns true if the dealer has blackjack (round settled). */
function peek(r: BJRound): boolean {
  if (!BJ_VARIANTS[r.variant].hole) return false;
  if (dealerBJ(r.dealer)) { r.log.push('Dealer peeks: blackjack'); settle(r); return true; }
  r.log.push('Dealer peeks: no blackjack');
  return false;
}

/** Insurance decision for one box (also even money on a natural). Returns the extra stake to debit. */
export function insurance(r: BJRound, boxIdx: number, take: boolean, draw: () => Card): number {
  if (r.phase !== 'insurance') throw new BJError('insurance not offered');
  const bx = r.boxes[boxIdx]; if (!bx || bx.insuranceDecided) throw new BJError('bad_box');
  bx.insuranceDecided = true;
  const amt = take ? Math.floor(bx.main / 2) : 0;
  bx.insurance = amt; r.staked += amt;
  if (r.boxes.every(b => b.insuranceDecided)) {
    r.phase = 'play';
    if (!peek(r)) advance(r, draw);
  }
  return amt;
}
export function insuranceStake(r: BJRound, boxIdx: number): number { return Math.floor(r.boxes[boxIdx].main / 2); }

export function legalActions(r: BJRound): BJAction[] {
  if (r.phase !== 'play' || !r.active) return [];
  const bx = r.boxes[r.active[0]], h = bx.hands[r.active[1]];
  if (h.done) return [];
  const out: BJAction[] = ['hit', 'stand'];
  if (h.splitAces) return ['stand'];
  if (h.cards.length === 2) {
    out.push('double');
    const [a, b] = h.cards;
    const pair = rankOf(a) === rankOf(b) || (isTen(a) && isTen(b));
    if (pair && bx.splits < BJ_MAX_SPLITS) out.push('split');
    if (!h.fromSplit && bx.hands.length === 1) out.push('surrender');
  }
  return out;
}
/** Extra stake an action needs (double and split put up one more main bet). */
export function actionStake(r: BJRound, a: BJAction): number {
  if (!r.active) return 0;
  const h = r.boxes[r.active[0]].hands[r.active[1]];
  return a === 'double' || a === 'split' ? h.bet : 0;
}

export function act(r: BJRound, a: BJAction, draw: () => Card): number {
  const legal = legalActions(r);
  if (!legal.includes(a)) throw new BJError(`illegal action: ${a}`);
  const [bi, hi] = r.active!; const bx = r.boxes[bi]; const h = bx.hands[hi];
  let extra = 0;
  switch (a) {
    case 'hit': h.cards.push(draw()); if (total(h.cards).total >= 21) h.done = true; break;
    case 'stand': h.done = true; break;
    case 'double': extra = h.bet; h.bet *= 2; h.doubled = true; h.cards.push(draw()); h.done = true; break;
    case 'surrender': h.surrendered = true; h.done = true; break;
    case 'split': {
      extra = h.bet; bx.splits++;
      const aces = isAce(h.cards[0]);
      const second = h.cards.pop()!;
      const nh: BJHand = { cards: [second], bet: h.bet, doubled: false, done: false, surrendered: false, fromSplit: true, splitAces: aces };
      h.fromSplit = true; h.splitAces = aces;
      bx.hands.splice(hi + 1, 0, nh);
      h.cards.push(draw());
      if (aces) { h.done = true; nh.cards.push(draw()); nh.done = true; }   // aces split once, one card each
      else if (total(h.cards).total === 21) h.done = true;
      break;
    }
  }
  r.staked += extra;
  advance(r, draw);
  return extra;
}

function advance(r: BJRound, draw: () => Card): BJRound {
  for (let bi = 0; bi < r.boxes.length; bi++) {
    const bx = r.boxes[bi];
    for (let hi = 0; hi < bx.hands.length; hi++) {
      const h = bx.hands[hi];
      if (h.done) continue;
      if (h.cards.length === 1) {               // second card for a split hand when play reaches it
        h.cards.push(draw());
        if (total(h.cards).total === 21) { h.done = true; continue; }
      }
      r.active = [bi, hi]; return r;
    }
  }
  r.active = null;
  dealerPlay(r, draw);
  settle(r);
  return r;
}

function dealerPlay(r: BJRound, draw: () => Card) {
  const rules = BJ_VARIANTS[r.variant];
  r.dealerHoleHidden = false;
  if (r.dealer.length < 2) r.dealer.push(draw());          // European: second card after all player actions
  const live = r.boxes.some(bx => bx.hands.some(h => !h.surrendered && total(h.cards).total <= 21 && !isNatural(h)));
  if (!live || dealerBJ(r.dealer)) return;
  for (;;) {
    const t = total(r.dealer);
    if (t.total > 17 || (t.total === 17 && !(t.soft && rules.h17))) break;
    if (t.total >= 17 && !rules.h17) break;
    r.dealer.push(draw());
  }
}

function settle(r: BJRound) {
  r.dealerHoleHidden = false;
  const d = total(r.dealer), dBJ = dealerBJ(r.dealer);
  r.dealerResult = dBJ ? 'Blackjack' : d.total > 21 ? `Bust (${d.total})` : String(d.total);
  let ret = 0;
  for (const bx of r.boxes) {
    bx.insRet = bx.insurance && dBJ ? bx.insurance * 3 : 0;
    ret += bx.insRet + bx.ppRet + bx.t213Ret;
    for (const h of bx.hands) {
      const t = total(h.cards).total;
      let out: string, hr: number;
      if (h.surrendered) { out = 'Surrendered'; hr = Math.floor(h.bet / 2); }
      else if (isNatural(h)) { if (dBJ) { out = 'Push (both blackjack)'; hr = h.bet; } else { out = 'Blackjack 3:2'; hr = h.bet + Math.floor(h.bet * 3 / 2); } }
      else if (t > 21) { out = 'Bust'; hr = 0; }
      else if (dBJ) { out = 'Dealer blackjack'; hr = 0; }
      else if (d.total > 21 || t > d.total) { out = 'Win'; hr = h.bet * 2; }
      else if (t === d.total) { out = 'Push'; hr = h.bet; }
      else { out = 'Lose'; hr = 0; }
      h.outcome = out; h.ret = hr; h.done = true; ret += hr;
    }
  }
  r.returned = ret; r.phase = 'settled'; r.active = null;
}

/** What a client may see: the hole card is hidden until the dealer reveals it. */
export function publicRound(r: BJRound) {
  return { ...r, dealer: r.dealerHoleHidden ? [r.dealer[0], '??'] : r.dealer, legal: legalActions(r) };
}
