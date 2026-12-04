// gen-vectors.ts — reference TypeScript generator for vectors.json (Tomás's freeze procedure §4/§5).
// Run: node --experimental-strip-types scripts/gen-vectors.ts > vectors.json
import { FairStream, commitment, hex } from '../src/shared/fair.ts';
import { drawRouletteICs, simulateRoulette, PHYSICS_VERSION, PHYSICS_CONSTANTS_HASH } from '../src/shared/roulette-physics.ts';
import { botCursor, BOT_BASE, BOT_BLOCKS_PER_DECISION, BOT_MAX_DECISIONS, BOT_MAX_SEATS } from '../src/shared/fair.config.ts';

const enc = new TextEncoder();
const TRIPLES: [string, Uint8Array, string, number][] = [
  ['T1', Uint8Array.from({ length: 32 }, (_, i) => i), 'gold-sun', 0],
  ['T2', new Uint8Array(32).fill(0xff), 'a:b:c', 1],
  ['T3', enc.encode('GoldSunCasino-vector-seed-3!!!!!'), 'Zoë:€-seed', 4294967296],
];
const NS = [2, 13, 37, 52, 312];
const RA = [1048576, 1048577, 1050879];

function canon(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon((v as any)[k])).join(',') + '}';
  return JSON.stringify(v);
}

const triples = TRIPLES.map(([id, sd, cs, nonce]) => {
  if (sd.length !== 32) throw new Error('seed length');
  const s0 = new FairStream(sd, cs, nonce);
  const ints: Record<string, unknown> = {};
  for (const n of NS) {
    const s = new FairStream(sd, cs, nonce);
    const values = Array.from({ length: 20 }, () => s.int(n));
    ints[String(n)] = { values, cursor: s.cursor, word: s.word };
  }
  const sh = new FairStream(sd, cs, nonce);
  const shuffle312 = sh.shuffle(Array.from({ length: 312 }, (_, i) => i));
  const u32At: Record<string, number[]> = {}, blockAt: Record<string, string> = {};
  for (const c of RA) { u32At[String(c)] = Array.from({ length: 8 }, (_, w) => s0.u32At(c, w)); blockAt[String(c)] = hex(s0.blockAt(c)); }
  const rs = new FairStream(sd, cs, nonce); const ics = drawRouletteICs(rs); const sim = simulateRoulette(ics);
  const roulette = { ics, cursor: rs.cursor, word: rs.word, pocket_index: sim.pocketIndex, pocket: sim.pocket, settle_step: sim.settleStep, final_hash: sim.finalHash };
  return {
    id, roulette, server_seed: hex(sd), client_seed: cs, nonce, commitment: commitment(sd),
    blocks: Array.from({ length: 8 }, (_, c) => hex(s0.blockAt(c))),
    ints, shuffle312, shuffle312_cursor: sh.cursor, shuffle312_word: sh.word, u32At, blockAt,
  };
});

const k0_table = Array.from({ length: BOT_MAX_SEATS }, (_, seat) => Array.from({ length: 4 }, (_, d) => botCursor(seat, d, 0)));
const out = {
  schema: 'fair-vectors/1', api: 'fair/1.1', roulette_physics: { version: PHYSICS_VERSION, constants_hash: PHYSICS_CONSTANTS_HASH },
  bot_cursors: { base: BOT_BASE, blocks_per_decision: BOT_BLOCKS_PER_DECISION, max_decisions: BOT_MAX_DECISIONS, max_seats: BOT_MAX_SEATS,
    count: BOT_MAX_SEATS * BOT_MAX_DECISIONS * BOT_BLOCKS_PER_DECISION, max: botCursor(8, 63, 3), k0_table },
  triples,
};
process.stdout.write(canon(out) + '\n');
