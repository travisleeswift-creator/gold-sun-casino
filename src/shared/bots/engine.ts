// bots/engine.ts — Dmitri's bot engine, G2 depth. Bots see PublicView + their own two cards only.
// Imports: holdem types (PublicView, LegalSet shape), cards, eval7 and chart data. Never fair/ or the deck.
// Integer-first: distributions are Q16 (sum exactly 65536), equity is permille, sampling uses actionU32 >>> 16.
import type { PublicView, HAct } from '../holdem.ts';
import { type Card, rankOf, suitOf, RANKS } from '../cards.ts';
import { evalRS } from '../eval7.ts';
import charts from './charts.json' with { type: 'json' };

export const BOT_ENGINE_VERSION = 'bot-engine/0.2.0';

export interface OwnHole { seat: number; cards: readonly [Card, Card] }
export interface BotLegal { list: readonly HAct[]; toCall: number; minRaiseTo: number; maxTo: number }
export interface BotCtx { decisionIdx: number; delayU32: number; actionU32: number; mcSeed: readonly [number, number, number, number] }
export interface ActionProb { kind: HAct; amount: number; pQ16: number }
export interface BotDecision { dist: ActionProb[]; reason: string; chartId: string; equityPm: number | null }
export interface BotProfile {
  id: string; name: string; nick: string; style: string; version: string;
  vpip: number; pfr: number; threeBet: number;           // 6-max targets in %
  cbetDryPm: number; cbetWetPm: number; bluffPm: number; aggrPm: number; callDownPm: number; giveUpWetTurn: boolean;
}

export const PROFILES: Record<string, BotProfile> = {
  mira:   { id: 'mira',   name: 'Mira',   nick: 'The Clock', style: 'Tight-aggressive',       version: 'mira/0.1.0',   vpip: 18, pfr: 16, threeBet: 8,  cbetDryPm: 650, cbetWetPm: 420, bluffPm: 120, aggrPm: 600, callDownPm: 250, giveUpWetTurn: true },
  anton:  { id: 'anton',  name: 'Anton',  nick: 'Oak',       style: 'Rock',                   version: 'anton/0.1.0',  vpip: 12, pfr: 8,  threeBet: 4,  cbetDryPm: 550, cbetWetPm: 300, bluffPm: 30,  aggrPm: 380, callDownPm: 200, giveUpWetTurn: true },
  lila:   { id: 'lila',   name: 'Lila',   nick: 'Silk',      style: 'Loose-aggressive',       version: 'lila/0.1.0',   vpip: 32, pfr: 28, threeBet: 12, cbetDryPm: 820, cbetWetPm: 560, bluffPm: 300, aggrPm: 800, callDownPm: 350, giveUpWetTurn: false },
  jonah:  { id: 'jonah',  name: 'Jonah',  nick: 'Kite',      style: 'Maniac',                 version: 'jonah/0.1.0',  vpip: 48, pfr: 36, threeBet: 16, cbetDryPm: 880, cbetWetPm: 720, bluffPm: 420, aggrPm: 900, callDownPm: 450, giveUpWetTurn: false },
  rosa:   { id: 'rosa',   name: 'Rosa',   nick: 'Rain',      style: 'Calling station',        version: 'rosa/0.1.0',   vpip: 40, pfr: 8,  threeBet: 3,  cbetDryPm: 300, cbetWetPm: 200, bluffPm: 30,  aggrPm: 150, callDownPm: 850, giveUpWetTurn: true },
  chen:   { id: 'chen',   name: 'Chen',   nick: 'Ledger',    style: 'GTO-approximate',        version: 'chen/0.1.0',   vpip: 24, pfr: 20, threeBet: 9,  cbetDryPm: 650, cbetWetPm: 420, bluffPm: 180, aggrPm: 600, callDownPm: 400, giveUpWetTurn: false },
  idris:  { id: 'idris',  name: 'Idris',  nick: 'Mirror',    style: 'Exploitative adapter',   version: 'idris/0.1.0',  vpip: 24, pfr: 19, threeBet: 8,  cbetDryPm: 640, cbetWetPm: 430, bluffPm: 170, aggrPm: 580, callDownPm: 380, giveUpWetTurn: false },
  sabine: { id: 'sabine', name: 'Sabine', nick: 'Bubble',    style: 'ICM specialist',         version: 'sabine/0.1.0', vpip: 20, pfr: 17, threeBet: 7,  cbetDryPm: 620, cbetWetPm: 400, bluffPm: 130, aggrPm: 560, callDownPm: 300, giveUpWetTurn: true },
};

