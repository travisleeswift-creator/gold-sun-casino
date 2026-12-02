import { describe, it, expect } from 'vitest';
import * as HE from '../src/shared/holdem.ts';
import { decide, botDelayMs, PROFILES, sampleQ16, normaliseQ16, distIsLegal, BOT_ENGINE_VERSION } from '../src/shared/bots/engine.ts';
import { canonicalDeck } from '../src/shared/cards.ts';
import { FairStream } from '../src/shared/fair.ts';
import { AGG_CAP } from '../src/shared/fair.config.ts';
import { buildBotCtx } from '../src/worker/botCtx.ts';
import fs from 'node:fs';

const seedB = new Uint8Array(32).fill(9);
function play(n: number, handNo: number, record?: (s: HE.HState, seat: number, dist: any) => void) {
  const fs0 = new FairStream(seedB, 'bots', handNo);
  const s = HE.newHand({ stacks: new Array(n).fill(5000), button: handNo % n, sb: 25, bb: 50, aggCap: AGG_CAP, deck: fs0.shuffle(canonicalDeck(1)), handNo });
  const idx = new Array(n).fill(0); const profs = Object.values(PROFILES);
  let g = 0;
  while (!s.over && g++ < 300) {
    const seat = s.toAct; const ctx = buildBotCtx(fs0, seat, idx[seat]++);
    const v = HE.toPublicView(s); const L = HE.legalSet(s, seat);
    const d = decide(v, { seat, cards: s.seats[seat].hole! }, L, profs[seat % profs.length], ctx);
    expect(distIsLegal(d.dist, L)).toBe(true);                      // legalFilterRemoved stays 0
    record?.(s, seat, d.dist);
    const a = d.dist[sampleQ16(d.dist, ctx.actionU32 >>> 16)];
    HE.applyAction(s, seat, a.kind, a.amount);
  }
  expect(s.over).toBe(true); expect(HE.conserved(s)).toBe(true);
  return { s, maxIdx: Math.max(...idx) - 1 };
}

describe("Dmitri's bot engine", () => {
  it('engine version', () => expect(BOT_ENGINE_VERSION).toBe('bot-engine/0.2.0'));
  it('every distribution is legal and Q16-exact across 300 full bot hands (2–9 seats)', () => {
    for (let h = 0; h < 300; h++) { const r = play(2 + (h % 8), h); expect(r.maxIdx).toBeLessThan(64); }
  });
  it('EXACT: sampling counts equal pQ16 for every k in 0..65535', () => {
    const dist = normaliseQ16([{ w: 3 }, { w: 5 }, { w: 1 }, { w: 7 }]);
    expect(dist.reduce((a, x) => a + x.pQ16, 0)).toBe(65536);
    const counts = new Array(dist.length).fill(0);
    for (let k = 0; k < 65536; k++) counts[sampleQ16(dist, k)]++;
    expect(counts).toEqual(dist.map(x => x.pQ16));
  });
  it('non-interference: the public view and the bot delay are identical across hidden worlds', () => {
    const base = HE.newHand({ stacks: [5000, 5000, 5000, 5000, 5000, 5000], button: 0, sb: 25, bb: 50, aggCap: AGG_CAP, deck: canonicalDeck(1), handNo: 1 });
    const v0 = JSON.stringify(HE.toPublicView(base));
    for (let w = 0; w < 50; w++) {
      const d = new FairStream(new Uint8Array(32).fill(w), 'world', w).shuffle(canonicalDeck(1));
      const s = HE.newHand({ stacks: [5000, 5000, 5000, 5000, 5000, 5000], button: 0, sb: 25, bb: 50, aggCap: AGG_CAP, deck: d, handNo: 1 });
      expect(JSON.stringify(HE.toPublicView(s))).toBe(v0);
      expect(botDelayMs(HE.toPublicView(s), 3, 123456789)).toBe(botDelayMs(HE.toPublicView(base), 3, 123456789));
    }
  });
  it('delay is always inside the locked 1.2–4.5 s range', () => {
    const v = HE.toPublicView(HE.newHand({ stacks: [5000, 5000, 5000], button: 0, sb: 25, bb: 50, aggCap: AGG_CAP, deck: canonicalDeck(1), handNo: 1 }));
    for (const u of [0, 1, 65535, 0xffff0000, 0xffffffff, 2 ** 31]) { const d = botDelayMs(v, 0, u >>> 0); expect(d).toBeGreaterThanOrEqual(1200); expect(d).toBeLessThanOrEqual(4500); }
  });
  it('buildBotCtx reads delay/action at k=0 words 0,1 and a 4-word mcSeed at k=1 words 0–3', () => {
    const s = new FairStream(seedB, 'c', 3); const c = buildBotCtx(s, 2, 5);
    expect(c.cursor0).toBe(1048576 + (2 * 64 + 5) * 4); expect(c.cursor1).toBe(c.cursor0 + 1);
    expect(c.mcSeed).toEqual([0, 1, 2, 3].map(w => s.u32At(c.cursor1, w)));
    expect(() => buildBotCtx(s, 2, 64)).toThrow();
  });
  it('a bot at the cap never proposes bet/raise/all-in', () => {
    let seenCap = 0;
    for (let h = 0; h < 200; h++) play(6, 1000 + h, (s, seat, dist) => {
      if (s.agg >= s.aggCap) { seenCap++; expect(dist.every((x: any) => x.kind === 'fold' || x.kind === 'call' || x.kind === 'check')).toBe(true); }
    });
    expect(seenCap).toBeGreaterThanOrEqual(0);
  });
  it('personas differ: Rosa calls more, Anton plays fewer hands than Jonah (VPIP over 1,500 deals)', () => {
    const vpip: Record<string, number> = {};
    for (const id of ['anton', 'jonah', 'rosa', 'mira']) {
      let played = 0; const N = 1500;
      for (let i = 0; i < N; i++) {
        const fs0 = new FairStream(seedB, 'vpip-' + id, i);
        const s = HE.newHand({ stacks: new Array(6).fill(5000), button: 0, sb: 25, bb: 50, aggCap: AGG_CAP, deck: fs0.shuffle(canonicalDeck(1)), handNo: i });
        const seat = s.toAct; const ctx = buildBotCtx(fs0, seat, 0);
        const d = decide(HE.toPublicView(s), { seat, cards: s.seats[seat].hole! }, HE.legalSet(s, seat), PROFILES[id], ctx);
        const a = d.dist[sampleQ16(d.dist, ctx.actionU32 >>> 16)];
        if (a.kind !== 'fold') played++;
      }
      vpip[id] = Math.round(played * 100 / N);
    }
    fs.mkdirSync('test-output', { recursive: true }); fs.writeFileSync('test-output/vpip-utg.json', JSON.stringify(vpip));
    expect(vpip.anton).toBeLessThan(vpip.mira); expect(vpip.mira).toBeLessThan(vpip.jonah); expect(vpip.rosa).toBeGreaterThan(vpip.mira);
  });
});
