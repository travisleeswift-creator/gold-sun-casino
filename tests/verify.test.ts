import { describe, it, expect } from 'vitest';
import { verifyTranscript } from '../src/shared/verify.ts';
import { FairStream, hex, commitment } from '../src/shared/fair.ts';
import { canonicalDeck } from '../src/shared/cards.ts';
import { drawSpin, PHYSICS_VERSION, PHYSICS_CONSTANTS_HASH } from '../src/shared/roulette.ts';

const seed = new Uint8Array(32).fill(42);
describe('browser verifier', () => {
  it('blackjack: re-derives dealt cards; tampering is caught; unrevealed is pending', () => {
    const order = new FairStream(seed, 'cs', 3).shuffle(canonicalDeck(6));
    const t: any = { schema: 'fair-transcript/1', game: 'blackjack', decks: 6, commitment: commitment(seed), server_seed: hex(seed), client_seed: 'cs', nonce: 3,
      burn: { pos: 0, card: order[0] }, dealt: [1, 2, 3, 4].map(pos => ({ pos, card: order[pos] })) };
    expect(verifyTranscript(t).status).toBe('match');
    expect(verifyTranscript({ ...t, dealt: [{ pos: 1, card: order[2] === order[1] ? 'Xx' : order[2] }] }).status).toBe('mismatch');
    expect(verifyTranscript({ ...t, server_seed: null }).status).toBe('pending');
    expect(verifyTranscript({ ...t, commitment: '00' }).status).toBe('mismatch');
  });
  it('roulette: re-derives ICs and pocket', () => {
    const r = drawSpin(new FairStream(seed, 'cs', 7));
    const t = { schema: 'fair-transcript/1', game: 'roulette', commitment: commitment(seed), server_seed: hex(seed), client_seed: 'cs', nonce: 7, ics: r.ics, pocket_index: r.pocketIndex, pocket: r.pocket,
      physics: PHYSICS_VERSION, physics_constants_hash: PHYSICS_CONSTANTS_HASH, settle_step: r.settleStep, final_state_hash: r.finalHash };
    expect(verifyTranscript(t).status).toBe('match');
    expect(verifyTranscript({ ...t, pocket: (r.pocket + 1) % 37 }).status).toBe('mismatch');
    expect(verifyTranscript({ ...t, final_state_hash: '0'.repeat(64) }).status).toBe('mismatch');
  });
});