// ---------- deterministic helpers (allowlist Math only: floor|min|max|abs|imul|clz32|trunc|sign) ----------
export function sfc32(s: Uint32Array) {
  return () => {
    const t = (((s[0] + s[1]) >>> 0) + s[3]) >>> 0;
    s[3] = (s[3] + 1) >>> 0;
    s[0] = s[1] ^ (s[1] >>> 9);
    s[1] = (s[2] + (s[2] << 3)) >>> 0;
    s[2] = ((s[2] << 21) | (s[2] >>> 11)) >>> 0;
    s[2] = (s[2] + t) >>> 0;
    return t;
  };
}
/** Unbiased integer in [0,n) from a u32 source: % and >>> only. */
function bounded(next: () => number, n: number): number {
  const limit = 4294967296 - (4294967296 % n);
  for (;;) { const x = next(); if (x < limit) return x % n; }
}
const clampPm = (x: number) => Math.min(1000, Math.max(0, x));

/** Q16 normaliser: floor shares, residue to the largest entry, ties to the lowest index. Zero weights dropped. */
export function normaliseQ16<T extends { w: number }>(items: T[]): (T & { pQ16: number })[] {
  const kept = items.filter(x => x.w > 0);
  if (!kept.length) throw new Error('empty distribution');
  const W = kept.reduce((a, x) => a + x.w, 0);
  const out = kept.map(x => ({ ...x, pQ16: Math.floor(x.w * 65536 / W) }));
  let big = 0; for (let i = 1; i < out.length; i++) if (out[i].pQ16 > out[big].pQ16) big = i;
  out[big].pQ16 += 65536 - out.reduce((a, x) => a + x.pQ16, 0);
  return out.filter(x => x.pQ16 > 0);
}
/** Exact Q16 sampling: walk the cumulative pQ16 until cum > k, k in 0..65535. */
export function sampleQ16(dist: readonly { pQ16: number }[], k: number): number {
  let cum = 0;
  for (let i = 0; i < dist.length; i++) { cum += dist[i].pQ16; if (cum > k) return i; }
  return dist.length - 1;
}

// ---------- public-only timing (computed by the table before decide() runs) ----------
const STREET_BASE_PM = [150, 300, 400, 550];
export function botDelayMs(v: PublicView, seat: number, delayU32: number): number {
  const me = v.seats[seat];
  const toCall = Math.max(0, v.currentBet - me.street);
  const pressure = v.pot > 0 ? Math.min(1000, Math.floor(toCall * 1000 / v.pot)) : 0;
  const spr = v.pot > 0 ? Math.floor(me.stack * 10 / v.pot) : 100;            // tenths
  const sprComplexity = spr < 40 ? 600 : spr < 100 ? 300 : 100;
  const jitter = Math.floor((((delayU32 & 0xffff) + (delayU32 >>> 16)) - 65535) * 150 / 65535);  // triangular, ±150 permille
  const x = clampPm(STREET_BASE_PM[v.street] + Math.floor(350 * pressure / 1000) + Math.floor(250 * sprComplexity / 1000) + jitter);
  return 1200 + Math.floor(3300 * x / 1000);                                   // locked range 1.2–4.5 s
}

