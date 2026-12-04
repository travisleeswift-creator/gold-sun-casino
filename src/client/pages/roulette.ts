import { html } from 'htm/preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, fmt } from '../api.ts';
import { FairBar, useKeys, reducedMotion } from '../ui.ts';
import { verifyLast, rotate } from './common.ts';
import { setStage, setRail, is3d, sfx } from '../gfx.ts';
import { WHEEL_ORDER, colourOf, insideType, outsideNumbers, announced, type RBet, type BetType, PAYS } from '../../shared/roulette.ts';

const STEP = 360 / 37;
type Mode = 'straight' | 'split' | 'street' | 'corner' | 'sixline';
const MODES: [Mode, string][] = [['straight', 'Straight 35:1'], ['split', 'Split 17:1'], ['street', 'Street 11:1'], ['corner', 'Corner 8:1'], ['sixline', 'Six line 5:1']];

function Wheel({ angle, ms, spinning, pocket }: { angle: number; ms: number; spinning: boolean; pocket: number | null }) {
  return html`<div class="wheelwrap"><svg viewBox="0 0 300 300" class="wheel" role="img" aria-label=${pocket == null ? 'Roulette wheel' : `Ball in pocket ${pocket}`}>
    <defs>
      <pattern id="hR" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#8e1f33"/><line x1="0" y1="0" x2="0" y2="6" stroke="#c4475c" stroke-width="2"/></pattern>
      <pattern id="hG" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="6" height="6" fill="#0E5A3A"/><line x1="0" y1="0" x2="0" y2="6" stroke="#2f8c63" stroke-width="2"/></pattern>
    </defs>
    <circle cx="150" cy="150" r="148" fill="#6b4a2a" />
    <g style=${{ transform: `rotate(${angle}deg)`, transformOrigin: '150px 150px', transition: ms ? `transform ${ms}ms cubic-bezier(.12,.6,.18,1)` : 'none' }}>
      ${WHEEL_ORDER.map((n, i) => {
        const a0 = (i - 0.5) * STEP - 90, a1 = (i + 0.5) * STEP - 90, r = 138, ri = 70;
        const p = (a: number, rr: number) => `${150 + rr * Math.cos(a * Math.PI / 180)},${150 + rr * Math.sin(a * Math.PI / 180)}`;
        const c = colourOf(n); const fill = c === 'red' ? 'url(#hR)' : c === 'green' ? 'url(#hG)' : '#111a2e';
        const tm = (i * STEP - 90) * Math.PI / 180;
        return html`<g><path d=${`M${p(a0, ri)} L${p(a0, r)} A${r},${r} 0 0 1 ${p(a1, r)} L${p(a1, ri)} A${ri},${ri} 0 0 0 ${p(a0, ri)}Z`} fill=${fill} stroke="#F2A33A" stroke-width="0.6" />
          <text x=${150 + 122 * Math.cos(tm)} y=${150 + 122 * Math.sin(tm)} fill="#F4EFE4" font-size="9" font-weight="700" text-anchor="middle" dominant-baseline="middle" transform=${`rotate(${i * STEP} ${150 + 122 * Math.cos(tm)} ${150 + 122 * Math.sin(tm)})`}>${n}</text>
          <text x=${150 + 100 * Math.cos(tm)} y=${150 + 100 * Math.sin(tm)} fill="#F4EFE4" font-size="6" text-anchor="middle" dominant-baseline="middle">${c === 'red' ? 'R' : c === 'black' ? 'B' : 'Z'}</text></g>`;
      })}
      <circle cx="150" cy="150" r="68" fill="#2a1d12" stroke="#F2A33A" stroke-width="2" /><circle cx="150" cy="150" r="14" fill="#F2A33A" />
    </g>
    <polygon points="150,4 143,-6 157,-6" fill="#3DE0FF" transform="translate(0,10)" />
    ${!spinning && pocket != null && html`<circle cx="150" cy="22" r="6" fill="#fff" stroke="#0B1220" />`}
    ${spinning && html`<circle class="ball-orbit" cx="150" cy="16" r="6" fill="#fff" />`}
  </svg></div>`;
}

/** French racetrack: the wheel's numbers round a stadium oval. Tap a number for it and two neighbours each side,
 *  or tap a sector for the call bet. (Look adapted from the Gemini prototype's RouletteHud.) */
