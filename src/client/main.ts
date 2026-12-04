import { html, render } from 'htm/preact';
import { useEffect, useState, useCallback } from 'preact/hooks';
import { api, store, onApiError, ApiError, fmt } from './api.ts';
import { Modal } from './ui.ts';
import { BlackjackPage } from './pages/blackjack.ts';
import { HoldemPage } from './pages/holdem.ts';
import { RoulettePage } from './pages/roulette.ts';
import { VerifyPage } from './pages/verify.ts';
import { AdminPage } from './pages/admin.ts';
import { HelpPage } from './pages/help.ts';
import { bootGfx, setRail, is3d, gfxPref, setGfx, soundOn, setSound, stageInfo } from './gfx.ts';
import './styles.css';

if (localStorage.getItem('gsc.reduceMotion') === '1') document.documentElement.classList.add('reduce-motion');
bootGfx();
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined));

function useHash() {
  const [h, setH] = useState(location.hash || '#/');
  useEffect(() => { const f = () => setH(location.hash || '#/'); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return h;
}
const Strip = () => html`<div class="strip" role="note">PLAY MONEY — NO REAL VALUE · 18+</div>`;

function AgeGate({ onPass }: { onPass: () => void }) {
  const [d, setD] = useState(''), [m, setM] = useState(''), [y, setY] = useState('');
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const blockedUntil = Number(localStorage.getItem('gsc.blockedUntil') ?? 0);
  if (blockedUntil > Date.now()) return html`<main class="gate"><h1>Gold Sun Casino</h1>
    <p>This play-money app is for adults aged 18 and over. Please come back after ${new Date(blockedUntil).toLocaleString('en-GB', { timeZone: 'Europe/London' })} (UK time).</p>
    <p><a href="#/responsible">Responsible play and support links</a></p></main>`;
  const submit = async (e: Event) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const r = await api('/age/verify', { body: { day: Number(d), month: Number(m), year: Number(y), device: store.device } });
      const g = await api('/auth/guest', { body: { age_token: r.token, device: store.device } });
      store.token = g.token; onPass();
    } catch (x) {
      const er = x as ApiError;
      if (er.reason === 'under18' || er.reason === 'blocked') { localStorage.setItem('gsc.blockedUntil', String(er.data.blockedUntil ?? Date.now() + 86400000)); location.reload(); }
      else setMsg(er.reason);
    } finally { setBusy(false); }
  };
  return html`<main class="gate">
    <div class="sun" aria-hidden="true"></div>
    <h1>Gold Sun Casino</h1>
    <p class="lead">Blackjack, Hold'em and roulette for play money only. Chips have no cash value, can't be bought and can't be withdrawn.</p>
    <form onSubmit=${submit} class="dob" aria-label="Date of birth">
      <p>Enter your date of birth to continue. You must be 18 or over.</p>
      <div class="row">
        <label>Day<input inputmode="numeric" maxlength="2" required value=${d} onInput=${(e: any) => setD(e.target.value)} placeholder="DD" /></label>
        <label>Month<input inputmode="numeric" maxlength="2" required value=${m} onInput=${(e: any) => setM(e.target.value)} placeholder="MM" /></label>
        <label>Year<input inputmode="numeric" maxlength="4" required value=${y} onInput=${(e: any) => setY(e.target.value)} placeholder="YYYY" /></label>
      </div>
      ${msg && html`<p class="notice">${msg}</p>`}
      <button class="btn gold big" disabled=${busy}>Continue</button>
      <p class="small">We check your age and don't store your date of birth.</p>
    </form>
    <p><a href="#/help">How to play</a> · <a href="#/responsible">Responsible play</a></p>
  </main>`;
}

function useClock(startIso?: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (!startIso) return '0:00';
  const s = Math.max(0, Math.floor((now - Date.parse(startIso)) / 1000));
  const h = Math.floor(s / 3600), mi = Math.floor((s % 3600) / 60), se = s % 60;
  return h ? `${h}:${String(mi).padStart(2, '0')} h` : `${mi}:${String(se).padStart(2, '0')}`;
}