// ---------- positions and preflop reading ----------
export function positionOf(v: PublicView, seat: number): string {
  const live: number[] = [];
  for (let i = 1; i <= v.n; i++) { const id = (v.button + i) % v.n; if (v.seats[id].status !== 'out') live.push(id); }
  if (live.length === 2) return seat === v.button ? 'BTN' : 'BB';
  const idx = live.indexOf(seat), k = live.length;
  if (idx === 0) return 'SB'; if (idx === 1) return 'BB'; if (idx === k - 1) return 'BTN'; if (idx === k - 2) return 'CO'; if (idx === k - 3) return 'HJ';
  return 'UTG';
}
export function handKey(c: readonly [Card, Card]): string {
  const a = rankOf(c[0]), b = rankOf(c[1]);
  const hi = Math.max(a, b), lo = Math.min(a, b);
  if (a === b) return RANKS[hi] + RANKS[lo];
  return RANKS[hi] + RANKS[lo] + (suitOf(c[0]) === suitOf(c[1]) ? 's' : 'o');
}
const RANK_PM = charts.handRankPm as Record<string, number>;
type Pos = keyof typeof charts.openPm;

function preflopRaises(v: PublicView) { return v.actions.filter(a => a.street === 0 && (a.kind === 'raise' || a.kind === 'bet' || a.kind === 'allin')); }
function preflopAggressor(v: PublicView): number { const r = preflopRaises(v); return r.length ? r[r.length - 1].seat : -1; }

function texture(board: readonly Card[]): { wet: boolean; label: string } {
  if (board.length < 3) return { wet: false, label: 'none' };
  const suits = [0, 0, 0, 0]; for (const c of board) suits[suitOf(c)]++;
  const maxS = Math.max(...suits);
  const rs = [...new Set(board.map(rankOf))].sort((a, b) => a - b);
  let conn = 0; for (let i = 1; i < rs.length; i++) if (rs[i] - rs[i - 1] <= 2) conn++;
  const paired = rs.length < board.length;
  if (maxS >= 3) return { wet: true, label: 'monotone' };
  if (maxS === 2 && conn >= 1) return { wet: true, label: 'wet' };
  if (conn >= 2) return { wet: true, label: 'semi-wet' };
  if (paired) return { wet: false, label: 'paired' };
  return { wet: maxS === 2 && board.length === 3 ? false : false, label: maxS === 2 ? 'two-tone' : 'dry' };
}

/** Monte Carlo equity in permille vs a modelled range per live opponent. sfc32 seeded from mcSeed (k=1, words 0–3). */
function equityPm(v: PublicView, own: OwnHole, mcSeed: readonly number[], samples: number): number {
  const s = Uint32Array.from(mcSeed); const next = sfc32(s); for (let i = 0; i < 12; i++) next();
  const known = new Set<string>([...own.cards, ...v.board]);
  const deck: Card[] = []; for (const su of 'cdhs') for (const r of RANKS) { const c = r + su; if (!known.has(c)) deck.push(c); }
  const raisers = new Set(preflopRaises(v).map(a => a.seat));
  const callers = new Set(v.actions.filter(a => a.street === 0 && a.kind === 'call').map(a => a.seat));
  const opps = v.seats.filter(q => q.id !== own.seat && (q.status === 'active' || q.status === 'allin')).map(q => ({ id: q.id, range: raisers.has(q.id) ? 220 : callers.has(q.id) ? 380 : 650 }));
  if (!opps.length) return 1000;
  const myR = own.cards.map(rankOf), myS = own.cards.map(suitOf);
  let won = 0;   // in halves: win = 2, tie = 1
  const d = deck.slice();
  for (let it = 0; it < samples; it++) {
    let top = d.length;                                     // partial Fisher-Yates from the top
    const take = () => { const j = bounded(next, top); top--; const c = d[j]; d[j] = d[top]; d[top] = c; return c; };
    const oh: Card[][] = [];
    for (const o of opps) {
      let pair: Card[] = [];
      for (let tries = 0; tries < 6; tries++) {
        const a = take(), b = take(); pair = [a, b];
        if ((RANK_PM[handKey([a, b])] ?? 1000) <= o.range || tries === 5) break;
        top += 2;                                           // put back (they're at d[top], d[top+1]); still uniform enough
      }
      oh.push(pair);
    }
    const board = [...v.board]; while (board.length < 5) board.push(take());
    const bR = board.map(rankOf), bS = board.map(suitOf);
    const mine = evalRS([...myR, ...bR], [...myS, ...bS]);
    let best = -1, beat = false, tie = false;
    for (const h of oh) { const sc = evalRS([...h.map(rankOf), ...bR], [...h.map(suitOf), ...bS]); if (sc > best) best = sc; }
    if (mine > best) won += 2; else if (mine === best) won += 1;
    void beat; void tie;
  }
  return Math.floor(won * 1000 / (2 * samples));
}

