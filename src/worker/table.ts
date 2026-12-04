// TableDO — one Durable Object per (table kind, player). Authoritative game state, the provably-fair seed pair,
// bot decisions and timing. Money only moves through LedgerDO.transfer (idempotent, double-entry).
import { DurableObject } from 'cloudflare:workers';
import { Env, json, err } from './env.ts';
import { FairStream, commitment, hex, unhex, randomSeed } from '../shared/fair.ts';
import { assertMcSeedSource, TRANSCRIPT_SCHEMA, AGG_CAP, ROTATE_HOLDEM_HANDS, ROTATE_ROULETTE_SPINS, BOT_MAX_DECISIONS, FAIR_API_VERSION } from '../shared/fair.config.ts';
import { type Card, canonicalDeck } from '../shared/cards.ts';
import { tableInfo, HOLDEM_FORMATS, TableInfo } from '../shared/tables.ts';
import * as BJ from '../shared/blackjack.ts';
import * as RL from '../shared/roulette.ts';
import * as HE from '../shared/holdem.ts';
import { decide, botDelayMs, sampleQ16, PROFILES, BOT_ENGINE_VERSION, ActionProb } from '../shared/bots/engine.ts';
import { buildBotCtx } from './botCtx.ts';
import type { Entry } from './ledger-core.ts';

interface Seed { server_seed: string; commitment: string; client_seed: string; next_nonce: number; uses: number; created_at: string; test?: boolean }
interface Revealed { commitment: string; server_seed: string; client_seed: string; nonces: [number, number]; revealed_at: string }
interface BotDraw { seat: number; decisionIdx: number; cursor0: number; cursor1: number; delayU32: number; actionU32: number; mcSeed: number[];
  dist: ActionProb[]; sampledIndex: number; sampled: { kind: string; amount: number }; applied: { kind: string; amount: number }; fallback: boolean;
  delayMs: number; profile: string; reason: string; chartId: string }
interface Pending { seat: number; due: number; kind: HE.HAct; amount: number; draw: BotDraw }
interface HoldemHand { s: HE.HState; nonce: number; idx: number[]; pending: Pending | null; lastEventAt: number; draws: BotDraw[]; settled: boolean; legalFilterRemoved: number; deckCursorEnd: number; commitment: string; client_seed: string }
interface State {
  kind: string; uid: string; seq: number;
  seed: Seed | null; revealed: Revealed[]; transcripts: any[];
  // blackjack
  shoe?: { nonce: number; order: Card[]; pos: number; needsShuffle: boolean; commitment: string; client_seed: string } | null;
  round?: BJ.BJRound | null; roundId?: number; roundDealt?: { pos: number; card: Card; to: string }[];
  // roulette
  rule?: RL.EvenRule; prison?: RL.RBet[]; history?: number[]; lastSpin?: any;
  // holdem
  seated?: boolean; stack?: number; bots?: { seat: number; profile: string; stack: number }[]; button?: number; handNo?: number; hand?: HoldemHand | null;
}

class TableError extends Error { constructor(public status: number, public reason: string, public extra: Record<string, unknown> = {}) { super(reason); } }

