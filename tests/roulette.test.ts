import { describe, it, expect } from 'vitest';
import * as RL from '../src/shared/roulette.ts';
import { FairStream } from '../src/shared/fair.ts';

describe('roulette rules', () => {
  it('wheel order has 37 unique pockets', () => { expect(new Set(RL.WHEEL_ORDER).size).toBe(37); });
  it('inside bet shapes are validated', () => {
    expect(RL.insideType([17])).toBe('straight'); expect(RL.insideType([1, 2])).toBe('split'); expect(RL.insideType([3, 4])).toBeNull();
    expect(RL.insideType([1, 2, 4, 5])).toBe('corner'); expect(RL.insideType([0, 1, 2, 3])).toBe('first_four'); expect(RL.insideType([0, 2, 3])).toBe('street');
    expect(() => RL.normaliseBet({ type: 'corner', numbers: [1, 2, 3, 4], amount: 5 })).toThrow();
  });
  it('pays and La Partage / En Prison', () => {
    const bets: RL.RBet[] = [{ type: 'straight', numbers: [0], amount: 10 }, { type: 'red', numbers: RL.outsideNumbers('red'), amount: 100 }];
    const lp = RL.settle(bets, 0, 'la_partage'); expect(lp.returned).toBe(360 + 50);
    const ep = RL.settle(bets, 0, 'en_prison'); expect(ep.returned).toBe(360); expect(ep.prison.length).toBe(1);
    const rel = RL.settle(ep.prison, 1, 'en_prison'); expect(rel.returned).toBe(100);     // red wins: stake released, no profit
    const lost = RL.settle(ep.prison, 2, 'en_prison'); expect(lost.returned).toBe(0);
    const again = RL.settle(ep.prison, 0, 'en_prison'); expect(again.prison[0].prison).toBe(2);
    const cap = RL.settle(again.prison, 0, 'en_prison'); expect(cap.returned).toBe(50);   // cap 2 prisons → La Partage
    expect(RL.settle(bets, 0, 'none').returned).toBe(360);
  });
  it('limits and maximum liability per spin', () => {
    expect(() => RL.validateBets([{ type: 'straight', numbers: [5], amount: 101 }], 'salon')).toThrow();
    expect(() => RL.validateBets([{ type: 'red', numbers: [], amount: 4 }], 'salon')).toThrow();
    const many = Array.from({ length: 3 }, (_, i) => ({ type: 'straight' as const, numbers: [i + 1], amount: 100 }));
    expect(RL.maxLiability(RL.validateBets(many, 'salon'))).toBe(3300);
    const toomuch = Array.from({ length: 1 }, () => ({ type: 'straight' as const, numbers: [7], amount: 100 }));
    expect(() => RL.validateBets([...toomuch, { type: 'split', numbers: [7, 8], amount: 100 }, { type: 'street', numbers: [7, 8, 9], amount: 100 }, { type: 'corner', numbers: [7, 8, 10, 11], amount: 100 }], 'salon')).toThrow(/Maximum liability of 5,000 GC/);
  });
  it('announced bets cover the standard chip counts', () => {
    const chips = (b: RL.RBet[]) => b.reduce((a, x) => a + x.amount, 0);
    expect(chips(RL.announced('voisins', 1))).toBe(9); expect(chips(RL.announced('tiers', 1))).toBe(6);
    expect(chips(RL.announced('orphelins', 1))).toBe(5); expect(chips(RL.announced('jeu_zero', 1))).toBe(4);
    expect(RL.announced('neighbours', 1, 0).map(b => b.numbers[0])).toEqual([3, 26, 0, 32, 15]);
    for (const c of ['voisins', 'tiers', 'orphelins', 'jeu_zero']) for (const b of RL.announced(c, 1)) expect(() => RL.normaliseBet(b)).not.toThrow();
  });
  it('spin draw (fixed-point integrator) is deterministic, uniform-ish and settles inside the 900-step cap', () => {
    const a = RL.drawSpin(new FairStream(new Uint8Array(32).fill(3), 'r', 9)), b = RL.drawSpin(new FairStream(new Uint8Array(32).fill(3), 'r', 9));
    expect(a).toEqual(b);
    const c = new Array(37).fill(0);
    for (let n = 0; n < 37000; n++) c[RL.drawSpin(new FairStream(new Uint8Array(32).fill(5), 'u', n)).pocket]++;
    const chi = c.reduce((s, x) => s + (x - 1000) ** 2 / 1000, 0); expect(chi).toBeLessThan(70);
    expect(a.settleStep).toBeLessThanOrEqual(900); expect(a.pocket).toBe(RL.WHEEL_ORDER[a.pocketIndex]);
    expect(RL.spinDurationMs(563)).toBe(4792);
    const f = RL.animFrames(a.sim).frames; expect(f.length).toBeGreaterThan(100);
    // the client animation ends with the ball in the official pocket: relative angle of the last frame falls in pocketIndex
    const last = f[f.length - 1]; const rel = ((last[3] - last[4]) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    expect(Math.floor(rel * 37 / (2 * Math.PI))).toBe(a.pocketIndex);
  });
});
