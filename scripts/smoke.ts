// smoke.ts — end-to-end API check against a running deployment.
// Usage: node --experimental-strip-types scripts/smoke.ts https://gold-sun-casino.<sub>.workers.dev [adminKeyFile]
import fs from 'node:fs';
import { verifyTranscript } from '../src/shared/verify.ts';
const BASE = process.argv[2] ?? 'http://127.0.0.1:8799';
const ADMIN = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8').trim() : '';
let token = '';
const rnd = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
async function api(path: string, body?: unknown, headers: Record<string, string> = {}, method?: string) {
  const r = await fetch(BASE + '/api/v1' + path, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json().catch(() => ({}));
  return { status: r.status, j };
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const out: Record<string, unknown> = {}; const fail: string[] = [];
const check = (name: string, ok: boolean, detail: unknown = '') => { out[name] = ok ? 'PASS' : { FAIL: detail }; if (!ok) fail.push(name); };

const page = await fetch(BASE + '/'); const html = await page.text();
check('site loads (index.html)', page.status === 200 && html.includes('Gold Sun Casino'), page.status);
const man = await fetch(BASE + '/manifest.webmanifest'); check('PWA manifest name', man.ok && (await man.json() as any).name === 'Gold Sun Casino');
const sw = await fetch(BASE + '/sw.js'); check('service worker served', sw.ok);
const js = html.match(/\/assets\/[^"]+\.js/)?.[0]; check('client bundle served', !!js && (await fetch(BASE + js!)).ok);

// 18+ gate
const kid = rnd(); const y = new Date().getUTCFullYear();
const u18 = await api('/age/verify', { day: 1, month: 1, year: y - 10, device: kid });
check('under-18 DOB refused', u18.status === 403 && u18.j.error === 'under18', u18);
const again = await api('/age/verify', { day: 1, month: 1, year: 1980, device: kid });
check('device blocked 24 h after a failed check', again.status === 403 && again.j.error === 'blocked', again);
const dev = rnd(); const av = await api('/age/verify', { day: 15, month: 6, year: 1985, device: dev });
check('adult DOB passes', av.status === 200 && !!av.j.token, av);
const g = await api('/auth/guest', { age_token: av.j.token, device: dev }); token = g.j.token;
check('guest created', g.status === 200 && !!token, g);
const reuse = await api('/auth/guest', { age_token: av.j.token, device: dev }); check('age token single use', reuse.status === 403);
let me = (await api('/me')).j; check('opening bankroll 10,000 GC', me.balance === 10000, me);

// Blackjack
const bjK = 'bj-vegas-s17-1';
let bj = await api(`/tables/${bjK}/deal`, { bets: [{ seat: 2, main: 100, pp: 25, t213: 25 }] });
check('blackjack deal accepted', bj.status === 200 && !!bj.j.round, bj);
const bjHidden = bj.j.round.phase !== 'settled' ? bj.j.round.dealer.includes('??') : true;
check('blackjack hole card hidden from the client during play', bjHidden, bj.j.round.dealer);
for (let i = 0; i < 20 && bj.j.round.phase !== 'settled'; i++) {
  const r = bj.j.round;
  if (r.phase === 'insurance') { bj = await api(`/tables/${bjK}/insurance`, { box: 0, take: false }); continue; }
  const h = r.boxes[r.active[0]].hands[r.active[1]];
  const tot = h.cards.reduce((a: number, c: string) => a + ('TJQK'.includes(c[0]) ? 10 : c[0] === 'A' ? 11 : Number(c[0])), 0);
  bj = await api(`/tables/${bjK}/act`, { action: tot < 12 && r.legal.includes('hit') ? 'hit' : 'stand' });
}
check('blackjack hand settles', bj.j.round?.phase === 'settled', bj.j.round);
out['blackjack result'] = bj.j.round.boxes.map((b: any) => b.hands.map((h: any) => `${h.cards.join(' ')} → ${h.outcome}`)).flat().join('; ') + ` | dealer ${bj.j.round.dealer.join(' ')} (${bj.j.round.dealerResult}) | staked ${bj.j.round.staked} returned ${bj.j.round.returned}`;
const pre = await api(`/tables/${bjK}/transcript`);
check('blackjack transcript before reveal is "pending"', verifyTranscript(pre.j.transcript).status === 'pending');
const rot = await api(`/tables/${bjK}/rotate`, {});
const vb = verifyTranscript(rot.j.transcript);
check('blackjack: verifier MATCH after rotate & reveal', vb.status === 'match', vb);
const tamper = JSON.parse(JSON.stringify(rot.j.transcript)); tamper.dealt[0].card = tamper.dealt[0].card === 'As' ? 'Ks' : 'As';
check('blackjack: tampered transcript is a MISMATCH', verifyTranscript(tamper).status === 'mismatch');

// Hold'em vs bots
const heK = 'he-6max';
let he = await api(`/tables/${heK}/sit`, { amount: 5000 }); check("hold'em sit (5,000 escrowed)", he.status === 200 && he.j.seated && he.j.stack === 5000, he);
he = await api(`/tables/${heK}/next`, {}); check("hold'em hand dealt", he.status === 200 && !!he.j.view, he);
const holesSeen: string[] = []; let steps = 0; let leaked = false; const t0 = Date.now(); let botActs = 0;
while (he.j.view && !he.j.view.over && steps++ < 200) {
  const s = JSON.stringify({ ...he.j, myHole: null });
  if (/"hole"/.test(s)) leaked = true;
  holesSeen.push(s);
  if (he.j.legal) {
    const L = he.j.legal.list as string[];
    he = await api(`/tables/${heK}/act`, { action: L.includes('check') ? 'check' : L.includes('call') ? 'call' : 'fold' });
  } else { await sleep(Math.max(200, Math.min(2500, (he.j.pending?.due ?? 0) - he.j.serverNow + 80))); he = await api(`/tables/${heK}/state`); }
}
check("hold'em hand completes vs bots", !!he.j.view?.over, he.j);
botActs = he.j.view.actions.filter((a: any) => a.seat !== 0 && a.kind !== 'sb' && a.kind !== 'bb').length;
out["hold'em result"] = `board ${he.j.view.board.join(' ')} | my hole ${he.j.myHole.join(' ')} | ${he.j.result.pots.map((p: any) => `pot ${p.amount} → seat ${p.winners.join('&')}`).join(', ')} | rake ${he.j.result.rake} | ${botActs} bot actions in ${Math.round((Date.now() - t0) / 1000)} s`;
check('no hidden hole cards in any in-hand response', !leaked);
const heT = await api(`/tables/${heK}/transcript`);
check("hold'em transcript hides bot draws and mucked cards until reveal", (heT.j.transcript.bot_draws ?? []).length === 0 && !JSON.stringify(heT.j.transcript).includes('_bot_draws'));
const heR = await api(`/tables/${heK}/rotate`, {});
const vh = verifyTranscript(heR.j.transcript);
check("hold'em: verifier MATCH (cards + every bot draw) after reveal", vh.status === 'match' && heR.j.transcript.bot_draws.length > 0, vh);
check("hold'em: legalFilterRemoved = 0, decisionIdx < 64", heR.j.transcript.legalFilterRemoved === 0 && heR.j.transcript.max_decision_idx < 64, heR.j.transcript.legalFilterRemoved);
const delays = heR.j.transcript.bot_draws.map((d: any) => d.delayMs);
check('bot delays within 1.2–4.5 s', delays.every((d: number) => d >= 1200 && d <= 4500), delays);
const lv = await api(`/tables/${heK}/leave`, {}); check("hold'em leave cashes out escrow", lv.status === 200 && !lv.j.seated, lv);

// Roulette
const rlK = 'rl-french-salon';
const sp = await api(`/tables/${rlK}/spin`, { bets: [{ type: 'red', numbers: [], amount: 10 }, { type: 'straight', numbers: [17], amount: 5 }, { type: 'split', numbers: [0, 3], amount: 2 }] });
check('roulette spin completes', sp.status === 200 && Number.isInteger(sp.j.last?.pocket), sp);
out['roulette result'] = `pocket ${sp.j.last.pocket} (${sp.j.last.colour}) | staked ${sp.j.last.staked} returned ${sp.j.last.returned} | rule ${sp.j.rule}`;
const liab = await api(`/tables/${rlK}/spin`, { bets: [{ type: 'straight', numbers: [7], amount: 100 }, { type: 'split', numbers: [7, 8], amount: 100 }, { type: 'split', numbers: [4, 7], amount: 100 }, { type: 'split', numbers: [7, 10], amount: 100 }, { type: 'street', numbers: [7, 8, 9], amount: 100 }] });
check('roulette max-liability limit enforced', liab.status === 400 && /Maximum liability of 5,000 GC/.test(liab.j.error), liab.j);
const rr = await api(`/tables/${rlK}/rotate`, {});
const vr = verifyTranscript(rr.j.transcript);
check('roulette: verifier MATCH after reveal', vr.status === 'match', vr);

// illegal action never debits
const before = (await api('/me')).j.balance;
const bad = await api(`/tables/${bjK}/act`, { action: 'hit' });
check('illegal action refused without a debit', bad.status >= 400 && (await api('/me')).j.balance === before, bad);

// admin
const noKey = await api('/admin/overview', undefined, { 'x-admin-key': 'wrong' });
check('admin refuses a bad key', noKey.status === 401);
if (ADMIN) {
  const ov = await api('/admin/overview', undefined, { 'x-admin-key': ADMIN });
  check('admin overview + conservation invariant holds', ov.status === 200 && ov.j.conservation.ok === true, ov.j.conservation);
  out['conservation'] = ov.j.conservation;
}
me = (await api('/me')).j; out['final wallet'] = me.balance;
const led = await api('/me/ledger?limit=200'); out['ledger rows for this guest'] = led.j.rows.length;
console.log(JSON.stringify({ base: BASE, failures: fail, ...out }, null, 1));
process.exit(fail.length ? 1 : 0);