export class TableDO extends DurableObject<Env> {
  st: State | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    assertMcSeedSource(env);                        // boot guard at TableDO construction
    ctx.blockConcurrencyWhile(async () => { this.st = (await ctx.storage.get<State>('s')) ?? null; });
  }
  private ledger() { return this.env.LEDGER.get(this.env.LEDGER.idFromName('main')); }
  private async save() { await this.ctx.storage.put('s', this.st); }
  private tableId() { return `${this.st!.kind}:${this.st!.uid}`; }

  async fetch(req: Request): Promise<Response> {
    // serialise every request on this table (ledger RPC awaits would otherwise interleave)
    const run = this.chain.then(() => this.handle(req));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const uid = req.headers.get('x-user') ?? '', kind = req.headers.get('x-kind') ?? '';
    const info = tableInfo(kind);
    if (!info || !uid) return err(400, 'bad table');
    if (!this.st) this.st = { kind, uid, seq: 0, seed: null, revealed: [], transcripts: [] };
    if (this.st.uid !== uid || this.st.kind !== kind) return err(403, 'not your table');
    const op = url.pathname.split('/').pop() ?? '';
    const body: any = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    try {
      let out: unknown;
      if (op === 'admin-rotate') { out = await this.rotate(true); }
      else if (op === 'rotate') out = await this.userRotate(info);
      else if (op === 'transcript') out = { transcript: TableDO.publicTranscript(this.st.transcripts[0]) };
      else if (op === 'seeds') out = { current: this.fairHeader(), revealed: this.st.revealed };
      else if (op === 'test-seed') out = await this.testSeed(body);
      else if (info.game === 'blackjack') out = await this.blackjack(info, op, body);
      else if (info.game === 'roulette') out = await this.roulette(info, op, body);
      else out = await this.holdem(info, op, body);
      await this.save();
      return json(out);
    } catch (e) {
      await this.save();
      if (e instanceof TableError) return err(e.status, e.reason, e.extra);
      if (e instanceof BJ.BJError || e instanceof HE.IllegalAction) return err(400, (e as Error).message, e instanceof HE.IllegalAction ? { legal: e.legal } : {});
      if (e instanceof Error && /bet|numbers|amount|liability|must be|place at least/i.test(e.message)) return err(400, e.message);
      console.error('table error', e);
      return err(500, 'table error: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  // ---------------- fairness ----------------
  private ensureSeed(clientSeed: string) {
    if (!this.st!.seed) {
      const sd = randomSeed();
      this.st!.seed = { server_seed: hex(sd), commitment: commitment(sd), client_seed: clientSeed, next_nonce: 0, uses: 0, created_at: new Date().toISOString() };
    }
    return this.st!.seed;
  }
  private fairHeader() {
    const s = this.st!.seed;
    return s ? { commitment: s.commitment, client_seed: s.client_seed, next_nonce: s.next_nonce, uses: s.uses, api: FAIR_API_VERSION } : null;
  }
  /** Reveal the current server seed (filling it into stored transcripts) and start a fresh committed seed. */
  private async rotate(admin = false) {
    const st = this.st!; const s = st.seed;
    if (!s) return { ok: true, revealed: null };
    if (st.round && st.round.phase !== 'settled') throw new TableError(409, 'finish the blackjack round first');
    if (st.hand && !st.hand.s.over) throw new TableError(409, 'finish the hand first');
    st.revealed.unshift({ commitment: s.commitment, server_seed: s.server_seed, client_seed: s.client_seed, nonces: [0, Math.max(0, s.next_nonce - 1)], revealed_at: new Date().toISOString() });
    st.revealed = st.revealed.slice(0, 20);
    for (const t of st.transcripts) if (t.commitment === s.commitment) {
      t.server_seed = s.server_seed;
      for (const k of Object.keys(t)) if (k.startsWith('_')) { t[k.slice(1)] = t[k]; delete t[k]; }
    }
    st.seed = null;
    if (st.shoe) st.shoe = null;                    // a blackjack shoe ends with its seed
    this.ensureSeed(s.client_seed);
    return { ok: true, revealed: st.revealed[0], admin, next: this.fairHeader() };
  }
  private async userRotate(info: TableInfo) {
    void info;
    const r = await this.rotate();
    return { ...r, transcript: TableDO.publicTranscript(this.st!.transcripts[0]) };
  }
  /** New round boundary: rotate if forced or the player changed client seed; never reuse a seed across client seeds. */
  private async boundarySeed(clientSeed: string, force: boolean) {
    const st = this.st!;
    if (st.seed && (force || st.seed.client_seed !== clientSeed)) {
      if (st.seed.uses > 0) await this.rotate();
      if (st.seed && st.seed.client_seed !== clientSeed && st.seed.uses === 0) st.seed = null;   // fresh, never used: nothing to reveal
    }
    return this.ensureSeed(clientSeed);
  }
  /** Transcripts as served to the player: private fields (bot draws, mucked cards) stay hidden until the seed is revealed. */
  static publicTranscript(t: any) { if (!t) return null; const o: any = {}; for (const k of Object.keys(t)) if (!k.startsWith('_')) o[k] = t[k]; return o; }
  private pushTranscript(t: any) { this.st!.transcripts.unshift(t); this.st!.transcripts = this.st!.transcripts.slice(0, 10); }

  /** Ledger context before any new round: table on, no reality check pending, client seed change honoured. */
  private async preRound() {
    const c = await this.ledger().tableCtx(this.st!.uid, this.st!.kind, this.tableId());
    if (!c) throw new TableError(401, 'unknown user');
    if (!c.enabled) throw new TableError(423, 'This table is closed by the operator right now.');
    if (c.reality.due) throw new TableError(409, 'reality_check', { reality: c.reality });
    return c;
  }
  private async money(entries: Entry[], tag: string) {
    const st = this.st!; st.seq++;
    const r = await this.ledger().transfer(`${this.tableId()}:${tag}:${st.seq}`, entries.filter(e => e.amount > 0));
    if (!r.ok) throw new TableError(402, r.reason === 'insufficient_funds' ? 'Not enough play chips for that.' : r.reason ?? 'ledger refused');
    return r;
  }
  private wager(amount: number, hand: string, meta?: unknown): Entry { return { from: 'wallet:' + this.st!.uid, to: 'house', amount, type: 'wager', user: this.st!.uid, table: this.st!.kind, hand, meta }; }
  private payout(amount: number, hand: string, type = 'payout'): Entry { return { from: 'house', to: 'wallet:' + this.st!.uid, amount, type, user: this.st!.uid, table: this.st!.kind, hand }; }

  // ---------------- blackjack ----------------
  private async blackjack(info: Extract<TableInfo, { game: 'blackjack' }>, op: string, body: any) {
    const st = this.st!; const rules = BJ.BJ_VARIANTS[info.variant];
    const draw = () => {
      const sh = st.shoe!;
      if (sh.pos >= sh.order.length) throw new TableError(500, 'shoe exhausted');
      const c = sh.order[sh.pos]; st.roundDealt!.push({ pos: sh.pos, card: c, to: '' }); sh.pos++;
      if (sh.pos >= rules.cut) sh.needsShuffle = true;           // shuffle after the hand in which the cut card appears
      return c;
    };
    const finish = async () => {
      const r = st.round!;
      if (r.phase !== 'settled') return;
      const handId = `bj${st.roundId}`;
      if (r.returned > 0) await this.money([this.payout(r.returned, handId)], `bj${st.roundId}-pay`);
      const sh = st.shoe!;
      this.pushTranscript({ schema: TRANSCRIPT_SCHEMA, game: 'blackjack', table: st.kind, hand_id: handId, variant: info.variant, decks: rules.decks,
        commitment: sh.commitment, server_seed: null, client_seed: sh.client_seed, nonce: sh.nonce, test_seed: st.seed?.commitment === sh.commitment && !!st.seed?.test,
        burn: { pos: 0, card: sh.order[0] }, cut: rules.cut, dealt: st.roundDealt, dealer: r.dealer,
        boxes: r.boxes.map(b => ({ seat: b.seat, hands: b.hands.map(h => ({ cards: h.cards, bet: h.bet, outcome: h.outcome, ret: h.ret })), insurance: b.insurance, pp: b.pp, ppResult: b.ppResult, t213: b.t213, t213Result: b.t213Result })),
        staked: r.staked, returned: r.returned, settled_at: new Date().toISOString() });
    };
    const view = () => ({
      table: info, round: st.round ? BJ.publicRound(st.round) : null, fair: this.fairHeader(),
      shoe: st.shoe ? { pos: st.shoe.pos, cards: st.shoe.order.length, cut: rules.cut, needsShuffle: st.shoe.needsShuffle } : null,
      insuranceStake: st.round?.phase === 'insurance' ? st.round.boxes.map((b, i) => BJ.insuranceStake(st.round!, i)) : null,
      lastTranscript: TableDO.publicTranscript(st.transcripts[0]),
    });
    if (op === 'state') return view();
    if (op === 'deal') {
      if (st.round && st.round.phase !== 'settled') throw new TableError(409, 'round in progress');
      const bets: BJ.BetSpec[] = (Array.isArray(body.bets) ? body.bets : []).map((b: any) => ({ seat: Number(b.seat), main: Number(b.main), pp: Number(b.pp ?? 0), t213: Number(b.t213 ?? 0) }));
      BJ.validateBets(bets, info.band);
      const c = await this.preRound();
      if (!st.shoe || st.shoe.needsShuffle || (st.seed && st.seed.client_seed !== c.clientSeed)) {
        await this.boundarySeed(c.clientSeed, !!st.shoe);   // end of shoe: reveal and rotate (also honours a client-seed change)
        const s2 = st.seed!; const nonce = s2.next_nonce++; s2.uses++;
        const fs = new FairStream(unhex(s2.server_seed), s2.client_seed, nonce);
        st.shoe = { nonce, order: fs.shuffle(canonicalDeck(rules.decks)), pos: 1, needsShuffle: false, commitment: s2.commitment, client_seed: s2.client_seed };   // pos 0 is burned
      }
      st.roundId = (st.roundId ?? 0) + 1; st.roundDealt = [];
      await this.money([this.wager(BJ.betsStake(bets), `bj${st.roundId}`)], `bj${st.roundId}-bet`);
      try { st.round = BJ.startRound(info.variant, info.band, bets, draw); }
      catch (e) { await this.voidRound(BJ.betsStake(bets)); throw e; }
      for (const d of st.roundDealt!) d.to = 'deal';
      await finish();
      return view();
    }
    if (op === 'insurance' || op === 'act') {
      const r = st.round; if (!r || r.phase === 'settled') throw new TableError(409, 'no round in progress');
      const before = st.roundDealt!.length;
      try {
        if (op === 'insurance') {
          const bi = Number(body.box), take = !!body.take;
          if (r.phase !== 'insurance' || !r.boxes[bi] || r.boxes[bi].insuranceDecided) throw new TableError(400, 'insurance not offered for that box');
          if (take) await this.money([this.wager(BJ.insuranceStake(r, bi), `bj${st.roundId}`, { insurance: bi })], `bj${st.roundId}-ins`);
          BJ.insurance(r, bi, take, draw);
        } else {
          const a = String(body.action) as BJ.BJAction;
          if (!BJ.legalActions(r).includes(a)) throw new TableError(400, `illegal action: ${a}`, { legal: BJ.legalActions(r) });
          const extra = BJ.actionStake(r, a);
          if (extra > 0) await this.money([this.wager(extra, `bj${st.roundId}`, { action: a })], `bj${st.roundId}-${a}`);
          BJ.act(r, a, draw);
        }
      } catch (e) {
        if (e instanceof TableError && e.reason === 'shoe exhausted') { await this.voidRound(r.staked); throw new TableError(409, 'Shoe ran out mid-round: the round is void and every stake was returned.'); }
        throw e;
      }
      for (let i = before; i < st.roundDealt!.length; i++) st.roundDealt![i].to = op;
      await finish();
      return view();
    }
    throw new TableError(404, 'unknown blackjack op');
  }
  private async voidRound(staked: number) {
    const st = this.st!;
    if (staked > 0) await this.money([this.payout(staked, `bj${st.roundId}`, 'void')], `bj${st.roundId}-void`);
    st.round = null; st.shoe = null; await this.rotate().catch(() => undefined);
  }

  /**
   * PREVIEW-ONLY test hook (TEST_HOOKS=1 and the admin key, both checked by the Worker and again here).
   * Installs a chosen server seed as the next committed seed so the UI tests can reach split / insurance / zero spots.
   * The seed is still committed (SHA-256) and revealed like any other, and transcripts carry test_seed: true,
   * so the verifier checks these rounds exactly as normal ones. Production never sets TEST_HOOKS.
   */
  private async testSeed(body: any) {
    if (this.env.TEST_HOOKS !== '1') throw new TableError(403, 'test hooks are disabled on this deployment');
    const st = this.st!; const sd = String(body.server_seed ?? '');
    if (!/^[0-9a-f]{64}$/.test(sd)) throw new TableError(400, 'server_seed must be 64 hex chars');
    if (st.round && st.round.phase !== 'settled') throw new TableError(409, 'finish the blackjack round first');
    if (st.hand && !st.hand.s.over) throw new TableError(409, 'finish the hand first');
    const c = await this.preRound();
    if (st.seed && st.seed.uses > 0) await this.rotate();
    st.seed = { server_seed: sd, commitment: commitment(unhex(sd)), client_seed: c.clientSeed, next_nonce: 0, uses: 0, created_at: new Date().toISOString(), test: true };
    if (st.shoe) st.shoe = null;
    return { ok: true, fair: this.fairHeader() };
  }

  // ---------------- roulette ----------------
  private async roulette(info: Extract<TableInfo, { game: 'roulette' }>, op: string, body: any) {
    const st = this.st!;
    st.rule ??= info.wheel === 'french' ? 'en_prison' : 'none';
    st.prison ??= []; st.history ??= [];
    const view = () => ({ table: info, rule: st.rule, prison: st.prison, history: st.history!.slice(0, 100), last: st.lastSpin ?? null, fair: this.fairHeader(), limits: RL.R_BANDS[info.band] });
    if (op === 'state') return view();
    if (op === 'rule') {
      if (info.wheel !== 'french') throw new TableError(400, 'La Partage / En Prison are French-table rules');
      const r = String(body.rule) as RL.EvenRule;
      if (r !== 'en_prison' && r !== 'la_partage') throw new TableError(400, 'bad rule');
      if (st.prison!.length) throw new TableError(409, 'Bets are en prison: the rule can change after they resolve.');
      st.rule = r; return view();
    }
    if (op === 'spin') {
      const raw: RL.RBet[] = Array.isArray(body.bets) ? body.bets : [];
      const bets = raw.length ? RL.validateBets(raw, info.band) : [];
      if (!bets.length && !st.prison!.length) throw new TableError(400, 'place at least one bet');
      const c = await this.preRound();
      const seed = await this.boundarySeed(c.clientSeed, !!st.seed && st.seed.uses >= ROTATE_ROULETTE_SPINS);
      const stake = bets.reduce((a, b) => a + b.amount, 0);
      const spinNo = (st.history!.length ? st.seq + 1 : st.seq + 1);
      const handId = `rl${seed.commitment.slice(0, 8)}-${seed.next_nonce}`;
      if (stake > 0) await this.money([this.wager(stake, handId)], 'spin');
      const nonce = seed.next_nonce++; seed.uses++;
      const r = RL.drawSpin(new FairStream(unhex(seed.server_seed), seed.client_seed, nonce));
      const all = [...st.prison!, ...bets];
      const res = RL.settle(all, r.pocket, st.rule!);
      if (res.returned > 0) await this.money([this.payout(res.returned, handId)], 'spin-pay');
      st.prison = res.prison;
      st.history!.unshift(r.pocket); st.history = st.history!.slice(0, 100);
      const t = { schema: TRANSCRIPT_SCHEMA, game: 'roulette', table: st.kind, hand_id: handId, wheel: info.wheel, rule: st.rule,
        commitment: seed.commitment, server_seed: null, client_seed: seed.client_seed, nonce, ics: r.ics, pocket_index: r.pocketIndex, pocket: r.pocket,
        physics: RL.PHYSICS_VERSION, physics_constants_hash: RL.PHYSICS_CONSTANTS_HASH, settle_step: r.settleStep, final_state_hash: r.finalHash,
        test_seed: seed.test ?? false, bets: all, staked: stake, returned: res.returned, at: new Date().toISOString() };
      this.pushTranscript(t);
      st.lastSpin = { pocket: r.pocket, colour: RL.colourOf(r.pocket), ics: r.ics, settleStep: r.settleStep, durationMs: RL.spinDurationMs(r.settleStep), anim: RL.animFrames(r.sim), lines: res.lines, staked: stake, returned: res.returned, spinNo, hand_id: handId };
      return view();
    }
    throw new TableError(404, 'unknown roulette op');
  }

  // ---------------- hold'em ----------------
  private async holdem(info: Extract<TableInfo, { game: 'holdem' }>, op: string, body: any) {
    const st = this.st!; const f = HOLDEM_FORMATS[info.format];
    if (!st.bots) {
      st.bots = f.personas.map((p, i) => ({ seat: i + 1, profile: p, stack: 100 * f.bb }));
      st.button = 0; st.handNo = 0; st.seated = false; st.stack = 0; st.hand = null;
    }
    await this.advance();
    if (op === 'state') return this.heView(info);
    if (op === 'sit' || op === 'rebuy') {
      if (st.hand && !st.hand.s.over) throw new TableError(409, 'wait for the hand to finish');
      const amt = Number(body.amount);
      const max = f.maxBuyBB * f.bb - (st.seated ? st.stack! : 0), min = st.seated ? 1 : f.minBuyBB * f.bb;
      if (!Number.isInteger(amt) || amt < min || amt > max) throw new TableError(400, `buy-in must be ${min.toLocaleString('en-GB')}–${max.toLocaleString('en-GB')} GC (${f.minBuyBB}–${f.maxBuyBB} bb)`);
      await this.money([{ from: 'wallet:' + st.uid, to: `escrow:${st.uid}:${st.kind}`, amount: amt, type: 'escrow_in', user: st.uid, table: st.kind }], 'sit');
      st.seated = true; st.stack = (st.stack ?? 0) + amt;
      return this.heView(info);
    }
    if (op === 'leave') {
      if (st.hand && !st.hand.s.over) throw new TableError(409, 'You can leave when this hand is finished.');
      if (st.seated && st.stack! > 0) await this.money([{ from: `escrow:${st.uid}:${st.kind}`, to: 'wallet:' + st.uid, amount: st.stack!, type: 'escrow_out', user: st.uid, table: st.kind }], 'leave');
      st.seated = false; st.stack = 0;
      return this.heView(info);
    }
    if (op === 'next') {
      if (!st.seated) throw new TableError(409, 'take a seat first');
      if (st.hand && !st.hand.s.over) throw new TableError(409, 'hand in progress');
      if (st.stack! <= 0) throw new TableError(409, 'Your stack is empty: rebuy or leave.');
      const c = await this.preRound();
      const seed = await this.boundarySeed(c.clientSeed, !!st.seed && st.seed.uses >= ROTATE_HOLDEM_HANDS);
      for (const b of st.bots!) if (b.stack < f.minBuyBB * f.bb) b.stack = 100 * f.bb;   // house-funded bot rebuy (virtual)
      const nonce = seed.next_nonce++; seed.uses++;
      const fs = new FairStream(unhex(seed.server_seed), seed.client_seed, nonce);
      const deck = fs.shuffle(canonicalDeck(1));
      st.handNo! += 1;
      st.button = st.handNo === 1 ? 0 : (st.button! + 1) % f.seats;
      const stacks = [st.stack!, ...st.bots!.map(b => b.stack)];
      const s = HE.newHand({ stacks, button: st.button!, sb: f.sb, bb: f.bb, aggCap: AGG_CAP, deck, handNo: st.handNo! });
      st.hand = { s, nonce, idx: new Array(f.seats).fill(0), pending: null, lastEventAt: Date.now(), draws: [], settled: false, legalFilterRemoved: 0, deckCursorEnd: fs.cursor, commitment: seed.commitment, client_seed: seed.client_seed };
      await this.advance();
      return this.heView(info);
    }
    if (op === 'act') {
      const h = st.hand; if (!h || h.s.over) throw new TableError(409, 'no hand in progress');
      if (h.s.toAct !== 0) throw new TableError(409, 'not your turn', { toAct: h.s.toAct });
      HE.applyAction(h.s, 0, String(body.action) as HE.HAct, Number(body.amount ?? 0));
      h.lastEventAt = Date.now();
      await this.advance();
      return this.heView(info);
    }
    if (op === 'show') {
      const h = st.hand; if (!h || !h.s.over) throw new TableError(409, 'you can show after the hand');
      if (h.s.seats[0].status === 'folded') throw new TableError(409, 'folded hands are mucked');
      h.s.seats[0].shown = true;
      return this.heView(info);
    }
    throw new TableError(404, 'unknown holdem op');
  }

  /** Lazily runs due bot turns. The delay is fixed (from public data + delayU32) BEFORE decide() runs; apply at `due` in all paths. */
  private async advance() {
    const st = this.st!; const h = st.hand; if (!h) return;
    const now = Date.now();
    for (let guard = 0; guard < 200 && !h.s.over; guard++) {
      const seat = h.s.toAct;
      if (seat <= 0) break;                           // human to act (seat 0) or round closed
      if (!h.pending) h.pending = this.scheduleBot(h, seat);
      if (h.pending.due > now) break;
      const p = h.pending; h.pending = null;
      try { HE.applyAction(h.s, p.seat, p.kind, p.amount); }
      catch { const L = HE.legalSet(h.s, p.seat); const fb: HE.HAct = L.has('check') ? 'check' : 'fold'; p.draw.fallback = true; p.draw.applied = { kind: fb, amount: 0 }; h.legalFilterRemoved++; HE.applyAction(h.s, p.seat, fb, 0); }
      h.draws.push(p.draw);
      h.lastEventAt = p.due;
    }
    if (h.s.over && !h.settled) await this.settleHand();
  }
  private scheduleBot(h: HoldemHand, seat: number): Pending {
    const st = this.st!;
    const idx = h.idx[seat]++;
    if (idx >= BOT_MAX_DECISIONS) throw new Error('FAIR_NAMESPACE_BREACH: decisionIdx');
    const fs = new FairStream(unhex(st.seed!.commitment === h.commitment ? st.seed!.server_seed : this.seedFor(h.commitment)), h.client_seed, h.nonce);
    const ctx = buildBotCtx(fs, seat, idx);
    const view = HE.toPublicView(h.s);
    const delayMs = botDelayMs(view, seat, ctx.delayU32);
    const due = h.lastEventAt + delayMs;            // fixed before decide()
    const bot = st.bots!.find(b => b.seat === seat)!; const prof = PROFILES[bot.profile];
    const L = HE.legalSet(h.s, seat);
    let dist: ActionProb[] = [], reason = '', chartId = '', fallback = false, idxS = 0;
    let kind: HE.HAct = L.has('check') ? 'check' : 'fold', amount = 0;
    try {
      const d = decide(view, { seat, cards: h.s.seats[seat].hole! }, { list: L.list, toCall: L.toCall, minRaiseTo: L.minRaiseTo, maxTo: L.maxTo }, prof, ctx);
      dist = d.dist; reason = d.reason; chartId = d.chartId;
      idxS = sampleQ16(dist, ctx.actionU32 >>> 16);
      const a = dist[idxS];
      if (L.has(a.kind)) { kind = a.kind; amount = a.amount; } else { fallback = true; h.legalFilterRemoved++; }
    } catch (e) { fallback = true; reason = 'engine error: fallback'; console.error(e); }
    const draw: BotDraw = { seat, decisionIdx: idx, cursor0: ctx.cursor0, cursor1: ctx.cursor1, delayU32: ctx.delayU32, actionU32: ctx.actionU32,
      mcSeed: [...ctx.mcSeed], dist, sampledIndex: idxS, sampled: dist[idxS] ? { kind: dist[idxS].kind, amount: dist[idxS].amount } : { kind, amount },
      applied: { kind, amount }, fallback, delayMs, profile: prof.version, reason, chartId };
    return { seat, due, kind, amount, draw };
  }
  private seedFor(c: string): string { const r = this.st!.revealed.find(x => x.commitment === c); if (!r) throw new Error('seed missing'); return r.server_seed; }

  private async settleHand() {
    const st = this.st!; const h = st.hand!; const s = h.s; const res = s.result!;
    if (!HE.conserved(s)) throw new Error('hand chip conservation failed');
    const handId = `he${st.handNo}-${h.commitment.slice(0, 8)}-${h.nonce}`;
    const delta = res.delta[0];
    const entries: Entry[] = [];
    if (delta > 0) entries.push({ from: 'house', to: `escrow:${st.uid}:${st.kind}`, amount: delta, type: 'payout', user: st.uid, table: st.kind, hand: handId });
    if (delta < 0) entries.push({ from: `escrow:${st.uid}:${st.kind}`, to: 'house', amount: -delta, type: 'wager', user: st.uid, table: st.kind, hand: handId });
    if (res.rake > 0) entries.push({ from: 'house', to: 'sink:rake', amount: res.rake, type: 'rake', user: st.uid, table: st.kind, hand: handId });
    if (entries.length) await this.money(entries, `he${st.handNo}`);
    h.settled = true;
    st.stack = s.seats[0].stack;
    st.bots!.forEach(b => { b.stack = s.seats[b.seat].stack; });
    this.pushTranscript({ schema: TRANSCRIPT_SCHEMA, game: 'holdem', table: st.kind, hand_id: handId, commitment: h.commitment, server_seed: null,
      client_seed: h.client_seed, nonce: h.nonce, deck_cursor_end: h.deckCursorEnd,
      // before the reveal: only cards this player saw (own hole, board, shown hands). After the reveal: everything.
      dealt: s.dealt.filter(d => d.to === 'seat0' || ['flop', 'turn', 'river'].includes(d.to) || s.seats.some(q => q.shown && q.status !== 'folded' && d.to === `seat${q.id}`)),
      _dealt: s.dealt, board: s.board,
      holes: s.seats.filter(q => q.id === 0 || (q.shown && q.status !== 'folded')).map(q => ({ seat: q.id, hole: q.hole })),
      _holes: s.seats.map(q => ({ seat: q.id, hole: q.hole })), actions: s.actions, result: res, agg_cap: AGG_CAP,
      bot_engine_version: BOT_ENGINE_VERSION, bot_profiles: st.bots!.map(b => ({ seat: b.seat, version: PROFILES[b.profile].version })),
      bot_draws: [], _bot_draws: h.draws.map(d => ({ ...d, reason: undefined, chartId: undefined })), legalFilterRemoved: h.legalFilterRemoved,
      max_decision_idx: Math.max(...h.idx) - 1, at: new Date().toISOString() });
  }

  private heView(info: Extract<TableInfo, { game: 'holdem' }>) {
    const st = this.st!; const f = HOLDEM_FORMATS[info.format]; const h = st.hand;
    const s = h?.s;
    const view = s ? HE.toPublicView(s) : null;
    const legal = s && !s.over && s.toAct === 0 ? HE.legalSet(s, 0) : null;
    return {
      table: info, format: f, seated: st.seated, stack: st.stack, fair: this.fairHeader(), serverNow: Date.now(),
      bots: st.bots!.map(b => ({ seat: b.seat, ...PROFILES[b.profile], stack: b.stack })),
      view, myHole: s ? s.seats[0].hole : null,
      legal: legal ? { list: legal.list, toCall: legal.toCall, minRaiseTo: legal.minRaiseTo, maxTo: legal.maxTo } : null,
      pending: h?.pending ? { seat: h.pending.seat, due: h.pending.due } : null,   // never the decided action
      result: s?.over ? { ...s.result, shown: s.seats.filter(q => q.shown && q.status !== 'folded').map(q => ({ seat: q.id, hole: q.hole })) } : null,
      handNo: st.handNo,
    };
  }
}
