// verify.ts — re-derives a fair transcript from (server_seed, client_seed, nonce). Runs in the browser verifier and in tests.
import { FairStream, unhex, commitment } from './fair.ts';
import { botCursor, TRANSCRIPT_SCHEMA } from './fair.config.ts';
import { canonicalDeck } from './cards.ts';
import { drawSpinLegacy, drawSpin, PHYSICS_VERSION, PHYSICS_CONSTANTS_HASH } from './roulette.ts';
import { sampleQ16 } from './bots/engine.ts';

export interface Check { name: string; ok: boolean; detail: string }
export interface VerifyResult { status: 'match' | 'mismatch' | 'pending'; checks: Check[] }

export function verifyTranscript(t: any): VerifyResult {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail = '') => checks.push({ name, ok, detail });
  if (!t || typeof t !== 'object') return { status: 'mismatch', checks: [{ name: 'parse', ok: false, detail: 'not a transcript object' }] };
  add('schema', t.schema === TRANSCRIPT_SCHEMA, String(t.schema));
  if (!t.server_seed) {
    add('server seed revealed', false, `Commitment ${t.commitment} is published. The server seed is revealed when this seed rotates — use "Rotate & reveal" at the table, then verify again.`);
    return { status: 'pending', checks };
  }
  let seed: Uint8Array;
  try { seed = unhex(t.server_seed); } catch { add('server seed hex', false, 'bad hex'); return { status: 'mismatch', checks }; }
  add('commitment = SHA-256(server_seed)', seed.length === 32 && commitment(seed) === t.commitment, `${commitment(seed)} vs ${t.commitment}`);
  const s = () => new FairStream(seed, String(t.client_seed), Number(t.nonce));

  if (t.game === 'blackjack' || t.game === 'holdem') {
    const decks = t.game === 'holdem' ? 1 : Number(t.decks);
    const st = s(); const deck = st.shuffle(canonicalDeck(decks));
    add(`deck re-shuffled (${decks * 52} cards, Fisher-Yates, rejection sampling)`, true, `stream used ${st.cursor} blocks`);
    if (t.burn) add('burn card', deck[t.burn.pos] === t.burn.card, `pos ${t.burn.pos}: ${deck[t.burn.pos]} vs ${t.burn.card}`);
    let bad = 0;
    for (const d of t.dealt ?? []) if (deck[d.pos] !== d.card) bad++;
    add(`every dealt card matches its shoe position (${(t.dealt ?? []).length} cards)`, bad === 0, bad ? `${bad} mismatched` : '');
    if (t.game === 'holdem') {
      add('deck draws stay below the bot cursor namespace (2^20)', st.cursor < 2 ** 20, `cursor ${st.cursor}`);
      let badBot = 0;
      for (const b of t.bot_draws ?? []) {
        const c0 = botCursor(b.seat, b.decisionIdx, 0), c1 = botCursor(b.seat, b.decisionIdx, 1);
        const okW = c0 === b.cursor0 && c1 === b.cursor1 && st.u32At(c0, 0) === b.delayU32 && st.u32At(c0, 1) === b.actionU32
          && [0, 1, 2, 3].every(w => st.u32At(c1, w) === b.mcSeed[w]);
        const okS = sampleQ16(b.dist, b.actionU32 >>> 16) === b.sampledIndex && b.dist.reduce((a: number, x: any) => a + x.pQ16, 0) === 65536;
        if (!okW || !okS) badBot++;
      }
      add(`bot draws: delay/action words, 4-word mcSeed and Q16 sample re-derived (${(t.bot_draws ?? []).length} decisions)`, badBot === 0, badBot ? `${badBot} mismatched` : '');
    }
  } else if (t.game === 'roulette' && t.physics_constants_hash == null && (t.physics == null || String(t.physics).startsWith('v1-2d'))) {
    // recorded before v1.0 (2D build): ICs logged, pocket rejection-sampled int(37)
    const r = drawSpinLegacy(s());
    add('initial conditions re-derived (pre-1.0 spin)', JSON.stringify(r.ics) === JSON.stringify(t.ics), JSON.stringify(r.ics));
    add('pocket re-derived (pre-1.0: rejection-sampled int(37) → wheel order)', r.pocketIndex === t.pocket_index && r.pocket === t.pocket, `pocket ${r.pocket}`);
  } else if (t.game === 'roulette') {
    const r = drawSpin(s());
    add('initial conditions re-derived (rejection-sampled from the HMAC stream)', JSON.stringify(r.ics) === JSON.stringify(t.ics), JSON.stringify(r.ics));
    add(`physics constants hash (${PHYSICS_VERSION})`, t.physics === PHYSICS_VERSION && t.physics_constants_hash === PHYSICS_CONSTANTS_HASH, String(t.physics_constants_hash).slice(0, 16) + '…');
    add('fixed-point integrator re-run: same settle step and final state hash', r.settleStep === t.settle_step && r.finalHash === t.final_state_hash, `settled at step ${r.settleStep}, hash ${r.finalHash.slice(0, 16)}…`);
    add('pocket re-derived (where the simulated ball settles)', r.pocketIndex === t.pocket_index && r.pocket === t.pocket, `pocket ${r.pocket}`);
  } else add('game', false, `unknown game ${t.game}`);
  return { status: checks.every(c => c.ok) ? 'match' : 'mismatch', checks };
}
