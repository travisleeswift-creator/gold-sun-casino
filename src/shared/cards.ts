// cards.ts — cards are two-character strings: rank (23456789TJQKA) + suit (c d h s).
export type Card = string;
export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';
export const rankOf = (c: Card) => RANKS.indexOf(c[0]);   // 0..12, deuce = 0, ace = 12
export const suitOf = (c: Card) => SUITS.indexOf(c[1]);
/** Canonical order before the shuffle: deck by deck, suits c,d,h,s, ranks 2..A. Published with the transcript. */
export function canonicalDeck(decks = 1): Card[] {
  const out: Card[] = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of RANKS) out.push(r + s);
  return out;
}
export const RANK_NAMES = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
export const RANK_PLURAL = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