// ---------- size menu (Dmitri §1: legal set is the only authority on the cap) ----------
const SIZE_PM = [500, 667, 1000];
function sizeMenu(v: PublicView, L: BotLegal): { kind: HAct; amount: number }[] {
  const out: { kind: HAct; amount: number }[] = [];
  if (L.list.includes('bet') || L.list.includes('raise')) {
    const kind: HAct = L.list.includes('bet') ? 'bet' : 'raise';
    const seen = new Set<number>();
    const cands = SIZE_PM.map(pm => v.currentBet + Math.floor((v.pot + L.toCall) * pm / 1000));
    if (v.currentBet > 0) cands.push(v.currentBet * 2, v.currentBet * 3);
    for (let to of cands.sort((a, b) => a - b)) {
      to = Math.max(L.minRaiseTo, to);
      if (to >= L.maxTo) continue;                          // shoves only via 'allin'
      if (!seen.has(to)) { seen.add(to); out.push({ kind, amount: to }); }
    }
  }
  return out;
}

interface Intent { fold: number; check: number; call: number; small: number; big: number; allin: number }

export function decide(v: PublicView, own: OwnHole, L: BotLegal, p: BotProfile, ctx: BotCtx): BotDecision {
  const me = v.seats[own.seat];
  const pos = positionOf(v, own.seat) as Pos;
  const potAfter = v.pot + L.toCall;
  const stackBB = Math.floor((me.stack + me.street) / v.bb);
  const capNote = v.agg >= v.aggCap ? ` Raise cap reached (${v.agg}/${v.aggCap}).` : '';
  const I: Intent = { fold: 0, check: 0, call: 0, small: 0, big: 0, allin: 0 };
  let reason = '', chartId = 'postflop', eq: number | null = null;

  if (v.street === 0) {
    const key = handKey(own.cards), pct = RANK_PM[key] ?? 1000;
    const raises = preflopRaises(v).length;
    const vS = p.vpip / 18, pS = p.pfr / 16, tS = p.threeBet / 8;
    chartId = `6max.${stackBB >= 40 ? 100 : 40}bb.${pos}.${raises === 0 ? 'open' : raises === 1 ? 'vsOpen' : 'vs3bet'}.${charts.version}`;
    if (stackBB <= 20) {
      const shove = Math.floor((stackBB <= 10 ? charts.shortShovePm['10bb'] : charts.shortShovePm['20bb']) * vS);
      if (pct < shove) { I.allin = 900; I.call = 100; } else if (L.toCall === 0) I.check = 1000; else I.fold = 1000;
      reason = `${key} short (${stackBB} bb): shove-or-fold, top ${Math.floor(shove / 10)}%.`;
    } else if (raises === 0) {
      if (L.toCall === 0) {                                   // limped to the big blind
        const rW = Math.floor(150 * pS);
        if (pct < rW) { I.small = 700; I.check = 300; } else I.check = 1000;
        reason = `${key} in the BB, limped pot: ${pct < rW ? 'raise for value' : 'check option'}.`;
      } else {
        const openW = Math.min(1000, Math.floor(charts.openPm[pos] * vS));
        const raiseW = Math.min(openW, Math.floor(charts.openPm[pos] * pS));
        if (pct < raiseW) { I.small = 850; I.big = 100; I.call = 50; }
        else if (pct < openW) { I.call = 750; I.fold = 250; }
        else { I.fold = 1000 - Math.floor(p.bluffPm / 6); I.small = Math.floor(p.bluffPm / 6); }
        reason = `${key} (${pos}, top ${Math.floor(pct / 10)}%): open range ${Math.floor(openW / 10)}%, raise range ${Math.floor(raiseW / 10)}%.`;
      }
    } else if (raises === 1) {
      const tbW = Math.floor(charts.threeBetPm[pos] * tS), flW = Math.floor(charts.flatPm[pos] * vS);
      if (pct < tbW) { I.big = 800; I.call = 200; }
      else if (pct < tbW + flW) { I.call = 850; I.fold = 150; }
      else if (L.toCall <= v.bb * 2 && pct < tbW + flW + p.callDownPm / 4) { I.call = 600; I.fold = 400; }
      else { I.fold = 1000 - Math.floor(p.bluffPm / 5); I.big = Math.floor(p.bluffPm / 5); }
      reason = `${key} vs one raise (${pos}): 3-bet top ${Math.floor(tbW / 10)}%, flat next ${Math.floor(flW / 10)}%.`;
    } else {
      const fbW = Math.floor(charts.fourBetPm * tS), c3W = Math.floor(charts.callThreeBetPm * vS);
      if (pct < fbW) { I.allin = 500; I.big = 400; I.call = 100; }
      else if (pct < fbW + c3W) { I.call = 800; I.fold = 200; }
      else I.fold = 1000;
      reason = `${key} facing ${raises} raises: 4-bet top ${Math.floor(fbW / 10)}%, call next ${Math.floor(c3W / 10)}%.`;
    }
  } else {
    const opps = v.seats.filter(q => q.id !== own.seat && (q.status === 'active' || q.status === 'allin')).length;
    eq = equityPm(v, own, ctx.mcSeed, opps >= 3 ? 90 : 140);
    const tex = texture(v.board);
    const aggressor = preflopAggressor(v) === own.seat;
    const strong = 640 + 50 * (opps - 1);
    const spr10 = potAfter > 0 ? Math.floor(me.stack * 10 / potAfter) : 100;
    const street = ['', 'Flop', 'Turn', 'River'][v.street];
    if (L.toCall === 0) {
      if (eq >= strong) { I.big = 500 + Math.floor(p.aggrPm / 3); I.small = 200; I.check = 250; if (spr10 < 15) I.allin = 300; reason = `${street} ${tex.label}, ${Math.floor(eq / 10)}% equity vs ${opps}: value bet.`; }
      else if (eq >= 430) {
        if (aggressor && v.street === 1) { const c = tex.wet ? p.cbetWetPm : p.cbetDryPm; I.small = c; I.check = 1000 - c; reason = `Flop ${tex.label}, I raised preflop, ${Math.floor(eq / 10)}% equity: c-bet at ${Math.floor(c / 10)}%.`; }
        else if (v.street === 2 && tex.wet && p.giveUpWetTurn) { I.small = 120; I.check = 880; reason = `Turn on a ${tex.label} board: mostly giving up, ${Math.floor(eq / 10)}% equity.`; }
        else { I.small = 250 + Math.floor(p.aggrPm / 5); I.check = 750 - Math.floor(p.aggrPm / 5); reason = `${street} ${tex.label}, medium strength (${Math.floor(eq / 10)}%): thin bet or check.`; }
      } else {
        const bluff = aggressor && v.street === 1 ? Math.floor((tex.wet ? p.cbetWetPm : p.cbetDryPm) * 7 / 10) : p.bluffPm;
        I.big = bluff; I.check = 1000 - bluff;
        reason = `${street} ${tex.label}, weak (${Math.floor(eq / 10)}%): bluff ${Math.floor(bluff / 10)}%, else check.`;
      }
    } else {
      const odds = Math.floor(L.toCall * 1000 / potAfter);
      if (eq >= 780) { I.big = 400 + Math.floor(p.aggrPm / 3); I.call = 500; if (spr10 < 15) I.allin = 400; reason = `${street}: ${Math.floor(eq / 10)}% equity vs pot odds ${Math.floor(odds / 10)}%: raise or call for value.`; }
      else if (eq >= odds + 40 - Math.floor(p.callDownPm / 10)) { I.call = 800; I.small = Math.floor(p.aggrPm / 8); I.fold = 120; reason = `${street}: ${Math.floor(eq / 10)}% equity beats pot odds ${Math.floor(odds / 10)}%: call.`; }
      else if (eq >= odds - 100 && p.callDownPm >= 600) { I.call = p.callDownPm; I.fold = 1000 - p.callDownPm; reason = `${street}: a little short of the price (${Math.floor(eq / 10)}% vs ${Math.floor(odds / 10)}%), but I like to see it through.`; }
      else { I.fold = 900; if (v.street < 3) I.big = Math.floor(p.bluffPm / 3); reason = `${street}: ${Math.floor(eq / 10)}% equity vs pot odds ${Math.floor(odds / 10)}%: fold.`; }
    }
  }

  // Map intents onto the legal menu. Anything the legal set doesn't offer folds into the nearest passive action.
  const menu = sizeMenu(v, L);
  const items: { kind: HAct; amount: number; w: number }[] = [];
  const passive = L.list.includes('check') ? 'check' : 'call';
  const add = (kind: HAct, amount: number, w: number) => { if (w > 0) { const e = items.find(x => x.kind === kind && x.amount === amount); if (e) e.w += w; else items.push({ kind, amount, w }); } };
  if (L.list.includes('fold')) add('fold', 0, I.fold); else add(passive, passive === 'call' ? L.toCall : 0, I.fold);
  if (L.list.includes('check')) add('check', 0, I.check + (L.list.includes('call') ? 0 : I.call)); else add('call', L.toCall, I.check);
  if (L.list.includes('call')) add('call', L.toCall, I.call);
  const raiseW = I.small + I.big;
  if (menu.length) {
    add(menu[0].kind, menu[0].amount, I.small);
    const bigEntry = menu[Math.min(menu.length - 1, v.street === 0 ? menu.length - 1 : 1)];
    add(bigEntry.kind, bigEntry.amount, I.big);
  } else if (raiseW > 0) {
    if (L.list.includes('allin') && (eq === null ? raiseW >= 700 : eq >= 650)) add('allin', L.maxTo, raiseW);
    else add(passive, passive === 'call' ? L.toCall : 0, raiseW);
  }
  if (I.allin) { if (L.list.includes('allin')) add('allin', L.maxTo, I.allin); else add(passive, passive === 'call' ? L.toCall : 0, I.allin); }
  const dist = normaliseQ16(items).map(x => ({ kind: x.kind, amount: x.amount, pQ16: x.pQ16 }));
  return { dist, reason: reason + capNote, chartId, equityPm: eq };
}

/** Engine guard used by tests: every entry must be in the legal list, amounts inside [minRaiseTo, maxTo). */
export function distIsLegal(dist: readonly ActionProb[], L: BotLegal): boolean {
  if (dist.reduce((a, x) => a + x.pQ16, 0) !== 65536) return false;
  return dist.every(x => L.list.includes(x.kind) && x.pQ16 > 0 &&
    ((x.kind !== 'bet' && x.kind !== 'raise') || (x.amount >= L.minRaiseTo && x.amount < L.maxTo)));
}