const TIERS = new Set([27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33]);
const ORPH = new Set([1, 20, 14, 31, 9, 17, 34, 6]);
function Racetrack({ onNumber, onCall }: { onNumber: (n: number) => void; onCall: (c: string) => void }) {
  const W = 640, H = 170, r = 70, L = W - 2 * r - 20, cx0 = 10 + r, cy = H / 2;
  const P = 2 * L + 2 * Math.PI * r;
  // start at the left end of the top straight and run clockwise; 5 sits near the right, 0 on the far left like a real track
  const pt = (s: number) => {
    s = ((s % P) + P) % P;
    if (s < L) return [cx0 + s, cy - r];
    s -= L; if (s < Math.PI * r) { const a = -Math.PI / 2 + s / r; return [cx0 + L + r * Math.cos(a), cy + r * Math.sin(a)]; }
    s -= Math.PI * r; if (s < L) return [cx0 + L - s, cy + r];
    s -= L; const a = Math.PI / 2 + s / r; return [cx0 + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const start = WHEEL_ORDER.indexOf(10);
  const order = Array.from({ length: 37 }, (_, i) => WHEEL_ORDER[(start + i) % 37]);
  const sector = (x: number, w: number, label: string, call: string) => html`<g class="rt-sector" role="button" tabindex="0" aria-label=${label} onClick=${() => onCall(call)} onKeyDown=${(e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && onCall(call)}>
      <rect x=${x} y=${cy - r + 26} width=${w} height=${2 * r - 52} rx="10" /><text x=${x + w / 2} y=${cy + 5} text-anchor="middle">${label}</text></g>`;
  return html`<svg class="racetrack-svg" viewBox=${`0 0 ${W} ${H}`} role="group" aria-label="Racetrack">
    <rect x="8" y=${cy - r - 18} width=${W - 16} height=${2 * r + 36} rx=${r + 18} class="rt-rim" />
    ${sector(cx0 + 4, L * 0.30, 'Tiers', 'tiers')}${sector(cx0 + 4 + L * 0.31, L * 0.24, 'Orphelins', 'orphelins')}${sector(cx0 + 4 + L * 0.56, L * 0.27, 'Voisins', 'voisins')}${sector(cx0 + 4 + L * 0.84, L * 0.16, 'Zéro', 'jeu_zero')}
    ${order.map((n, i) => { const [x, y] = pt((i + 0.5) * P / 37); const c = colourOf(n);
      return html`<g class=${'rt-num ' + c} role="button" tabindex="0" aria-label=${`Neighbours of ${n}`} onClick=${() => onNumber(n)} onKeyDown=${(e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && onNumber(n)}>
        <circle cx=${x} cy=${y} r="15" /><text x=${x} y=${y + 4} text-anchor="middle">${n}</text></g>`; })}
  </svg>`;
}

export function RoulettePage({ kind, onMoney }: { kind: string; onMoney: () => void }) {
  const [st, setSt] = useState<any>(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const [bets, setBets] = useState<RBet[]>([]), [lastBets, setLastBets] = useState<RBet[]>([]);
  const [mode, setMode] = useState<Mode>('straight'), [sel, setSel] = useState<number[]>([]), [lastTap, setLastTap] = useState<number>(0);
  const [chip, setChip] = useState(0), [angle, setAngle] = useState(0), [ms, setMs] = useState(0), [spinning, setSpinning] = useState(false);
  const [shownPocket, setShownPocket] = useState<number | null>(null), [showResult, setShowResult] = useState(true), [expand, setExpand] = useState(false);
  const angleRef = useRef(0);
  const keyRef = useRef<Record<string, () => void>>({});
  useKeys({ ' ': () => keyRef.current.spin?.(), s: () => keyRef.current.spin?.(), x: () => keyRef.current.clear?.(), r: () => keyRef.current.repeat?.() }, []);
  useEffect(() => { api(`/tables/${kind}/state`).then(r => { setSt(r); setChip(r.limits.insideMin === 1 ? 5 : 50); if (r.last) { setStage({ rl: { frames: null, startedAt: null, pocket: r.last.pocket } }); setShownPocket(r.last.pocket); const a = -WHEEL_ORDER.indexOf(r.last.pocket) * STEP; angleRef.current = a; setAngle(a); } }).catch(e => setMsg(e.reason)); }, [kind]);
  if (!st) return html`<main class="page"><p>${msg || 'Opening the table…'}</p></main>`;
  const t = st.table, lim = st.limits, french = t.wheel === 'french';
  const chips = lim.insideMin === 1 ? [1, 5, 25, 100, 500] : [10, 50, 100, 500, 1000, 5000];
  const place = (type: BetType, numbers: number[], amount = chip) => {
    if (spinning) return;
    sfx.chip();
    setBets(b => { const k = type + numbers.join('-'); const i = b.findIndex(x => x.type + x.numbers.join('-') === k); if (i >= 0) { const n = [...b]; n[i] = { ...n[i], amount: n[i].amount + amount }; return n; } return [...b, { type, numbers, amount }]; });
  };
  const tap = (n: number) => {
    setLastTap(n); setMsg('');
    if (mode === 'straight' || n === 0 && mode !== 'split') return place('straight', [n]);
    if (mode === 'street') { const r = Math.floor((n - 1) / 3); return place('street', [1, 2, 3].map(x => x + 3 * r)); }
    if (mode === 'sixline') { let r = Math.floor((n - 1) / 3); if (r > 10) r = 10; return place('sixline', [1, 2, 3, 4, 5, 6].map(x => x + 3 * r)); }
    const next = sel.includes(n) ? sel.filter(x => x !== n) : [...sel, n];
    const need = mode === 'split' ? 2 : 4;
    if (next.length === need) {
      const ty = insideType(next);
      if (ty === mode) { place(mode, [...next].sort((a, b) => a - b)); setSel([]); }
      else { setSel([]); setMsg(mode === 'split' ? 'A split is two numbers side by side.' : 'A corner is four numbers in a square.'); }
    } else setSel(next);
  };
  const total = bets.reduce((a, b) => a + b.amount, 0);
  const spin = async (use = bets) => {
    if (busy || spinning) return;
    if (!use.length && !st.prison.length) { setMsg('Place a bet first.'); return; }
    setBusy(true); setMsg(''); setShowResult(false);
    try {
      const r = await api(`/tables/${kind}/spin`, { body: { bets: use } });
      setLastBets(use); setBets([]);
      const idx = WHEEL_ORDER.indexOf(r.last.pocket);
      const dur = reducedMotion() ? 0 : r.last.durationMs;
      // 3D: play back the server's integrator trajectory; it ends with the ball in r.last.pocket
      if (is3d()) { window.scrollTo({ top: 0, behavior: dur ? 'smooth' : 'auto' }); setRail('roulette_dolly'); setStage({ rl: { frames: r.last.anim?.frames ?? null, events: r.last.anim?.events ?? [], startedAt: performance.now(), pocket: r.last.pocket } }); }
      sfx.drop();
      const base = Math.floor(angleRef.current / 360) * 360 - 360 * (dur ? 5 : 0);
      const target = base - idx * STEP;
      setSpinning(dur > 0); setMs(dur); angleRef.current = target; setAngle(target); setShownPocket(null);
      setTimeout(() => { setSpinning(false); setShownPocket(r.last.pocket); setSt(r); setShowResult(true); onMoney(); if (r.last.returned > 0) sfx.win(); if (is3d() && location.hash.startsWith('#/roulette')) setTimeout(() => setRail('roulette'), dur ? 1200 : 0); }, dur + 50);
    } catch (e) { setMsg((e as ApiError).reason === 'reality_check' ? 'Play is paused for a reality check.' : (e as ApiError).reason); setShowResult(true); }
    finally { setBusy(false); }
  };
  keyRef.current = { spin: () => spin(), clear: () => setBets([]), repeat: () => { if (lastBets.length) setBets(lastBets); } };
  const cell = (n: number) => { const c = colourOf(n); const amt = bets.filter(b => b.type === 'straight' && b.numbers[0] === n).reduce((a, b) => a + b.amount, 0);
    const cover = bets.some(b => b.numbers.includes(n));
    return html`<button class=${`num ${c}` + (sel.includes(n) ? ' sel' : '') + (cover ? ' cov' : '')} onClick=${() => tap(n)} aria-label=${`${n} ${c}`}>
      <span>${n}</span><small>${c === 'red' ? 'R' : c === 'black' ? 'B' : ''}</small>${amt ? html`<i class="stake">${amt}</i>` : ''}</button>`; };
  const L = french ? { low: 'Manque', even: 'Pair', red: 'Rouge', black: 'Noir', odd: 'Impair', high: 'Passe', d: ['12P', '12M', '12D'], col: 'Colonne' }
    : { low: '1–18', even: 'Even', red: 'Red', black: 'Black', odd: 'Odd', high: '19–36', d: ['1st 12', '2nd 12', '3rd 12'], col: '2:1' };
  const outside = (type: BetType, label: string, idx = 0) => { const nums = outsideNumbers(type, idx); const amt = bets.filter(b => b.type === type && b.numbers.join() === nums.join()).reduce((a, b) => a + b.amount, 0);
    return html`<button class=${'out ' + type} onClick=${() => place(type, nums)}>${label}${type === 'red' ? ' ▨' : ''}${amt ? html` <i class="stake">${amt}</i>` : ''}</button>`; };
  const hist: number[] = st.history ?? [];
  const counts = { red: hist.filter(n => colourOf(n) === 'red').length, black: hist.filter(n => colourOf(n) === 'black').length, zero: hist.filter(n => n === 0).length, odd: hist.filter(n => n && n % 2).length, even: hist.filter(n => n && n % 2 === 0).length };
  return html`<main class="table rl">
    <div class="tablehead"><a class="btn ghost" href="#/">← Lobby</a><h1>Roulette</h1><span class="small">${t.label}</span></div>
    ${is3d() && html`<div class="stage-window" aria-hidden="true"></div>`}
    <div class="rlgrid">
      <div>
        ${is3d() ? html`<p class="wheel-status" role="status">${spinning ? 'No more bets. The ball is spinning…' : shownPocket != null ? `Ball in ${shownPocket}` : 'Place your bets'}</p>`
          : html`<${Wheel} angle=${angle} ms=${ms} spinning=${spinning} pocket=${shownPocket} />`}
        <div class="history"><b>Past results, no predictive value.</b>
          <div class="hrow">${hist.slice(0, expand ? 100 : 16).map(n => html`<span class=${'h ' + colourOf(n)}>${n}<small>${colourOf(n) === 'red' ? 'R' : colourOf(n) === 'black' ? 'B' : ''}</small></span>`)}</div>
          ${hist.length > 16 && html`<button class="btn sm ghost" onClick=${() => setExpand(!expand)}>${expand ? 'Show 16' : 'Show last 100'}</button>`}
          ${hist.length > 0 && html`<p class="small">Last ${hist.length}: red ${counts.red} · black ${counts.black} · zero ${counts.zero} · odd ${counts.odd} · even ${counts.even}</p>`}
        </div>
      </div>
      <div>
        ${french && html`<div class="panel row"><span>Even-money rule on zero:</span>
          <button class=${'btn' + (st.rule === 'en_prison' ? ' on' : '')} disabled=${st.prison.length > 0} onClick=${async () => setSt(await api(`/tables/${kind}/rule`, { body: { rule: 'en_prison' } }))}>En Prison</button>
          <button class=${'btn' + (st.rule === 'la_partage' ? ' on' : '')} disabled=${st.prison.length > 0} onClick=${async () => setSt(await api(`/tables/${kind}/rule`, { body: { rule: 'la_partage' } }))}>La Partage</button></div>`}
        <div class="modes" role="group" aria-label="Bet type">${MODES.map(([m, l]) => html`<button class=${'btn sm' + (mode === m ? ' on' : '')} onClick=${() => { setMode(m); setSel([]); }}>${l}</button>`)}
          <button class="btn sm" onClick=${() => place('first_four', [0, 1, 2, 3])}>First four 8:1</button></div>
        <div class="layout">
          <div class="zero">${cell(0)}</div>
          <div class="nums">${[3, 2, 1].map(r => html`<div class="nrow">${Array.from({ length: 12 }, (_, c) => cell(c * 3 + r))}${outside('column', L.col, r - 1)}</div>`)}</div>
          <div class="dozens">${[0, 1, 2].map(i => outside('dozen', L.d[i], i))}</div>
          <div class="evens">${outside('low', L.low)}${outside('even', L.even)}${outside('red', L.red)}${outside('black', L.black)}${outside('odd', L.odd)}${outside('high', L.high)}</div>
        </div>
        ${french && html`<${Racetrack} onNumber=${(n: number) => { setLastTap(n); announced('neighbours', chip, n).forEach(b => place(b.type, b.numbers, b.amount)); }} onCall=${(k: string) => announced(k, chip).forEach(b => place(b.type, b.numbers, b.amount))} />`}
        ${french && html`<div class="racetrack" role="group" aria-label="Announced bets"><span class="small">Racetrack (1 chip = ${chip}):</span>
          ${[['voisins', 'Voisins du Zéro (9)'], ['tiers', 'Tiers (6)'], ['orphelins', 'Orphelins (5)'], ['jeu_zero', 'Jeu Zéro (4)']].map(([k, l]) => html`<button class="btn sm" onClick=${() => announced(k, chip).forEach(b => place(b.type, b.numbers, b.amount))}>${l}</button>`)}
          <button class="btn sm" onClick=${() => announced('neighbours', chip, lastTap).forEach(b => place(b.type, b.numbers, b.amount))}>Neighbours of ${lastTap} (5)</button></div>`}
        <div class="actions">
          <div class="chips" role="group" aria-label="Chip value">${chips.map(c => html`<button class=${'chip c' + c + (chip === c ? ' sel' : '')} onClick=${() => setChip(c)} aria-pressed=${chip === c} aria-label=${`${c} GC chip`}>${c >= 1000 ? c / 1000 + 'k' : c}</button>`)}</div>
          <button class="btn gold" disabled=${busy || spinning} onClick=${() => spin()}>Spin (S)</button>
          <button class="btn" disabled=${busy || spinning || !bets.length} onClick=${() => setBets(bets.slice(0, -1))}>Undo</button>
          <button class="btn ghost" disabled=${busy || spinning} onClick=${() => setBets([])}>Clear (X)</button>
          <button class="btn" disabled=${busy || spinning || !lastBets.length} onClick=${() => setBets(lastBets)}>Repeat (R)</button>
        </div>
        <p class="small">On the felt: ${bets.length} bet${bets.length === 1 ? '' : 's'}, ${fmt(total)} GC. Inside ${lim.insideMin}–${fmt(lim.insideMax)} · outside ${lim.outsideMin}–${fmt(lim.outsideMax)} · Maximum liability of ${fmt(lim.maxLiability)} GC per spin.</p>
        ${st.prison.length > 0 && html`<p class="panel">En prison: ${st.prison.map((b: RBet) => `${b.type} ${b.amount} GC`).join(', ')} — rides this spin.</p>`}
        ${msg && html`<p class="notice" role="status">${msg}</p>`}
        ${showResult && st.last && html`<div class="result" role="status"><b>${st.last.pocket} ${colourOf(st.last.pocket) === 'red' ? 'Red (R)' : colourOf(st.last.pocket) === 'black' ? 'Black (B)' : 'Zero'}</b> · staked ${fmt(st.last.staked)} · returned ${fmt(st.last.returned)} GC
          <ul class="lines">${st.last.lines.map((l: any) => html`<li>${l.bet.type} ${l.bet.numbers.length <= 6 ? l.bet.numbers.join('-') : ''} ${l.bet.amount} GC: ${l.note}${l.ret ? ` (+${fmt(l.ret)})` : ''}</li>`)}</ul></div>`}
      </div>
    </div>
    <p class="small">The server runs a seeded fixed-point physics wheel (Q32.32, 120 Hz) to find the pocket before anything moves; the 3D wheel replays that trajectory. Pays: ${Object.entries(PAYS).filter(([k]) => ['straight', 'split', 'street', 'corner', 'sixline', 'column', 'red'].includes(k)).map(([k, v]) => `${k} ${v}:1`).join(' · ')}.</p>
    <${FairBar} fair=${st.fair} busy=${busy || spinning} onVerify=${() => verifyLast(kind)} onRotate=${async () => { await rotate(kind); setMsg('Server seed revealed and a new one committed. "Verify last round" now does a full check.'); setSt(await api(`/tables/${kind}/state`)); }} />
  </main>`;
}
