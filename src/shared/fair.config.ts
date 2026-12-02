// fair.config.ts — frozen constants (Tomás, fair-RNG API v1.1). A change here needs a version bump.
export const FAIR_API_VERSION = 'fair/1.1';
export const TRANSCRIPT_SCHEMA = 'fair-transcript/1';
export const DECK_CURSOR_MAX = 2 ** 20;          // deck draws must stay strictly below
export const BOT_BASE = 2 ** 20;
export const BOT_BLOCKS_PER_DECISION = 4;        // 32 words per decision
export const BOT_MAX_DECISIONS = 64;             // per seat per hand; DO asserts decisionIdx < 64
export const BOT_MAX_SEATS = 9;
export const MC_SEED_SOURCE_REQUIRED = 'fair-stream';
export const AGG_CAP = 8;                        // Travis signed: 8 aggressive actions per street (Rafael's counting rules)
export const ROTATE_HOLDEM_HANDS = 50;
export const ROTATE_ROULETTE_SPINS = 36;

export function botCursor(seat: number, decisionIdx: number, k = 0): number {
  if (!(Number.isInteger(seat) && seat >= 0 && seat < BOT_MAX_SEATS)) throw new RangeError('seat');
  if (!(Number.isInteger(decisionIdx) && decisionIdx >= 0 && decisionIdx < BOT_MAX_DECISIONS)) throw new RangeError('decisionIdx');
  if (!(Number.isInteger(k) && k >= 0 && k < BOT_BLOCKS_PER_DECISION)) throw new RangeError('k');
  return BOT_BASE + ((seat * BOT_MAX_DECISIONS + decisionIdx) * BOT_BLOCKS_PER_DECISION + k);
}

export function assertMcSeedSource(env: { MC_SEED_SOURCE?: string }) {
  if (env.MC_SEED_SOURCE !== MC_SEED_SOURCE_REQUIRED) throw new Error('MC_SEED_SOURCE must be "fair-stream"');
}
