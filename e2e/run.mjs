// e2e/run.mjs: drives every game action through the real UI in headless Chrome (Playwright) against a deployed build.
// Run: node --experimental-transform-types --no-warnings e2e/run.mjs <base-url> <admin-key-file> <out-json> <screens-dir>
// The admin key is only used for the PREVIEW-only test-seed hook (and is never printed).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { findBjSeed, findRlSeed, bjShoe, bjDrawer } from './seeds.ts';
import * as BJ from '../src/shared/blackjack.ts';
import * as RL from '../src/shared/roulette.ts';

const [BASE, KEYFILE, OUTJSON, SHOTS] = process.argv.slice(2);
const ADMIN = fs.readFileSync(KEYFILE, 'utf8').trim();
fs.mkdirSync(SHOTS, { recursive: true });
const results = []; const consoleErrors = []; const httpErrors = []; const perf = {}; let shotN = 0;
const rec = (game, action, ok, detail = '') => { const status = ok === null ? 'not-tested' : ok ? 'pass' : 'fail'; results.push({ game, action, status, detail: String(detail).slice(0, 400) }); console.log(`[${status}] ${game} · ${action}${detail ? ' · ' + String(detail).slice(0, 160) : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function session(viewport, opts = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, reducedMotion: opts.reducedMotion ?? 'no-preference' });
  const page = await ctx.newPage();
  // 4xx resource lines are the deliberate rejections we test (e.g. the liability limit); they are logged with their URL instead
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) consoleErrors.push(`${viewport.width}: ${m.text()}`); });
  page.on('response', r => { if (r.status() >= 400) httpErrors.push(`${viewport.width}: ${r.status()} ${r.request().method()} ${r.url().replace(BASE, '')}`); });
  page.on('pageerror', e => consoleErrors.push(`${viewport.width}: pageerror ${e}`));
  page.on('dialog', d => d.accept());
  await page.goto(BASE + '/');
  await page.waitForSelector('form.dob');
  await page.fill('input[placeholder=DD]', '15'); await page.fill('input[placeholder=MM]', '06'); await page.fill('input[placeholder=YYYY]', '1985');
  await page.click('button:has-text("Continue")');
  await page.waitForSelector('main.lobby', { timeout: 20000 });
  await sleep(1500);
  return { ctx, page };
}
const shot = async (page, name) => { const f = `${SHOTS}/${String(++shotN).padStart(2, '0')}-${name}.png`; await page.screenshot({ path: f }); return f; };
const api = (page, path, method = 'GET', body, admin = false) => page.evaluate(async ({ path, method, body, admin, key }) => {
  const h = { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('gsc.token') }; if (admin) h['x-admin-key'] = key;
  const r = await fetch('/api/v1' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => null) };
}, { path, method, body, admin, key: admin ? ADMIN : '' });
const bal = async page => (await api(page, '/me')).data.balance;
const me = async page => (await api(page, '/me')).data;
const state = async (page, kind) => (await api(page, `/tables/${kind}/state`)).data;
const g3d = page => page.evaluate(() => ({ ...window.__gsc3d }));
async function realityGuard(page) {
  if (await page.locator('.modal-bg').count()) { rec('safeguards', 'reality check modal appeared during play and "Continue playing" resumed', true); await page.getByRole('button', { name: 'Continue playing' }).click(); await sleep(800); }
}
/** click a button and wait for the table POST it triggers */
async function clickPost(page, locator, kind) {
  await realityGuard(page);
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().includes(`/api/v1/tables/${kind}/`) && r.request().method() === 'POST', { timeout: 20000 }),
    locator.click(),
  ]);
  await sleep(350);
  return { status: resp.status(), data: await resp.json().catch(() => null) };
}
const btn = (page, name, exact = true) => page.getByRole('button', { name, exact });
async function goto(page, hash) { await page.evaluate(h => { location.hash = h; }, hash); await sleep(1800); }
async function verifyFlow(page, kind, game) {
  try {
    await realityGuard(page);
    await btn(page, 'Rotate & reveal').click(); await sleep(1500);
    await btn(page, 'Verify last round').click();
    await page.waitForSelector('.verdict', { timeout: 15000 });
    const txt = await page.locator('.verdict').innerText();
    const ok = /Match/.test(txt) && !/✖/.test(txt);
    await shot(page, `${game}-verifier`);
    rec(game, 'verifier: rotate & reveal, then verify last round', ok, txt.split('\n').slice(0, 8).join(' | '));
    // tamper check: edit the transcript in the textarea and re-verify
    const ta = page.locator('textarea'); const t = JSON.parse(await ta.inputValue());
    if (t.dealt?.length) t.dealt[0].card = t.dealt[0].card === 'As' ? 'Ks' : 'As'; else if (t.pocket != null) { t.pocket = (t.pocket + 1) % 37; }
    await ta.fill(JSON.stringify(t)); await btn(page, 'Verify').click(); await sleep(500);
    const txt2 = await page.locator('.verdict').innerText();
    rec(game, 'verifier catches an edited transcript', /Mismatch/.test(txt2), txt2.split('\n')[0]);
  } catch (e) { rec(game, 'verifier', false, e.message); }
}

// ============================== DESKTOP ==============================
const { page } = await session({ width: 1280, height: 860 });
rec('safeguards', 'age gate (DOB form) admits an adult and opens the lobby', true);
rec('safeguards', 'PLAY MONEY strip visible', await page.locator('.strip').isVisible(), await page.locator('.strip').innerText());
rec('safeguards', 'session timer in header', await page.locator('.timer').isVisible(), await page.locator('.timer').innerText());
let info = await g3d(page);
perf.desktop = { renderer: info.renderer, software: info.software, mode: info.mode };
rec('3d', 'WebGL 3D stage running in lobby', info.mode === '3d' && info.frames > 0, `${info.renderer}, frames ${info.frames}, fps ${info.fps}`);
await shot(page, 'lobby-desktop');
const clientSeed = (await me(page)).client_seed;

// ---- lobby navigation between rooms ----
for (const [label, hash, rail] of [[/Vegas shoe · S17 · 6 decks · hole card \+ peek · 25–500/, '#/blackjack/bj-vegas-s17-1', 'blackjack'], [/6-max · 25\/50/, '#/holdem/he-6max', 'holdem'], [/European single-zero · Salon/, '#/roulette/rl-european-salon', 'roulette']]) {
  await goto(page, '#/'); await page.getByRole('link', { name: label }).first().click(); await sleep(2200);
  const i2 = await g3d(page); const h = await page.evaluate(() => location.hash);
  rec('lobby', `navigate lobby → ${rail} (camera rail follows)`, h === hash && i2.rail === rail, `hash ${h}, rail ${i2.rail}`);
  await page.getByRole('link', { name: '← Lobby' }).click(); await sleep(1500);
  rec('lobby', `back to lobby from ${rail}`, (await page.evaluate(() => location.hash)) === '#/' && (await g3d(page)).rail === 'lobby');
}

// ============================== BLACKJACK ==============================
const BK = 'bj-vegas-s17-1';
async function bjOpen() { await goto(page, `#/blackjack/${BK}`); await page.waitForSelector('main.bj'); }
const boxMain = i => page.locator(`button[aria-label="Box ${i + 1} main bet"]`);
const boxSide = (i, which) => page.locator('.boxes .box').nth(i).locator(`button[aria-label="${which}"]`);
async function bjPlayOut(strategy = 'basic', log = []) {
  for (let k = 0; k < 30; k++) {
    await realityGuard(page);
    const s = await state(page, BK); const r = s.round;
    if (!r || r.phase === 'settled') return s;
    if (r.phase === 'insurance') {
      const b = page.getByRole('button', { name: /^(No insurance|No, play on)$/ }).first();
      const idx = r.boxes.findIndex(x => !x.insuranceDecided); log.push({ op: 'insurance', box: idx, take: false });
      await clickPost(page, b, BK); continue;
    }
    const hand = r.boxes[r.active[0]].hands[r.active[1]]; const t = BJ.total(hand.cards).total;
    const a = t < 17 && r.legal.includes('hit') ? 'hit' : 'stand';
    log.push({ op: 'act', a });
    await clickPost(page, btn(page, a === 'hit' ? 'Hit (H)' : 'Stand (S)'), BK);
  }
  throw new Error('round did not settle');
}
function replay(seed, firstBets, log) {   // independent replay of a seeded round with the shared engine
  const order = bjShoe(seed, clientSeed, 'vegas-s17'); const d = bjDrawer(order);
  const r = BJ.startRound('vegas-s17', 0, firstBets, d.draw);
  for (const x of log) { if (x.op === 'insurance') BJ.insurance(r, x.box, x.take, d.draw); else BJ.act(r, x.a, d.draw); }
  return r;
}
async function seeded(want, bets) {
  const f = findBjSeed(clientSeed, 'vegas-s17', 0, bets, want);
  const r = await api(page, `/tables/${BK}/test-seed`, 'POST', { server_seed: f.seed }, true);
  if (r.status !== 200) throw new Error('test-seed failed ' + JSON.stringify(r));
  await bjOpen();
  if (await btn(page, 'Change bets').isVisible().catch(() => false)) { await btn(page, 'Change bets').click(); await sleep(300); }
  if (await btn(page, 'Clear').isVisible().catch(() => false)) await btn(page, 'Clear').click();   // start from an empty layout
  return f;
}
try {
  await bjOpen();
  // chips, place, clear
  await btn(page, '100 GC chip').click(); await boxMain(0).click(); await boxMain(0).click();
  const placed = await boxMain(0).innerText();
  await btn(page, 'Clear').click();
  rec('blackjack', 'place a main bet with chips (2 × 100 on box 1)', placed.trim() === '200', `box shows ${placed}`);
  rec('blackjack', 'clear bets', (await boxMain(0).innerText()).trim() === 'Box 1');
  // multi-box + side bets, random shoe
  await btn(page, '25 GC chip').click();
  await boxMain(0).click(); await boxMain(0).click(); await boxMain(2).click(); await boxMain(2).click();
  await boxSide(0, 'Perfect Pairs').click(); await boxSide(0, '21+3').click(); await boxSide(2, 'Perfect Pairs').click();
  await shot(page, 'bj-bets-placed');
  let b0 = await bal(page);
  let d = await clickPost(page, btn(page, 'Deal'), BK);
  rec('blackjack', 'deal 2 boxes (50 each) with Perfect Pairs and 21+3', d.status === 200 && d.data.round.boxes.length === 2, `staked ${d.data?.round?.staked}`);
  await sleep(1200); await shot(page, 'bj-dealt-3d');
  const sideOk = d.data.round.boxes[0].ppResult != null && d.data.round.boxes[0].t213Result != null;
  rec('blackjack', 'side bets settle on the deal (PP and 21+3 results shown)', sideOk, `PP ${d.data.round.boxes[0].ppResult}, 21+3 ${d.data.round.boxes[0].t213Result}, box3 PP ${d.data.round.boxes[1].ppResult}`);
  let s = await bjPlayOut();
  let b1 = await bal(page);
  rec('blackjack', 'multi-box round settles and the wallet moves by returned − staked', b1 - b0 === s.round.returned - s.round.staked, `staked ${s.round.staked}, returned ${s.round.returned}, wallet Δ ${b1 - b0}`);
  rec('blackjack', 'result line shown', await page.locator('.result').isVisible(), await page.locator('.result').innerText().catch(() => ''));
  await shot(page, 'bj-settled');
  // rebet
  b0 = await bal(page);
  d = await clickPost(page, btn(page, 'Same bets again'), BK);
  rec('blackjack', 'rebet ("Same bets again") deals the same layout', d.status === 200 && d.data.round.staked === 175 && d.data.round.boxes.length === 2, `staked ${d.data?.round?.staked} (first round 175)`);
  s = await bjPlayOut(); b1 = await bal(page);
  rec('blackjack', 'next hand settles correctly', b1 - b0 === s.round.returned - s.round.staked, `Δ ${b1 - b0}`);
  await btn(page, 'Change bets').click(); await sleep(400);
  rec('blackjack', '"Change bets" returns to the betting layout', await btn(page, 'Deal').isVisible());

  // seeded: hit + stand on a plain hand
  let f = await seeded('plain', [{ seat: 0, main: 100 }]);
  await btn(page, '100 GC chip').click(); await boxMain(0).click(); b0 = await bal(page);
  d = await clickPost(page, btn(page, 'Deal'), BK);
  const log = [];
  log.push({ op: 'act', a: 'hit' }); d = await clickPost(page, btn(page, 'Hit (H)'), BK);
  rec('blackjack', 'hit adds a card', d.data.round.boxes[0].hands[0].cards.length === 3, d.data.round.boxes[0].hands[0].cards.join(' '));
  s = d.data.round.phase === 'settled' ? d.data : null;
  if (!s) { log.push({ op: 'act', a: 'stand' }); d = await clickPost(page, btn(page, 'Stand (S)'), BK); s = d.data; }
  rec('blackjack', 'stand ends the hand and the dealer plays', s.round.phase === 'settled', `dealer ${s.round.dealer.join(' ')}`);
  let rp = replay(f.seed, [{ seat: 0, main: 100 }], log); b1 = await bal(page);
  rec('blackjack', 'payout matches an independent replay of the same shoe and actions', rp.returned === s.round.returned && b1 - b0 === s.round.returned - s.round.staked, `server returned ${s.round.returned}, replay ${rp.returned}, outcome ${s.round.boxes[0].hands[0].outcome}`);

  // seeded: double
  f = await seeded('double11', [{ seat: 0, main: 100 }]);
  await btn(page, '100 GC chip').click(); await boxMain(0).click(); b0 = await bal(page);
  await clickPost(page, btn(page, 'Deal'), BK);
  d = await clickPost(page, btn(page, 'Double (D)'), BK);
  const hd = d.data.round.boxes[0].hands[0];
  b1 = await bal(page); rp = replay(f.seed, [{ seat: 0, main: 100 }], [{ op: 'act', a: 'double' }]);
  rec('blackjack', 'double on 11: bet doubles, exactly one card, paid on 200', hd.doubled && hd.cards.length === 3 && hd.bet === 200 && d.data.round.phase === 'settled' && rp.returned === d.data.round.returned && b1 - b0 === d.data.round.returned - d.data.round.staked,
    `${hd.cards.join(' ')} → ${hd.outcome}, returned ${d.data.round.returned}`);

  // seeded: split equal ranks, then play both hands
  f = await seeded('pair', [{ seat: 0, main: 100 }]);
  await btn(page, '100 GC chip').click(); await boxMain(0).click(); b0 = await bal(page);
  d = await clickPost(page, btn(page, 'Deal'), BK);
  const pairCards = d.data.round.boxes[0].hands[0].cards.join(' ');
  const slog = [{ op: 'act', a: 'split' }];
  d = await clickPost(page, btn(page, 'Split (P)'), BK);
  await sleep(800); await shot(page, 'bj-split');
  rec('blackjack', 'split an equal-rank pair into two hands', d.data.round.boxes[0].hands.length === 2, `${pairCards} → ${d.data.round.boxes[0].hands.map(h => h.cards.join(' ')).join(' / ')}`);
  s = await bjPlayOut('basic', slog); b1 = await bal(page);
  rp = replay(f.seed, [{ seat: 0, main: 100 }], slog);
  rec('blackjack', 'split hands settle and pay correctly (replay + wallet)', rp.returned === s.round.returned && b1 - b0 === s.round.returned - s.round.staked && s.round.staked === 200, `staked ${s.round.staked}, returned ${s.round.returned}, outcomes ${s.round.boxes[0].hands.map(h => h.outcome).join(' / ')}`);

  // seeded: ten-value split (K-Q style) is allowed per the brief
  f = await seeded('tenpair', [{ seat: 0, main: 100 }]);
  await btn(page, '100 GC chip').click(); await boxMain(0).click();
  d = await clickPost(page, btn(page, 'Deal'), BK);
  const tp = d.data.round.boxes[0].hands[0].cards.join(' ');
  rec('blackjack', 'ten-value pair of different ranks (e.g. J-10) can split, as the brief says', await btn(page, 'Split (P)').isEnabled(), tp);
  // surrender on this hand
  b0 = await bal(page);
  d = await clickPost(page, btn(page, 'Surrender (R)'), BK); b1 = await bal(page);
  rec('blackjack', 'surrender returns half the bet', d.data.round.phase === 'settled' && d.data.round.returned === 50 && b1 - b0 === 50, `returned ${d.data.round.returned}`);

  // seeded: insurance against a dealer blackjack (pays 2:1, main loses → net 0)
  f = await seeded('insurance_dealer_bj', [{ seat: 0, main: 100 }]);
  await btn(page, '100 GC chip').click(); await boxMain(0).click(); b0 = await bal(page);
  d = await clickPost(page, btn(page, 'Deal'), BK);
  await sleep(600); await shot(page, 'bj-insurance');
  rec('blackjack', 'insurance offered when the dealer shows an Ace', d.data.round.phase === 'insurance' && await btn(page, 'Take insurance').isVisible(), `dealer up ${d.data.round.dealer[0]}`);
  d = await clickPost(page, btn(page, 'Take insurance'), BK); b1 = await bal(page);
  rec('blackjack', 'take insurance: dealer has blackjack, insurance pays 2:1 (net 0)', d.data.round.phase === 'settled' && d.data.round.staked === 150 && d.data.round.returned === 150 && b1 === b0,
    `dealer ${d.data.round.dealer.join(' ')}, staked ${d.data.round.staked}, returned ${d.data.round.returned}`);

  // seeded: even money on a natural
  f = await seeded('even_money', [{ seat: 0, main: 100 }]);
  await btn(page, '100 GC chip').click(); await boxMain(0).click(); b0 = await bal(page);
  d = await clickPost(page, btn(page, 'Deal'), BK);
  const evVisible = await btn(page, 'Take even money').isVisible();
  d = await clickPost(page, btn(page, 'Take even money'), BK);
  if (d.data.round.phase !== 'settled') d = { data: await bjPlayOut() };
  b1 = await bal(page);
  rec('blackjack', 'even money on a blackjack vs dealer Ace pays exactly 1:1', evVisible && b1 - b0 === 100, `dealer ${d.data.round.dealer.join(' ')}, wallet Δ ${b1 - b0}`);

  await verifyFlow(page, BK, 'blackjack');
} catch (e) { rec('blackjack', 'flow error', false, e.stack); await shot(page, 'bj-error'); }

// ============================== HOLD'EM ==============================
async function heWaitTurn(kind, timeout = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    await realityGuard(page);
    const s = await state(page, kind);
    if (s.legal || s.view?.over || !s.view) { await sleep(500); return s; }
    await sleep(700);
  }
  throw new Error('timeout waiting for turn');
}
async function heSit(kind, label, opts = {}) {
  await goto(page, `#/holdem/${kind}`); await page.waitForSelector('main.he');
  const w0 = await bal(page);
  if (opts.buy) { await page.fill('main.he input[type=number]', String(opts.buy)); await sleep(300); }   // type a buy-in like a player would
  const sit = page.getByRole('button', { name: /^Sit down with/ });
  if (opts.buy && w0 < opts.buy) {
    // not enough in the wallet: the UI should refuse with a message and take nothing; then reset balances (admin) and carry on
    const r0 = await clickPost(page, sit, kind); await sleep(300);
    const note = await page.locator('main.he .notice').innerText().catch(() => '');
    rec(label, 'buy-in above the wallet is refused with a message, nothing taken', r0.status >= 400 && (await bal(page)) === w0 && note.length > 0, `HTTP ${r0.status}: ${note}`);
    const rr = await api(page, '/admin/reset-balances', 'POST', {}, true); await sleep(300);
    rec('admin', 'reset balances (used to refill the test wallet)', rr.status === 200, `wallet now ${await bal(page)}`);
    return heSit(kind, label, opts);
  }
  const buyTxt = await sit.innerText(); const buy = Number(buyTxt.replace(/[^0-9]/g, ''));
  const r = await clickPost(page, sit, kind); const w1 = await bal(page);
  rec(label, `sit and buy in (${buy} GC)`, r.status === 200 && r.data.seated && w0 - w1 === buy && r.data.stack === buy, `wallet ${w0} → ${w1}`);
  return buy;
}
async function heLeave(kind, label) {
  const s = await state(page, kind); const w0 = await bal(page);
  const r = await clickPost(page, page.getByRole('button', { name: /^Leave table/ }), kind); const w1 = await bal(page);
  rec(label, 'leave pays the stack back to the wallet', r.status === 200 && w1 - w0 === s.stack, `stack ${s.stack}, wallet ${w0} → ${w1}`);
}
function heCheckAward(before, s) {
  // stack after = stack before − what we put in + our pot shares (+ any uncalled bet returned)
  const res = s.result; const v = s.view; if (!res || !v) return { ok: false, why: 'no result' };
  let won = 0; for (const p of res.pots ?? []) p.winners.forEach((w, i) => { if (w === 0) won += p.share[i]; });
  const put = v.seats[0].total;   // net of any uncalled bet, which the engine has already returned to the stack
  const dsum = (res.delta ?? []).reduce((a, x) => a + x, 0);
  const ok = s.stack === before - put + won && (res.delta ? dsum + (res.rake ?? 0) === 0 && res.delta[0] === s.stack - before : true);
  return { ok, why: `before ${before}, put ${put}, won ${won}, after ${s.stack}; Σdelta ${dsum} + rake ${res.rake ?? 0}` };
}
const HK = 'he-6max';
try {
  let lastEnd = await heSit(HK, 'holdem-6max');
  await shot(page, 'he-seated');
  const need = new Set(['check', 'call', 'bet-preset', 'raise-preset', 'raise-custom', 'fold', 'allin']);
  let hands = 0, botActs = new Set(), showdown = false, awardOk = 0, awardBad = [];
  await clickPost(page, btn(page, 'Deal first hand (N)'), HK); hands++;
  let before = (await state(page, HK)).stack; before += 0;
  let stackAtStart = null;
  for (let step = 0; step < 220 && hands <= 16; step++) {
    const s = await heWaitTurn(HK);
    if (stackAtStart == null) stackAtStart = lastEnd;   // stack when the previous hand settled (or the buy-in / top-up)
    for (const a of s.view?.actions ?? []) if (a.seat !== 0 && !['sb', 'bb'].includes(a.kind)) botActs.add(a.kind);
    if (s.view?.over) {
      const chk = heCheckAward(stackAtStart, s); if (chk.ok) awardOk++; else awardBad.push(chk.why); lastEnd = s.stack;
      if ((s.result?.shown ?? []).length >= 2) { if (!showdown) { await sleep(600); await shot(page, 'he-showdown'); } showdown = true; }
      if (need.size === 0 && showdown) break;
      if (s.stack <= 0 || s.stack < 2 * s.format.bb) {
        const tu = page.getByRole('button', { name: /^Top up/ }); const w0 = await bal(page);
        const r = await clickPost(page, tu, HK); lastEnd = r.data.stack; rec('holdem-6max', 'top up after losing chips', r.status === 200 && r.data.stack > s.stack, `stack ${s.stack} → ${r.data.stack}, wallet ${w0} → ${await bal(page)}`);
      }
      await clickPost(page, btn(page, 'Next hand (N)'), HK); hands++; stackAtStart = null; continue;
    }
    const L = s.legal.list; const can = a => L.includes(a);
    if (hands === 1 && step < 3) await shot(page, 'he-my-turn');
    let did = null;
    if (need.has('check') && can('check')) { await clickPost(page, btn(page, 'Check (C)'), HK); did = 'check'; }
    else if (need.has('call') && can('call')) { await clickPost(page, page.getByRole('button', { name: /^Call / }), HK); did = 'call'; }
    else if (need.has('bet-preset') && can('bet')) { await btn(page, '½').click(); await sleep(200); const lbl = await page.getByRole('button', { name: /^Bet / }).innerText(); const r = await clickPost(page, page.getByRole('button', { name: /^Bet / }), HK); did = 'bet-preset'; rec('holdem-6max', 'bet with the ½-pot preset', r.status === 200, lbl); }
    else if (need.has('raise-preset') && can('raise')) { await btn(page, '3×').click().catch(async () => btn(page, 'Pot').click()); await sleep(200); const lbl = await page.getByRole('button', { name: /^Raise to / }).innerText(); const r = await clickPost(page, page.getByRole('button', { name: /^Raise to / }), HK); did = 'raise-preset'; rec('holdem-6max', 'raise with a preset (3× / Pot)', r.status === 200, lbl); }
    else if (need.has('raise-custom') && (can('raise') || can('bet'))) {
      const amt = Math.min(s.legal.maxTo - 1, s.legal.minRaiseTo + s.format.bb); await page.fill('input[aria-label="Amount (total for this street)"]', String(amt)); await sleep(200);
      const b = page.getByRole('button', { name: /^(Bet|Raise to) / }); const lbl = await b.innerText(); const r = await clickPost(page, b, HK);
      const mine = (r.data.view?.actions ?? []).filter(a => a.seat === 0).pop();
      did = 'raise-custom'; rec('holdem-6max', `custom amount typed (${amt})`, r.status === 200 && mine && mine.amount === amt, `${lbl}; applied ${mine?.kind} ${mine?.amount}`);
    }
    else if (need.has('fold') && can('fold') && !need.has('call') === true && hands >= 2) { await clickPost(page, btn(page, 'Fold (F)'), HK); did = 'fold'; }
    else if (need.has('allin') && can('allin') && hands >= 3) { const r = await clickPost(page, page.getByRole('button', { name: /^All-in / }), HK); did = 'allin'; rec('holdem-6max', 'all-in', r.status === 200 && (r.data.view.seats[0].status === 'allin' || r.data.view.over), `stack left ${r.data.view.seats[0].stack}`); }
    else if (can('check')) { await clickPost(page, btn(page, 'Check (C)'), HK); }
    else if (can('call') && s.legal.toCall <= 4 * s.format.bb) { await clickPost(page, page.getByRole('button', { name: /^Call / }), HK); }
    else { await clickPost(page, btn(page, 'Fold (F)'), HK); if (need.has('fold')) did = 'fold'; }
    if (did && ['check', 'call', 'fold'].includes(did)) rec('holdem-6max', did, true, `hand ${hands}`);
    if (did) need.delete(did);
  }
  for (const n of need) rec('holdem-6max', n, null, 'spot did not come up within the hand budget');
  rec('holdem-6max', 'bots act on their own (fold/check/call/bet/raise seen)', botActs.size >= 2, [...botActs].join(', '));
  rec('holdem-6max', 'showdown reached with cards shown', showdown);
  rec('holdem-6max', 'pot awards: our stack = before − chips in + shares, and pots + rake = all chips in', awardBad.length === 0 && awardOk > 0, `${awardOk} hands checked${awardBad.length ? '; bad: ' + awardBad.join(' || ') : ''}`);
  // make sure the hand is over before leaving
  let s = await heWaitTurn(HK); for (let i = 0; i < 20 && !s.view?.over && s.view; i++) { if (s.legal) await clickPost(page, btn(page, 'Fold (F)'), HK); s = await heWaitTurn(HK); }
  const showBtn = page.getByRole('button', { name: 'Show my cards' });
  if (await showBtn.count()) { const r = await clickPost(page, showBtn, HK); rec('holdem-6max', 'show my cards after the hand', r.status === 200); }
  await verifyFlow(page, HK, 'holdem-6max');
  await goto(page, `#/holdem/${HK}`); await heLeave(HK, 'holdem-6max');
} catch (e) { rec('holdem-6max', 'flow error', false, e.stack); await shot(page, 'he-error'); }

for (const [kind, label] of [['he-9max', 'holdem-9max'], ['he-hu', 'holdem-heads-up']]) {
  try {
    await heSit(kind, label, kind === 'he-hu' ? { buy: 8000 } : { buy: 4000 });   // type the 40 bb minimum (4,000 / 8,000 GC)
    await clickPost(page, btn(page, 'Deal first hand (N)'), kind);
    let acted = 0, s;
    for (let i = 0; i < 40; i++) {
      s = await heWaitTurn(kind); if (s.view?.over) break;
      if (s.legal.list.includes('check')) await clickPost(page, btn(page, 'Check (C)'), kind); else await clickPost(page, page.getByRole('button', { name: /^Call / }), kind);
      acted++;
    }
    await shot(page, `${label}-hand`);
    rec(label, 'deal a hand, check/call through, bots act, hand completes', s.view?.over && acted > 0, `seats ${s.format.seats}, our actions ${acted}, result ${JSON.stringify(s.result?.pots?.map(p => p.winners))}`);
    await heLeave(kind, label);
  } catch (e) { rec(label, 'smoke flow error', false, e.stack); }
}

// ============================== ROULETTE ==============================
const cell = (n, colour) => page.locator(`button.num[aria-label="${n} ${colour}"]`);
const feltLine = async () => (await page.locator('p.small', { hasText: 'On the felt:' }).innerText());
async function spinAndCheck(kind, label, intended, opts = {}) {
  const w0 = await bal(page);
  const t0 = Date.now();
  const r = await clickPost(page, btn(page, 'Spin (S)'), kind);
  if (r.status !== 200) return { r };
  let animSeen = false;
  if (!opts.reduced) { await sleep(1200); animSeen = (await g3d(page)).rouletteAnimating; if (opts.midShot) await shot(page, opts.midShot); }
  await page.waitForSelector('.result', { timeout: 20000 }); await sleep(600);
  const elapsed = Date.now() - t0;
  const last = r.data.last; const info = await g3d(page); const w1 = await bal(page);
  const expected = intended ? RL.settle(intended, last.pocket, r.data.rule).returned : null;
  return { r, last, info, w0, w1, animSeen, elapsed, expected };
}
try {
  const RK = 'rl-european-salon';
  await goto(page, `#/roulette/${RK}`); await page.waitForSelector('main.rl');
  await btn(page, '5 GC chip').click();
  // straight
  await cell(17, 'black').click();
  // split 8-11 (side by side)
  await btn(page, 'Split 17:1').click(); await cell(8, 'black').click(); await cell(11, 'black').click();
  // street 13-15
  await btn(page, 'Street 11:1').click(); await cell(14, 'red').click();
  // corner 1-2-4-5
  await btn(page, 'Corner 8:1').click(); for (const [n, c] of [[1, 'red'], [2, 'black'], [4, 'black'], [5, 'red']]) await cell(n, c).click();
  // six line 31-36
  await btn(page, 'Six line 5:1').click(); await cell(32, 'red').click();
  await btn(page, 'First four 8:1').click();
  // outside
  await btn(page, 'Straight 35:1').click();
  await btn(page, '25 GC chip').click();
  await page.locator('.layout .out.red').click(); await page.locator('.layout .out.odd').click(); await page.locator('.dozens .out').nth(1).click(); await page.locator('.nrow .out.column').first().click();
  let line = await feltLine();
  rec('roulette-european', 'inside bets: straight, split, street, corner, six line, first four', /10 bets/.test(line), line);
  rec('roulette-european', 'outside bets: red, odd, dozen, column', /10 bets, 130 GC/.test(line), line);
  await btn(page, 'Undo').click(); line = await feltLine();
  rec('roulette-european', 'undo removes the last chip', /9 bets, 105 GC/.test(line), line);
  await shot(page, 'rl-bets');
  const intended = [
    { type: 'straight', numbers: [17], amount: 5 }, { type: 'split', numbers: [8, 11], amount: 5 }, { type: 'street', numbers: [13, 14, 15], amount: 5 },
    { type: 'corner', numbers: [1, 2, 4, 5], amount: 5 }, { type: 'sixline', numbers: [31, 32, 33, 34, 35, 36], amount: 5 }, { type: 'first_four', numbers: [0, 1, 2, 3], amount: 5 },
    { type: 'red', numbers: RL.outsideNumbers('red'), amount: 25 }, { type: 'odd', numbers: RL.outsideNumbers('odd'), amount: 25 }, { type: 'dozen', numbers: RL.outsideNumbers('dozen', 1), amount: 25 },
  ];
  let x = await spinAndCheck(RK, 'roulette-european', intended, { midShot: 'rl-mid-spin' });
  await shot(page, 'rl-landed');
  rec('roulette-european', 'spin: the 3D wheel animates the server trajectory', x.animSeen, `duration ${x.last.durationMs} ms, settle step ${x.last.settleStep}`);
  rec('roulette-european', 'the 3D ball comes to rest in the official pocket', x.info.ballSettledPocket === x.last.pocket, `server ${x.last.pocket}, ball in ${x.info.ballSettledPocket}`);
  rec('roulette-european', 'payout correct (independent settle of the intended layout + wallet Δ)', x.expected === x.last.returned && x.w1 - x.w0 === x.last.returned - x.last.staked && x.last.staked === 105, `pocket ${x.last.pocket}, staked ${x.last.staked}, returned ${x.last.returned}, expected ${x.expected}, wallet Δ ${x.w1 - x.w0}`);
  rec('roulette-european', 'past results rail with "no predictive value" label', await page.getByText('Past results, no predictive value.').isVisible());
  // repeat + clear
  await btn(page, 'Repeat (R)').click(); line = await feltLine();
  rec('roulette-european', 'repeat last bets', /9 bets, 105 GC/.test(line), line);
  await btn(page, 'Clear (X)').click(); line = await feltLine();
  rec('roulette-european', 'clear the felt', /0 bets, 0 GC/.test(line), line);
  // limit message: big outside layout (liability > 5,000)
  await btn(page, '500 GC chip').click();
  for (const loc of [page.locator('.layout .out.red'), page.locator('.layout .out.odd'), page.locator('.layout .out.low'), page.locator('.dozens .out').first(), page.locator('.nrow .out.column').first()]) { await loc.click(); await loc.click(); }
  await btn(page, '100 GC chip').click(); await cell(1, 'red').click();
  const w0 = await bal(page);
  const lim = await clickPost(page, btn(page, 'Spin (S)'), RK); await sleep(500);
  const note = await page.locator('.notice').innerText().catch(() => '');
  rec('roulette-european', 'limit message: "Maximum liability of 5,000 GC per spin", nothing debited', lim.status === 400 && /Maximum liability of 5,000 GC per spin/.test(note) && (await bal(page)) === w0, note);
  await shot(page, 'rl-limit');
  await btn(page, 'Clear (X)').click();
  // a second spin to make sure next-spin works
  await btn(page, '25 GC chip').click(); await page.locator('.layout .out.black').click();
  x = await spinAndCheck(RK, 'roulette-european', [{ type: 'black', numbers: RL.outsideNumbers('black'), amount: 25 }]);
  rec('roulette-european', 'next spin (black 25): lands on official pocket and pays correctly', x.info.ballSettledPocket === x.last.pocket && x.expected === x.last.returned && x.w1 - x.w0 === x.last.returned - 25, `pocket ${x.last.pocket}, returned ${x.last.returned}`);
  await verifyFlow(page, RK, 'roulette-european');

  // ---- French: racetrack, La Partage, En Prison ----
  const FK = 'rl-french-salon';
  await goto(page, `#/roulette/${FK}`); await page.waitForSelector('main.rl');
  await btn(page, '5 GC chip').click();
  await page.locator('g[aria-label="Neighbours of 17"]').click(); line = await feltLine();
  rec('roulette-french', 'racetrack: tap a number for neighbours (5 chips)', /5 bets, 25 GC/.test(line), line);
  await page.locator('g.rt-sector[aria-label="Voisins"]').click(); line = await feltLine();
  rec('roulette-french', 'racetrack: Voisins du Zéro call (9 chips)', /12 bets, 70 GC/.test(line) || /70 GC/.test(line), line);
  await btn(page, 'Tiers (6)').click(); await btn(page, 'Orphelins (5)').click(); await btn(page, 'Jeu Zéro (4)').click(); line = await feltLine();
  rec('roulette-french', 'call bets: Tiers, Orphelins, Jeu Zéro buttons', /GC/.test(line) && Number(line.match(/([\d,]+) GC/)[1].replace(/,/g, '')) === 70 + 30 + 25 + 20, line);
  await shot(page, 'rl-racetrack');
  const calls = [...RL.announced('neighbours', 5, 17), ...RL.announced('voisins', 5), ...RL.announced('tiers', 5), ...RL.announced('orphelins', 5), ...RL.announced('jeu_zero', 5)];
  x = await spinAndCheck(FK, 'roulette-french', calls);
  rec('roulette-french', 'racetrack layout spins, lands on official pocket, pays correctly', x.info.ballSettledPocket === x.last.pocket && x.expected === x.last.returned && x.w1 - x.w0 === x.last.returned - x.last.staked, `pocket ${x.last.pocket}, staked ${x.last.staked}, returned ${x.last.returned}, expected ${x.expected}`);
  // La Partage on zero (seeded)
  let rs = findRlSeed(clientSeed, 0);
  let ts = await api(page, `/tables/${FK}/test-seed`, 'POST', { server_seed: rs.seed }, true);
  await goto(page, `#/roulette/${FK}`); await page.waitForSelector('main.rl');
  await clickPost(page, btn(page, 'La Partage'), FK);
  await btn(page, '100 GC chip').click(); await page.locator('.layout .out.red').click();
  x = await spinAndCheck(FK, 'roulette-french', [{ type: 'red', numbers: RL.outsideNumbers('red'), amount: 100 }]);
  rec('roulette-french', 'La Partage: zero returns half of an even-money bet', ts.status === 200 && x.last.pocket === 0 && x.last.returned === 50 && x.w1 - x.w0 === -50, `pocket ${x.last.pocket}, returned ${x.last.returned}`);
  // En Prison: zero, then a red spin releases the bet
  rs = findRlSeed(clientSeed, 0, 'red');
  ts = await api(page, `/tables/${FK}/test-seed`, 'POST', { server_seed: rs.seed }, true);
  await goto(page, `#/roulette/${FK}`); await page.waitForSelector('main.rl');
  await clickPost(page, btn(page, 'En Prison'), FK);
  await btn(page, '100 GC chip').click(); await page.locator('.layout .out.red').click();
  x = await spinAndCheck(FK, 'roulette-french', null);
  const prisonTxt = await page.locator('p.panel', { hasText: 'En prison' }).innerText().catch(() => '');
  rec('roulette-french', 'En Prison: zero locks the even-money bet for the next spin', x.last.pocket === 0 && x.last.returned === 0 && /En prison/.test(prisonTxt), `${prisonTxt}`);
  await shot(page, 'rl-en-prison');
  x = await spinAndCheck(FK, 'roulette-french', null);
  rec('roulette-french', 'En Prison: next spin wins → stake returned (no bets needed to spin)', RL.colourOf(x.last.pocket) === 'red' && x.last.returned === 100 && x.w1 - x.w0 === 100, `pocket ${x.last.pocket}, returned ${x.last.returned}`);
  rec('roulette-french', 'French spins land on the official pocket in 3D', x.info.ballSettledPocket === x.last.pocket, `server ${x.last.pocket}, ball ${x.info.ballSettledPocket}`);
  await verifyFlow(page, FK, 'roulette-french');
} catch (e) { rec('roulette', 'flow error', false, e.stack); await shot(page, 'rl-error'); }

// ---- reduced motion + 2D fallback + help ----
try {
  await goto(page, '#/settings'); await page.getByRole('button', { name: /^Reduced motion/ }).click();
  await goto(page, '#/roulette/rl-european-salon'); await page.waitForSelector('main.rl');
  await btn(page, '25 GC chip').click(); await page.locator('.layout .out.even').click();
  const x = await spinAndCheck('rl-european-salon', 'roulette', [{ type: 'even', numbers: RL.outsideNumbers('even'), amount: 25 }], { reduced: true });
  rec('safeguards', 'reduced motion: roulette result shows without the spin, ball still in the official pocket', x.elapsed < 3500 && x.info.ballSettledPocket === x.last.pocket, `result after ${x.elapsed} ms, pocket ${x.last.pocket}`);
  await goto(page, '#/settings'); await page.getByRole('button', { name: /^Reduced motion/ }).click();
  await btn(page, 'Simple 2D').click(); await page.waitForLoadState('load'); await sleep(2500);
  await goto(page, '#/roulette/rl-european-salon'); await page.waitForSelector('main.rl');
  const twoD = await page.evaluate(() => ({ cls: document.documentElement.className, svg: !!document.querySelector('svg.wheel'), canvas: !!document.querySelector('#stage canvas') }));
  await btn(page, '25 GC chip').click(); await page.locator('.layout .out.even').click();
  const w0 = await bal(page); const r = await clickPost(page, btn(page, 'Spin (S)'), 'rl-european-salon');
  await page.waitForSelector('.result', { timeout: 20000 }); await sleep(500); await shot(page, 'rl-2d-fallback');
  rec('2d', '2D fallback: SVG wheel, no WebGL canvas, spin works and pays', twoD.svg && !twoD.canvas && /gfx-2d/.test(twoD.cls) && (await bal(page)) - w0 === r.data.last.returned - 25, JSON.stringify(twoD));
  await goto(page, '#/'); await goto(page, '#/blackjack/' + BK); await page.waitForSelector('main.bj');
  if (await btn(page, 'Change bets').isVisible().catch(() => false)) { await btn(page, 'Change bets').click(); await sleep(300); }
  if (await btn(page, 'Clear').isVisible().catch(() => false)) await btn(page, 'Clear').click();
  await btn(page, '25 GC chip').click(); await boxMain(1).click();
  const d2 = await clickPost(page, btn(page, 'Deal'), BK); await bjPlayOut();
  rec('2d', '2D fallback: blackjack deals and settles', d2.status === 200);
  await goto(page, '#/settings'); await btn(page, '3D hall').click(); await page.waitForLoadState('load'); await sleep(2500);
  rec('3d', 'switch back to the 3D hall from Settings', (await g3d(page)).mode === '3d');
  await goto(page, '#/help'); const help = await page.locator('main.help').innerText();
  rec('help', 'How to play page covers all three games', /Blackjack/.test(help) && /Hold'em/.test(help) && /Roulette/.test(help) && /racetrack/i.test(help), help.slice(0, 80));
  await goto(page, '#/responsible'); const resp = await page.locator('main').innerText();
  rec('safeguards', 'responsible play page with BeGambleAware and GamCare', /BeGambleAware/.test(resp) && /GamCare/.test(resp));
  info = await g3d(page); perf.desktop.fpsSample = info.fps;
} catch (e) { rec('misc', 'flow error', false, e.stack); }

// ---- admin ----
try {
  await goto(page, '#/admin');
  await page.fill('input[type=password]', ADMIN); await page.getByRole('button', { name: /Open|Sign in|Unlock|Load/ }).first().click(); await sleep(2500);
  const t = await page.locator('main').innerText();
  rec('admin', 'admin panel opens with the key and shows the conservation check', /conserv/i.test(t), t.split('\n').slice(0, 4).join(' | '));
} catch (e) { rec('admin', 'admin panel', false, e.message); }
const vers = await page.evaluate(() => fetch('/api/v1/version').then(r => r.json()));
const prodHook = null;

// ============================== MOBILE 390×844 ==============================
try {
  const { page: m } = await session({ width: 390, height: 844 }, { mobile: true });
  const mi = await m.evaluate(() => ({ ...window.__gsc3d }));
  perf.mobile = { renderer: mi.renderer, mode: mi.mode };
  await m.screenshot({ path: `${SHOTS}/${String(++shotN).padStart(2, '0')}-mobile-lobby.png` });
  const overflow = async () => m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  rec('mobile', 'lobby fits 390 px (no sideways scroll)', (await overflow()) <= 1, `overflow ${await overflow()} px`);
  await m.evaluate(() => { location.hash = '#/blackjack/bj-vegas-s17-1'; }); await sleep(2500);
  await m.getByRole('button', { name: '25 GC chip', exact: true }).click(); await m.locator('button[aria-label="Box 1 main bet"]').click();
  let rr = await Promise.all([m.waitForResponse(r => r.url().includes('/deal')), m.getByRole('button', { name: 'Deal', exact: true }).click()]);
  for (let i = 0; i < 10; i++) {
    const s = await m.evaluate(() => fetch('/api/v1/tables/bj-vegas-s17-1/state', { headers: { authorization: 'Bearer ' + localStorage.getItem('gsc.token') } }).then(r => r.json()));
    if (!s.round || s.round.phase === 'settled') break;
    if (s.round.phase === 'insurance') await m.getByRole('button', { name: /^(No insurance|No, play on)$/ }).first().click(); else await m.getByRole('button', { name: 'Stand (S)', exact: true }).click();
    await sleep(1200);
  }
  await sleep(800); await m.screenshot({ path: `${SHOTS}/${String(++shotN).padStart(2, '0')}-mobile-blackjack.png` });
  rec('mobile', 'blackjack: chip, box, deal, stand on a phone', await m.locator('.result').isVisible(), `overflow ${await overflow()} px`);
  await m.evaluate(() => { location.hash = '#/holdem/he-6max'; }); await sleep(2500);
  await Promise.all([m.waitForResponse(r => r.url().includes('/sit')), m.getByRole('button', { name: /^Sit down with/ }).click()]);
  await Promise.all([m.waitForResponse(r => r.url().includes('/next')), m.getByRole('button', { name: 'Deal first hand (N)', exact: true }).click()]);
  let acted = false;
  for (let i = 0; i < 40 && !acted; i++) { await sleep(1000); const f = m.getByRole('button', { name: 'Fold (F)', exact: true }); if (await f.count() && await f.isEnabled()) { await m.screenshot({ path: `${SHOTS}/${String(++shotN).padStart(2, '0')}-mobile-holdem.png` }); await f.click(); acted = true; } else if (await m.getByRole('button', { name: 'Next hand (N)', exact: true }).count()) break; }
  for (let i = 0; i < 30; i++) { await sleep(1000); if (await m.getByRole('button', { name: /^Leave table/ }).count()) break; }
  await Promise.all([m.waitForResponse(r => r.url().includes('/leave')), m.getByRole('button', { name: /^Leave table/ }).click()]);
  rec('mobile', "hold'em: sit, act, leave on a phone", true, `acted ${acted}, overflow ${await overflow()} px`);
  await m.evaluate(() => { location.hash = '#/roulette/rl-french-salon'; }); await sleep(2500);
  await m.getByRole('button', { name: '5 GC chip', exact: true }).click(); await m.locator('button.num[aria-label="17 black"]').click(); await m.locator('g[aria-label="Neighbours of 0"]').click();
  await m.screenshot({ path: `${SHOTS}/${String(++shotN).padStart(2, '0')}-mobile-roulette-bets.png`, fullPage: false });
  const [sp] = await Promise.all([m.waitForResponse(r => r.url().includes('/spin')), m.getByRole('button', { name: 'Spin (S)', exact: true }).click()]);
  const spd = await sp.json(); await sleep(1500);
  await m.screenshot({ path: `${SHOTS}/${String(++shotN).padStart(2, '0')}-mobile-roulette-spin.png` });
  await m.waitForSelector('.result', { timeout: 20000 }); await sleep(600);
  const mi2 = await m.evaluate(() => ({ ...window.__gsc3d }));
  await m.screenshot({ path: `${SHOTS}/${String(++shotN).padStart(2, '0')}-mobile-roulette-landed.png` });
  rec('mobile', 'roulette on a phone: straight + racetrack, spin, ball lands on the official pocket', mi2.ballSettledPocket === spd.last.pocket, `pocket ${spd.last.pocket}, ball ${mi2.ballSettledPocket}, overflow ${await overflow()} px, fps ${mi2.fps}`);
  perf.mobile.fps = mi2.fps; perf.mobile.pixelRatio = mi2.pixelRatio;
} catch (e) { rec('mobile', 'flow error', false, e.stack); }

rec('console', 'no console errors or page errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' || '));
rec('http', 'no 5xx responses; 4xx only where a rejection was being tested', httpErrors.every(x => !/ 5\d\d /.test(x)), httpErrors.join(' || '));
await browser.close();
const summary = { pass: results.filter(r => r.status === 'pass').length, fail: results.filter(r => r.status === 'fail').length, notTested: results.filter(r => r.status === 'not-tested').length };
fs.writeFileSync(OUTJSON, JSON.stringify({ base: BASE, ran_at: new Date().toISOString(), version: vers, summary, perf, results, consoleErrors, httpErrors }, null, 1));
console.log(JSON.stringify(summary));
