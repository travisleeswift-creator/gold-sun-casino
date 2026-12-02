// gen-charts.mjs — writes src/shared/bots/charts.json (preflop charts as data, Dmitri §7.4.1).
// Hand order: Chen-formula strength, ties broken by combo count then name. Percentile is by combos (of 1,326).
import fs from 'node:fs';
const R = '23456789TJQKA';
const chenHigh = r => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
function chen(a, b, suited) {
  const hi = Math.max(a, b), lo = Math.min(a, b);
  if (a === b) return Math.max(5, chenHigh(hi) * 2);
  let s = chenHigh(hi); if (suited) s += 2;
  const gap = hi - lo - 1; s -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (gap <= 1 && hi < 10) s += 1;
  return Math.ceil(s);
}
const hands = [];
for (let i = 12; i >= 0; i--) for (let j = 12; j >= 0; j--) {
  if (i === j) hands.push({ h: R[i] + R[j], s: chen(i, j, false) + 0.5, c: 6 });
  else if (i > j) { hands.push({ h: R[i] + R[j] + 's', s: chen(i, j, true) + (i + j) / 100, c: 4 }); hands.push({ h: R[i] + R[j] + 'o', s: chen(i, j, false) + (i + j) / 100, c: 12 }); }
}
hands.sort((x, y) => y.s - x.s || x.c - y.c || (x.h < y.h ? -1 : 1));
let cum = 0; const handRankPm = {};
for (const x of hands) { handRankPm[x.h] = Math.floor(cum * 1000 / 1326); cum += x.c; }
const charts = {
  version: 'charts/0.2.0',
  note: 'Baseline 6-max 100bb widths in permille of combos, tuned to Mira (18/16/8). Persona VPIP/PFR/3-bet scale these widths. 40/20/10bb and heads-up sets are G3.',
  handRankPm,
  openPm: { UTG: 150, HJ: 190, CO: 270, BTN: 450, SB: 380, BB: 0 },
  limpBehindPm: { UTG: 0, HJ: 0, CO: 0, BTN: 0, SB: 0, BB: 1000 },
  threeBetPm: { UTG: 40, HJ: 45, CO: 55, BTN: 70, SB: 75, BB: 80 },
  flatPm: { UTG: 60, HJ: 70, CO: 90, BTN: 130, SB: 60, BB: 200 },
  fourBetPm: 25, callThreeBetPm: 60, shortShovePm: { '10bb': 200, '20bb': 120 },
};
fs.writeFileSync('src/shared/bots/charts.json', JSON.stringify(charts, null, 1) + '\n');
console.log('charts.json written', Object.keys(handRankPm).length, 'hands; AA', handRankPm.AA, 'AKs', handRankPm.AKs, '72o', handRankPm['72o']);
