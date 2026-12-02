import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { FairStream, intFromWords, sha256Hex, hmacHex, commitment, unhex } from '../src/shared/fair.ts';
import { botCursor, BOT_BASE, AGG_CAP, assertMcSeedSource } from '../src/shared/fair.config.ts';

const vectors = JSON.parse(fs.readFileSync(new URL('../vectors.json', import.meta.url), 'utf8'));

describe('known-answer tests', () => {
  it('SHA-256("abc")', () => expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
  it('RFC 4231 case 2 HMAC-SHA256', () => expect(hmacHex('Jefe', 'what do ya want for nothing?')).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843'));
});

describe("Tomás's hand-checked vectors", () => {
  it('botCursor table and bounds', () => {
    expect(botCursor(0, 0)).toBe(1048576); expect(botCursor(1, 0)).toBe(1048832); expect(botCursor(8, 3)).toBe(1050636);
    expect(botCursor(8, 63, 3)).toBe(1050879);
    for (const bad of [[9, 0, 0], [0, 64, 0], [0, 0, 4], [-1, 0, 0], [0, -1, 0]]) expect(() => botCursor(bad[0], bad[1], bad[2])).toThrow(RangeError);
    const seen = new Set<number>();
    for (let s = 0; s < 9; s++) for (let d = 0; d < 64; d++) for (let k = 0; k < 4; k++) seen.add(botCursor(s, d, k));
    expect(seen.size).toBe(2304); expect(Math.min(...seen)).toBe(BOT_BASE);
  });
  it('rejection sampling rows (a biased x % n fails the n=3 row)', () => {
    const rows: [number, number[], number, number][] = [[1, [], 0, 0], [2, [4294967295], 1, 1], [3, [4294967295, 7], 1, 2], [13, [4294967287, 4294967286], 12, 2],
      [37, [4294967289, 4294967288], 36, 2], [52, [4294967248, 4294967247], 51, 2], [312, [4294967295, 4294967040, 4294967039], 311, 3], [4294967296, [123456789], 123456789, 1]];
    for (const [n, w, r, c] of rows) expect(intFromWords(n, w)).toEqual([r, c]);
    const biased = (n: number, w: number[]) => w[0] % n;           // plain x % n
    expect(biased(3, [4294967295, 7])).not.toBe(intFromWords(3, [4294967295, 7])[0]);
  });
  it('u32At big-endian word extraction on bytes 00..1f', () => {
    const b = Uint8Array.from({ length: 32 }, (_, i) => i);
    const w = [0, 1, 2, 3].map(i => ((b[i * 4] << 24) | (b[i * 4 + 1] << 16) | (b[i * 4 + 2] << 8) | b[i * 4 + 3]) >>> 0);
    expect(w).toEqual([66051, 67438087, 134810123, 202182159]);
  });
});

describe('vectors.json (TypeScript and Python generators agree byte for byte — see npm run vectors)', () => {
  for (const t of vectors.triples) it(`triple ${t.id} reproduces from fair.ts`, () => {
    const sd = unhex(t.server_seed);
    expect(commitment(sd)).toBe(t.commitment);
    const s = new FairStream(sd, t.client_seed, t.nonce);
    expect(Array.from({ length: 8 }, (_, c) => Buffer.from(s.blockAt(c)).toString('hex'))).toEqual(t.blocks);
    for (const n of Object.keys(t.ints)) { const f = new FairStream(sd, t.client_seed, t.nonce); expect(Array.from({ length: 20 }, () => f.int(Number(n)))).toEqual(t.ints[n].values); expect([f.cursor, f.word]).toEqual([t.ints[n].cursor, t.ints[n].word]); }
    expect(new FairStream(sd, t.client_seed, t.nonce).shuffle(Array.from({ length: 312 }, (_, i) => i))).toEqual(t.shuffle312);
    for (const c of Object.keys(t.u32At)) expect(Array.from({ length: 8 }, (_, w) => s.u32At(Number(c), w))).toEqual(t.u32At[c]);
    expect(s.cursor).toBe(0);                                        // random access never moves the sequential cursor
  });
});

describe('stream behaviour', () => {
  it('rejected words are consumed and int(1) consumes nothing', () => {
    const s = new FairStream(new Uint8Array(32), 'abc', 0); s.int(1); expect(s.draws).toBe(0); s.int(52); expect(s.draws).toBeGreaterThanOrEqual(1);
  });
  it('shuffle is a permutation and deterministic', () => {
    const a = new FairStream(new Uint8Array(32).fill(7), 'xyz', 5).shuffle(Array.from({ length: 52 }, (_, i) => i));
    const b = new FairStream(new Uint8Array(32).fill(7), 'xyz', 5).shuffle(Array.from({ length: 52 }, (_, i) => i));
    expect(a).toEqual(b); expect([...a].sort((x, y) => x - y)).toEqual(Array.from({ length: 52 }, (_, i) => i));
  });
  it('chi-square on 52-way draws stays sane', () => {
    const s = new FairStream(new Uint8Array(32).fill(1), 'chi', 0); const N = 52000; const c = new Array(52).fill(0);
    for (let i = 0; i < N; i++) c[s.int(52)]++;
    const chi = c.reduce((a, x) => a + (x - 1000) ** 2 / 1000, 0);
    expect(chi).toBeLessThan(90);                                    // df=51, p≈0.001 at ~87
  });
  it('config: AGG_CAP is 8; boot guard rejects anything but fair-stream', () => {
    expect(AGG_CAP).toBe(8);
    for (const v of [undefined, '', 'public', 'x']) expect(() => assertMcSeedSource({ MC_SEED_SOURCE: v })).toThrow();
    expect(() => assertMcSeedSource({ MC_SEED_SOURCE: 'fair-stream' })).not.toThrow();
  });
});
