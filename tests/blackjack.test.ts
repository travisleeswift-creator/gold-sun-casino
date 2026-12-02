import { describe, it, expect } from 'vitest';
import * as BJ from '../src/shared/blackjack.ts';

const shoe = (cards: string[]) => { let i = 0; return () => { if (i >= cards.length) throw new Error('out'); return cards[i++]; }; };

describe('blackjack rules', () => {
  it('totals and soft hands', () => {
    expect(BJ.total(['As', '6d'])).toEqual({ total: 17, soft: true });
    expect(BJ.total(['As', '6d', 'Tc'])).toEqual({ total: 17, soft: false });
    expect(BJ.total(['As', 'Ad', '9c'])).toEqual({ total: 21, soft: true });
  });
  it('blackjack pays 3:2', () => {
    // box card, dealer up, box card, dealer hole
    const r = BJ.startRound('vegas-s17', 0, [{ seat: 0, main: 100 }], shoe(['As', '9d', 'Kc', '7h']));
    expect(r.phase).toBe('settled'); expect(r.boxes[0].hands[0].outcome).toBe('Blackjack 3:2'); expect(r.returned).toBe(250);
  });
  it('S17 stands on soft 17, H17 hits it', () => {
    const s = BJ.startRound('vegas-s17', 0, [{ seat: 0, main: 100 }], shoe(['Tc', '6h', '8d', 'As']));
    BJ.act(s, 'stand', shoe(['3c'])); expect(s.dealer).toEqual(['6h', 'As']); expect(s.boxes[0].hands[0].outcome).toBe('Win');
    const h = BJ.startRound('vegas-h17', 0, [{ seat: 0, main: 100 }], shoe(['Tc', '6h', '8d', 'As']));
    BJ.act(h, 'stand', shoe(['3c'])); expect(h.dealer).toEqual(['6h', 'As', '3c']); expect(h.boxes[0].hands[0].outcome).toBe('Lose');
  });
  it('peek: dealer blackjack takes only the original bet, insurance pays 2:1', () => {
    const r = BJ.startRound('vegas-s17', 0, [{ seat: 0, main: 100 }], shoe(['9c', 'As', '9d', 'Kh']));
    expect(r.phase).toBe('insurance');
    const extra = BJ.insurance(r, 0, true, shoe([]));
    expect(extra).toBe(50); expect(r.phase).toBe('settled'); expect(r.boxes[0].insRet).toBe(150); expect(r.returned).toBe(150);
  });
  it('European: no hole card, dealer blackjack after a double takes the doubled stake', () => {
    const r = BJ.startRound('euro6', 0, [{ seat: 0, main: 100 }], shoe(['5c', 'Ts', '6d']));
    expect(r.dealer.length).toBe(1);
    BJ.act(r, 'double', shoe(['Tc', 'Ah']));
    expect(r.staked).toBe(200); expect(r.dealerResult).toBe('Blackjack'); expect(r.returned).toBe(0);
  });
  it('split, up to three splits, aces once with one card each', () => {
    const r = BJ.startRound('vegas-s17', 0, [{ seat: 0, main: 100 }], shoe(['8c', '6s', '8d', 'Th']));
    const d = shoe(['8h', '8s', '2c', '3d', '4h', '5s', '9c', '9d', '9h', 'Tc']);
    expect(BJ.legalActions(r)).toContain('split');
    BJ.act(r, 'split', d); BJ.act(r, 'split', d); BJ.act(r, 'split', d);
    expect(r.boxes[0].hands.length).toBe(4); expect(BJ.legalActions(r)).not.toContain('split');
    const a = BJ.startRound('vegas-s17', 0, [{ seat: 0, main: 100 }], shoe(['Ac', '6s', 'Ad', 'Th']));
    BJ.act(a, 'split', shoe(['Ah', '9c', 'Tc']));
    expect(a.boxes[0].hands.every(h => h.cards.length === 2 && h.done)).toBe(true);
    expect(a.boxes[0].hands[0].outcome).not.toBe('Blackjack 3:2');   // 21 after a split is not a natural
  });
  it('10-value cards split regardless of rank; surrender returns half, not after split', () => {
    const r = BJ.startRound('vegas-s17', 0, [{ seat: 0, main: 100 }], shoe(['Kc', '9s', 'Qd', '7h']));
    expect(BJ.legalActions(r)).toEqual(expect.arrayContaining(['split', 'surrender']));
    BJ.act(r, 'surrender', shoe([])); expect(r.returned).toBe(50);
  });
  it('side bets: Perfect Pairs and 21+3 paytables', () => {
    expect(BJ.perfectPairs('8h', '8h')?.[1]).toBe(25); expect(BJ.perfectPairs('8h', '8d')?.[1]).toBe(12); expect(BJ.perfectPairs('8h', '8s')?.[1]).toBe(6);
    expect(BJ.twentyOnePlus3(['7h', '7h', '7h'])?.[1]).toBe(100); expect(BJ.twentyOnePlus3(['Qh', 'Kh', 'Ah'])?.[1]).toBe(40);
    expect(BJ.twentyOnePlus3(['Ah', '2c', '3d'])?.[1]).toBe(10); expect(BJ.twentyOnePlus3(['2h', '9h', 'Kh'])?.[1]).toBe(5);
  });
  it('bet validation: 1–3 boxes, band limits', () => {
    expect(() => BJ.validateBets([], 0)).toThrow(); expect(() => BJ.validateBets([{ seat: 0, main: 10 }], 0)).toThrow();
    expect(() => BJ.validateBets([0, 1, 2, 3].map(s => ({ seat: s, main: 25 })), 0)).toThrow();
    expect(() => BJ.validateBets([{ seat: 4, main: 500 }], 0)).not.toThrow();
  });
});
