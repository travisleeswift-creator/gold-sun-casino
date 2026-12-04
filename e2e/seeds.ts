// seeds.ts: offline seed search for the PREVIEW-only test hook. Uses the same shared code as the server
// (shuffle, deal order, integrator), so a seed found here produces exactly that spot on the preview.
import { FairStream, hex, unhex } from '../src/shared/fair.ts';
import { canonicalDeck, rankOf } from '../src/shared/cards.ts';
import * as BJ from '../src/shared/blackjack.ts';
import { drawSpin, colourOf } from '../src/shared/roulette.ts';
import crypto from 'node:crypto';

export function bjShoe(serverSeed: string, clientSeed: string, variant: BJ.BJVariantId) {
  const decks = BJ.BJ_VARIANTS[variant].decks;
  return new FairStream(unhex(serverSeed), clientSeed, 0).shuffle(canonicalDeck(decks));
}
export function bjDrawer(order: string[], pos = 1) { const st = { pos }; return { st, draw: () => order[st.pos++] }; }
export function bjFirst(serverSeed: string, clientSeed: string, variant: BJ.BJVariantId, band: number, bets: BJ.BetSpec[]) {
  const order = bjShoe(serverSeed, clientSeed, variant); const d = bjDrawer(order);
  return { order, round: BJ.startRound(variant, band, bets, d.draw), drawer: d };
}
const isTenCard = (c: string) => 'TJQK'.includes(c[0]);
export type Want = 'pair' | 'tenpair' | 'insurance_dealer_bj' | 'even_money' | 'plain' | 'double11';
export function findBjSeed(clientSeed: string, variant: BJ.BJVariantId, band: number, bets: BJ.BetSpec[], want: Want, maxTries = 20000) {
  for (let i = 0; i < maxTries; i++) {
    const seed = hex(crypto.randomBytes(32));
    const { round } = bjFirst(seed, clientSeed, variant, band, bets);
    const h = round.boxes[0].hands[0].cards, up = round.dealer[0], hole = round.dealer[1];
    const upAce = up[0] === 'A', dealerBJ = !!hole && ((upAce && isTenCard(hole)) || (isTenCard(up) && hole[0] === 'A'));
    const natural = BJ.total(h).total === 21;
    let ok = false;
    if (want === 'pair') ok = rankOf(h[0]) === rankOf(h[1]) && !isTenCard(h[0]) && h[0][0] !== 'A' && !upAce && !dealerBJ && round.phase === 'play';
    if (want === 'tenpair') ok = isTenCard(h[0]) && isTenCard(h[1]) && h[0][0] !== h[1][0] && !upAce && !dealerBJ && round.phase === 'play';
    if (want === 'insurance_dealer_bj') ok = upAce && dealerBJ && !natural && round.boxes.every(b => BJ.total(b.hands[0].cards).total !== 21);
    if (want === 'even_money') ok = upAce && natural;
    if (want === 'plain') ok = !upAce && !dealerBJ && !natural && round.phase === 'play' && BJ.total(h).total <= 16 && !round.boxes[0].hands[0].cards.some(c => c[0] === 'A');
    if (want === 'double11') ok = !upAce && !dealerBJ && BJ.total(h).total === 11 && round.phase === 'play';
    if (ok) return { seed, round, tries: i + 1 };
  }
  throw new Error('no seed for ' + want);
}
/** Roulette: nonce 0 lands on `first` (number or 'zero'), optionally nonce 1 lands on a colour. */
export function findRlSeed(clientSeed: string, first: number, thenColour?: 'red' | 'black', maxTries = 50000) {
  for (let i = 0; i < maxTries; i++) {
    const seed = hex(crypto.randomBytes(32));
    const a = drawSpin(new FairStream(unhex(seed), clientSeed, 0));
    if (a.pocket !== first) continue;
    if (thenColour) { const b = drawSpin(new FairStream(unhex(seed), clientSeed, 1)); if (colourOf(b.pocket) !== thenColour) continue; return { seed, pockets: [a.pocket, b.pocket], tries: i + 1 }; }
    return { seed, pockets: [a.pocket], tries: i + 1 };
  }
  throw new Error('no roulette seed');
}
