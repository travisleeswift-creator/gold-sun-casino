import { chromium } from 'playwright-core';
const BASE = process.argv[2] ?? 'http://127.0.0.1:8788';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 860 } });
const errs = []; p.on('console', m => m.type() === 'error' && errs.push(m.text())); p.on('pageerror', e => errs.push(String(e)));
await p.goto(BASE + '/'); await p.waitForTimeout(2500);
await p.screenshot({ path: '/tmp/peek-gate.png' });
await p.fill('input[placeholder=DD]', '15'); await p.fill('input[placeholder=MM]', '06'); await p.fill('input[placeholder=YYYY]', '1985');
await p.click('button:has-text("Continue")'); await p.waitForTimeout(3000);
await p.screenshot({ path: '/tmp/peek-lobby.png' });
for (const h of ['#/blackjack/bj-vegas-s17-1', '#/holdem/he-6max', '#/roulette/rl-french-salon']) { await p.evaluate(h => location.hash = h, h); await p.waitForTimeout(3500); await p.screenshot({ path: `/tmp/peek-${h.split('/')[1]}.png` }); }
console.log(JSON.stringify(await p.evaluate(() => window.__gsc3d)), errs);
await b.close();