function RealityModal({ me, onDone }: { me: any; onDone: (brk: boolean) => void }) {
  const mins = Math.floor(me.reality.elapsedMs / 60000);
  const pl = me.session_pl;
  return html`<${Modal} title="Reality check">
    <p>You've been playing for <b>${mins} minutes</b> this session.</p>
    <p>Play-money result this session: <b>${pl >= 0 ? '+' : '−'}${fmt(Math.abs(pl))} GC</b>.</p>
    <p class="small">Play is paused until you choose. Both options are fine.</p>
    <div class="equal">
      <button class="btn" onClick=${() => onDone(false)}>Continue playing</button>
      <button class="btn" onClick=${() => onDone(true)}>Take a break</button>
    </div>
  </${Modal}>`;
}

function Lobby({ me, refresh }: { me: any; refresh: () => void }) {
  const [tables, setTables] = useState<any[]>([]);
  useEffect(() => { api('/lobby/tables').then(r => setTables(r.tables)); }, []);
  const group = (g: string) => tables.filter(t => t.game === g);
  const stake = async () => { await api('/me/house-stake', { method: 'POST' }); refresh(); };
  return html`<main class="lobby">
    ${is3d() && html`<div class="stage-window lobbywin" aria-hidden="true"></div>`}
    <section class="hero"><div class="sun" aria-hidden="true"></div><div><h1>Gold Sun Casino</h1><p>Pick a table. Every result is provably fair: the server commits to its seed before you play, and you can re-check any round in the verifier. New here? Read <a href="#/help">How to play</a>.</p></div></section>
    ${me.house_stake_available && html`<p class="panel">Your bankroll is empty. <button class="btn" onClick=${stake}>Claim house stake (2,500 GC, once a day)</button> It's a free top-up, never a purchase.</p>`}
    <div class="wings">
      <section class="wing w-bj"><h2>North pit · Blackjack</h2>
        ${group('blackjack').map(t => html`<a class=${'tbl' + (t.enabled ? '' : ' off')} href=${t.enabled ? `#/blackjack/${t.kind}` : undefined}><span>${t.label}</span>${!t.enabled && html`<em>closed</em>`}</a>`)}
      </section>
      <section class="wing w-he"><h2>East room · Hold'em vs bots</h2>
        ${group('holdem').map(t => html`<a class=${'tbl' + (t.enabled ? '' : ' off')} href=${t.enabled ? `#/holdem/${t.kind}` : undefined}><span>${t.label}</span>${!t.enabled && html`<em>closed</em>`}</a>`)}
        <p class="small">Eight bot personalities, one engine. Bots only see what you'd see at the table.</p>
      </section>
      <section class="wing w-rl"><h2>West salon · Roulette</h2>
        ${group('roulette').map(t => html`<a class=${'tbl' + (t.enabled ? '' : ' off')} href=${t.enabled ? `#/roulette/${t.kind}` : undefined}><span>${t.label}</span>${!t.enabled && html`<em>closed</em>`}</a>`)}
      </section>
    </div>
  </main>`;
}

function Responsible() {
  return html`<main class="page narrow">
    <h1>Responsible play</h1>
    <p><b>Gold Sun Casino is play money only.</b> Chips (GC) have no cash value. You can't buy them, sell them, win money with them or transfer them. Real-money gambling in the UK is licensed and regulated separately, and this app is not part of it.</p>
    <h2>Tools in this app</h2>
    <ul><li>A session timer that's always on screen.</li><li><a href="#/help">How to play</a>, in plain English, for every game.</li><li>Reality checks at 30, 60, 90 and 120 minutes (you can make the first one 15 minutes in Settings), then every 30 minutes. Play pauses until you answer.</li><li>A free house stake if your bankroll runs out, at most once a day. Never a purchase.</li></ul>
    <h2>If gambling stops being fun</h2>
    <p>These are free, confidential UK services:</p>
    <ul class="links">
      <li><a href="https://www.begambleaware.org/" target="_blank" rel="noopener noreferrer">BeGambleAware</a> — advice, self-assessment and support.</li>
      <li><a href="https://www.gamcare.org.uk/" target="_blank" rel="noopener noreferrer">GamCare</a> — support, information and the National Gambling Helpline.</li>
    </ul>
    <p><a class="btn" href="#/">Back to the lobby</a></p>
  </main>`;
}

function Settings({ me, refresh }: { me: any; refresh: () => void }) {
  const [cs, setCs] = useState(me.client_seed); const [msg, setMsg] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [rm, setRm] = useState(document.documentElement.classList.contains('reduce-motion'));
  const [snd, setSnd] = useState(soundOn());
  useEffect(() => { api('/me/ledger?limit=50').then(r => setRows(r.rows)); }, []);
  const save = async () => { try { await api('/me', { method: 'PATCH', body: { client_seed: cs } }); setMsg('Saved. Your next round uses a fresh server seed with this client seed.'); refresh(); } catch (e) { setMsg((e as ApiError).reason); } };
  const interval = async (n: number) => { await api('/me', { method: 'PATCH', body: { reality_first_min: n } }); refresh(); };
  const toggleRM = () => { const v = !rm; setRm(v); document.documentElement.classList.toggle('reduce-motion', v); localStorage.setItem('gsc.reduceMotion', v ? '1' : '0'); };
  return html`<main class="page narrow">
    <h1>Settings</h1>
    <section class="panel"><h2>Client seed</h2><p class="small">Your seed is mixed into every result. Change it any time (3–64 characters). It applies at the next clean boundary (end of shoe, hand or spin).</p>
      <div class="row"><input value=${cs} maxlength="64" onInput=${(e: any) => setCs(e.target.value)} aria-label="Client seed" /><button class="btn" onClick=${save}>Save</button></div>${msg && html`<p class="small">${msg}</p>`}</section>
    <section class="panel"><h2>Reality check</h2><p class="small">First check after:</p>
      <div class="equal"><button class=${'btn' + (me.reality_first_min === 15 ? ' on' : '')} onClick=${() => interval(15)}>15 minutes</button><button class=${'btn' + (me.reality_first_min === 30 ? ' on' : '')} onClick=${() => interval(30)}>30 minutes</button></div></section>
    <section class="panel"><h2>Motion</h2><button class=${'btn' + (rm ? ' on' : '')} onClick=${toggleRM}>Reduced motion: ${rm ? 'on' : 'off'}</button><p class="small">Reduced motion cuts the camera between rooms and shows the roulette result without the spin.</p></section>
    <section class="panel"><h2>Graphics</h2><div class="equal"><button class=${'btn' + (gfxPref() === '3d' ? ' on' : '')} onClick=${() => setGfx('3d')}>3D hall</button><button class=${'btn' + (gfxPref() === '2d' ? ' on' : '')} onClick=${() => setGfx('2d')}>Simple 2D</button></div>
      <p class="small">Now showing: ${is3d() ? `3D (${stageInfo.software ? 'software rendering, reduced quality' : 'GPU'})` : '2D'}. Choose 2D on older or slower phones. Every game plays the same either way.</p></section>
    <section class="panel"><h2>Sound</h2><button class=${'btn' + (snd ? ' on' : '')} onClick=${() => { setSound(!snd); setSnd(!snd); }}>Sound: ${snd ? 'on' : 'off'}</button><p class="small">On iPhone, sound follows the silent switch and mixes with your own music.</p></section>
    <section class="panel"><h2>Your ledger (last 50)</h2>
      <table class="ledger"><thead><tr><th>Time (UK)</th><th>Type</th><th>Table</th><th>GC</th><th>Wallet after</th></tr></thead>
      <tbody>${rows.map(r => { const into = String(r.to_acct).startsWith('wallet:') || String(r.to_acct).startsWith('escrow:'); return html`<tr><td>${new Date(r.ts).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</td><td>${r.type}</td><td>${r.table_id ?? ''}</td><td class=${into ? 'pos' : 'neg'}>${into ? '+' : '−'}${fmt(r.amount)}</td><td>${r.balance_after == null ? '' : fmt(r.balance_after)}</td></tr>`; })}</tbody></table></section>
  </main>`;
}

function App() {
  const hash = useHash();
  const [me, setMe] = useState<any>(null);
  const [state, setState] = useState<'loading' | 'gate' | 'in'>('loading');
  const [reality, setReality] = useState(false);
  const [snd, setSnd] = useState(soundOn());
  const refresh = useCallback(async () => {
    if (!store.token) { setState('gate'); return; }
    try { const m = await api('/me'); setMe(m); setState('in'); if (m.reality.due) setReality(true); }
    catch (e) { if ((e as ApiError).status === 401) { store.token = null; setState('gate'); } }
  }, []);
  useEffect(() => { refresh(); const t = setInterval(refresh, 30000); return () => clearInterval(t); }, []);
  useEffect(() => { onApiError(e => { if (e.reason === 'reality_check') { setReality(true); refresh(); } if (e.status === 401 && !location.hash.startsWith('#/admin')) { store.token = null; setState('gate'); } }); }, []);
  const clock = useClock(me?.session_started_at);
  const route = hash.replace(/^#\/?/, '').split('/');
  useEffect(() => {
    const r = route[0];
    setRail(['help', 'responsible', 'verify', 'admin', 'settings'].includes(r) ? 'off' : state !== 'in' ? 'lobby' : r === 'blackjack' ? 'blackjack' : r === 'holdem' ? 'holdem' : r === 'roulette' ? 'roulette' : r === '' ? 'lobby' : 'off');
  }, [hash, state]);
  if (route[0] === 'help') return html`<${Strip} /><${HelpPage} />`;
  if (route[0] === 'responsible') return html`<${Strip} /><${Responsible} />`;
  if (route[0] === 'admin') return html`<${Strip} /><${AdminPage} />`;
  if (route[0] === 'verify' && state !== 'in') return html`<${Strip} /><${VerifyPage} />`;
  if (state === 'loading') return html`<${Strip} /><main class="gate"><p>Loading…</p></main>`;
  if (state === 'gate') return html`<${Strip} /><${AgeGate} onPass=${refresh} />`;
  const doneReality = async (brk: boolean) => {
    await api('/me/reality-check', { method: 'POST' }); setReality(false);
    if (brk) { for (const e of me.escrow ?? []) await api(`/tables/${e.table}/leave`, { method: 'POST' }).catch(() => undefined); location.hash = '#/'; }
    await refresh();
  };
  let page;
  if (route[0] === 'blackjack') page = html`<${BlackjackPage} kind=${route[1]} onMoney=${refresh} />`;
  else if (route[0] === 'holdem') page = html`<${HoldemPage} kind=${route[1]} onMoney=${refresh} />`;
  else if (route[0] === 'roulette') page = html`<${RoulettePage} kind=${route[1]} onMoney=${refresh} />`;
  else if (route[0] === 'verify') page = html`<${VerifyPage} />`;
  else if (route[0] === 'settings') page = html`<${Settings} me=${me} refresh=${refresh} />`;
  else page = html`<${Lobby} me=${me} refresh=${refresh} />`;
  return html`<${Strip} />
    <header class="top">
      <a class="brand" href="#/"><span class="dot" aria-hidden="true"></span>Gold Sun</a>
      <span class="bal" aria-label="Wallet balance">${fmt(me.balance)} GC</span>
      <span class="timer" aria-label="Session time" title="Session time">⏱ ${clock}</span>
      <nav><a href="#/">Lobby</a><a href="#/help">How to play</a><a href="#/verify">Verifier</a><a href="#/responsible">Responsible play</a><a href="#/settings">Settings</a></nav>
      <button class="btn sm ghost sound" aria-pressed=${snd} onClick=${() => { setSound(!snd); setSnd(!snd); }} title="Sound on or off">${snd ? '🔊' : '🔇'}<span class="sr">Sound ${snd ? 'on' : 'off'}</span></button>
    </header>
    ${page}
    ${reality && me && html`<${RealityModal} me=${me} onDone=${doneReality} />`}
    <footer class="foot">Play money only · 18+ · No purchases · <a href="#/responsible">BeGambleAware & GamCare</a></footer>`;
}
render(html`<${App} />`, document.getElementById('app')!);
