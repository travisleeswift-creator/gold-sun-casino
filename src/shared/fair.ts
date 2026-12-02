// fair.ts — one implementation for the Durable Objects, the browser verifier and the tests.
// block(c) = HMAC-SHA256(key = serverSeed, msg = utf8(`${clientSeed}:${nonce}:${c}`)), 32 bytes = 8 big-endian words.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';

const enc = new TextEncoder();

export function hex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}
export function unhex(h: string): Uint8Array {
  if (!/^([0-9a-f]{2})*$/i.test(h)) throw new Error('bad hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export const sha256Hex = (b: Uint8Array | string) => hex(sha256(typeof b === 'string' ? enc.encode(b) : b));
export const commitment = (serverSeed: Uint8Array) => sha256Hex(serverSeed);
export const hmacHex = (key: Uint8Array | string, msg: string) =>
  hex(hmac(sha256, typeof key === 'string' ? enc.encode(key) : key, enc.encode(msg)));

export function validClientSeed(s: unknown): s is string {
  return typeof s === 'string' && [...s].length >= 3 && [...s].length <= 64;
}

/** Rejection-sampling core on an explicit word list (used by FairStream and by the hand-checked vectors). */
export function intFromWords(n: number, words: number[]): [number, number] {
  if (!(Number.isInteger(n) && n >= 1 && n <= 2 ** 32)) throw new RangeError('n');
  if (n === 1) return [0, 0];
  const limit = 2 ** 32 - (2 ** 32 % n);
  for (let i = 0; i < words.length; i++) if (words[i] < limit) return [words[i] % n, i + 1];
  throw new Error('words exhausted');
}

export class FairStream {
  readonly serverSeed: Uint8Array;
  readonly clientSeed: string;
  readonly nonce: number;
  cursor = 0;            // blocks consumed so far
  word = 8;              // words used in the current block (8 = need a new block)
  private cur: Uint8Array = new Uint8Array(32);
  /** every sequential word read, for the transcript and the verifier */
  draws = 0;

  constructor(serverSeed: Uint8Array, clientSeed: string, nonce: number) {
    if (serverSeed.length !== 32) throw new Error('server seed must be 32 bytes');
    if (!Number.isSafeInteger(nonce) || nonce < 0) throw new Error('nonce');
    this.serverSeed = serverSeed; this.clientSeed = clientSeed; this.nonce = nonce;
  }
  blockAt(c: number): Uint8Array {
    return hmac(sha256, this.serverSeed, enc.encode(`${this.clientSeed}:${this.nonce}:${c}`));
  }
  /** random access, never moves the sequential cursor */
  u32At(c: number, word: number): number {
    if (!(word >= 0 && word < 8)) throw new RangeError('word');
    const b = this.blockAt(c);
    return ((b[word * 4] << 24) | (b[word * 4 + 1] << 16) | (b[word * 4 + 2] << 8) | b[word * 4 + 3]) >>> 0;
  }
  float53At(c: number, wordPair = 0): number {
    const w1 = this.u32At(c, 2 * wordPair), w2 = this.u32At(c, 2 * wordPair + 1);
    return ((w1 >>> 5) * 2 ** 26 + (w2 >>> 6)) / 2 ** 53;
  }
  uint32(): number {
    if (this.word === 8) {
      if (this.cursor >= 2 ** 20) throw new Error('FAIR_NAMESPACE_BREACH');   // deck draws stay below BOT_BASE
      this.cur = this.blockAt(this.cursor); this.cursor++; this.word = 0;
    }
    const b = this.cur, i = this.word * 4; this.word++; this.draws++;
    return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  }
  int(n: number): number {
    if (!(Number.isInteger(n) && n >= 1 && n <= 2 ** 32)) throw new RangeError('n');
    if (n === 1) return 0;
    const limit = 2 ** 32 - (2 ** 32 % n);
    for (;;) { const x = this.uint32(); if (x < limit) return x % n; }
  }
  shuffle<T>(a: T[]): T[] {
    for (let i = a.length - 1; i >= 1; i--) { const j = this.int(i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
}

export function randomSeed(): Uint8Array {
  const b = new Uint8Array(32); crypto.getRandomValues(b); return b;
}
export function randomClientSeed(): string {
  const b = new Uint8Array(8); crypto.getRandomValues(b); return hex(b);
}
