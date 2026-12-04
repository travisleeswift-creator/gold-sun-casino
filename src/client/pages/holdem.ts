import { html } from 'htm/preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, fmt } from '../api.ts';
import { Cards, FairBar, useKeys } from '../ui.ts';
import { verifyLast, rotate } from './common.ts';
import { setStage, is3d, sfx } from '../gfx.ts';

const KIND_TXT: Record<string, string> = { fold: 'folds', check: 'checks', call: 'calls', bet: 'bets', raise: 'raises to', allin: 'all-in', sb: 'small blind', bb: 'big blind' };
const STREETS = ['Preflop', 'Flop', 'Turn', 'River'];

export function HoldemPage({ kind, onMoney }: { kind: string; onMoney: () => void }) {
  const [st, setSt] = useState<any>(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const [buy, setBuy] = useState(0), [amt, setAmt] = useState(0);
  const timer = useRef<number | null>(null);
  const load = () => api(`/tables/${kind}/state`).then(r => { setSt(r); return r; }).catch(e => setMsg(e.reason));
  useEffect(() => { setBuy(0); load(); return () => { if (timer.current) clearTimeout(timer.current); }; }, [kind]);
  // poll while bots are thinking (server applies their action at the time fixed before they decided)
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (st?.view && !st.view.over && st.pending) {
      const wait = Math.max(150, Math.min(1500, st.pending.due - st.serverNow + 60));
      timer.current = setTimeout(() => load(), wait) as unknown as number;
    } else if (st?.view?.over) onMoney();
  }, [st]);
  useEffect(() => { if (st?.format && (!buy || buy < st.format.minBuyBB * st.format.bb || buy > st.format.maxBuyBB * st.format.bb)) setBuy(Math.min(100, st.format.maxBuyBB) * st.format.bb); if (st?.legal) setAmt(st.legal.minRaiseTo); }, [st?.format?.bb, st?.format?.minBuyBB, kind, st?.legal?.minRaiseTo]);
  // 3D table: board, your cards, backs for live bots, faces only for hands the server has revealed
  useEffect(() => {
    if (!st?.format) return;
    const v2 = st.view; const n2 = st.format.seats;
    const shown2 = new Map<number, string[]>((st.result?.shown ?? []).map((x: any) => [x.seat, x.hole]));
    const cards = Array.from({ length: n2 }, (_, i) => {
      const s2 = v2?.seats[i]; if (!s2 || s2.status === 'folded' || s2.status === 'out' || s2.status === 'sitout') return null;
      if (i === 0 && st.myHole) return st.myHole as string[];
      return shown2.get(i) ?? (s2.status === 'active' || s2.status === 'allin' ? ['??', '??'] : null);
    });
    setStage({ pk: { seats: n2, board: v2?.board ?? [], cards, pot: v2?.pot ?? 0, button: v2?.button ?? -1, toAct: v2 && !v2.over ? (st.pending?.seat ?? v2.toAct) : -1, folded: Array.from({ length: n2 }, (_, i) => v2?.seats[i]?.status === 'folded') } });
  }, [st]);
  const call = async (op: string, body?: unknown) => {
    setBusy(true); setMsg('');
    try { const r = await api(`/tables/${kind}/${op}`, { method: 'POST', body: body ?? {} }); setSt(r); if (op === 'sit' || op === 'leave' || op === 'rebuy') onMoney(); op === 'act' ? sfx.chip() : sfx.card(); return r; }
    catch (e) { setMsg((e as ApiError).reason === 'reality_check' ? 'Play is paused for a reality check.' : (e as ApiError).reason); }
    finally { setBusy(false); }
  };
  const L = st?.legal; const v = st?.view;
  const has = (a: string) => !!L && L.list.includes(a);
  const act = (a: string, to = 0) => { if (!busy && has(a)) call('act', { action: a, amount: to }); };
  const betKind = has('bet') ? 'bet' : 'raise';
  const preset = (f: number) => {
    if (!L || !v) return;
    let to = v.currentBet + Math.floor((v.pot + L.toCall) * f);
    if (f >= 2 && v.currentBet > 0) to = v.currentBet * f;
    setAmt(Math.max(L.minRaiseTo, Math.min(L.maxTo - 1, to)));
  };
  const over = v?.over;
  useKeys({ f: () => act('fold'), c: () => act(has('check') ? 'check' : 'call'), l: () => act('call'), b: () => act(betKind, amt), a: () => act('allin'), n: () => over && !busy && call('next') }, [L?.list?.join(), amt, busy, over]);
  if (!st) return html`<main class="page"><p>${msg || 'Opening the table…'}</p></main>`;
  const f = st.format;
  if (!st.seated) return html`<main class="table he">
    <div class="tablehead"><a class="btn ghost" href="#/">← Lobby</a><h1>Hold'em</h1><span class="small">${st.table.label}</span></div>
    ${is3d() && html`<div class="stage-window" aria-hidden="true"></div>`}
    <section class="panel"><h2>Take a seat</h2>
      <p>Opponents: ${st.bots.map((b: any) => html`<span class="persona"><b>${b.name}</b> “${b.nick}” · ${b.style}</span>`)}</p>
      <label>Buy-in (${f.minBuyBB}–${f.maxBuyBB} bb): <input type="number" min=${f.minBuyBB * f.bb} max=${f.maxBuyBB * f.bb} step=${f.bb} value=${buy} onInput=${(e: any) => setBuy(Number(e.target.value))} /> GC</label>
      <div class="row"><button class="btn" onClick=${() => setBuy(f.minBuyBB * f.bb)}>${f.minBuyBB} bb</button><button class="btn" onClick=${() => setBuy(100 * f.bb)}>100 bb</button><button class="btn" onClick=${() => setBuy(f.maxBuyBB * f.bb)}>${f.maxBuyBB} bb</button>
      <button class="btn gold" disabled=${busy} onClick=${() => call('sit', { amount: buy })}>Sit down with ${fmt(buy)} GC</button></div>
      <p class="small">Rake 5% capped at 3 bb, no flop no drop (play money still rakes so the accounting is real). Raise cap: 8 aggressive actions per street; at the cap you can fold or call.</p>
    </section>${msg && html`<p class="notice">${msg}</p>`}</main>`;
  const n = f.seats;
  const seatPos = (i: number) => { const a = Math.PI / 2 + (2 * Math.PI * i) / n; return { left: `${50 + 42 * Math.cos(a)}%`, top: `${50 + 38 * Math.sin(a)}%` }; };
  const name = (i: number) => i === 0 ? 'You' : (st.bots.find((b: any) => b.seat === i)?.name ?? `Seat ${i}`);
  const shown = new Map<number, string[]>((st.result?.shown ?? []).map((x: any) => [x.seat, x.hole]));
  const winners = new Set<number>((st.result?.pots ?? []).flatMap((p: any) => p.winners));
  const label = new Map<number, string>((st.result?.hands ?? []).map((h: any) => [h.seat, h.label]));
  const log = (v?.actions ?? []).slice(-6);
  return html`<main class="table he">
    <div class="tablehead"><a class="btn ghost" href="#/">← Lobby</a><h1>Hold'em</h1><span class="small">${st.table.label} · hand #${st.handNo}</span></div>
    ${is3d() && html`<div class="stage-window" aria-hidden="true"></div>`}
    <section class="felt poker">
      <div class="center">
        ${v ? html`<div class="street">${STREETS[v.street]}${v.agg >= v.aggCap && !over ? ' · raise cap reached' : ''}</div><${Cards} cards=${v.board} /><div class="pot">Pot ${fmt(v.pot)}</div>` : html`<div class="street">Ready when you are</div>`}
      </div>
      ${Array.from({ length: n }, (_, i) => {
        const s = v?.seats[i]; const stack = s ? s.stack : i === 0 ? st.stack : st.bots.find((b: any) => b.seat === i)?.stack;
        const thinking = st.pending?.seat === i; const toAct = v && !over && v.toAct === i;
        const cards = i === 0 && st.myHole ? st.myHole : shown.get(i) ?? (s && (s.status === 'active' || s.status === 'allin') ? ['??', '??'] : []);
        return html`<div class=${'seat' + (i === 0 ? ' me' : '') + (toAct || thinking ? ' acting' : '') + (s?.status === 'folded' ? ' folded' : '') + (winners.has(i) ? ' winner' : '')} style=${seatPos(i)}>
          <div class="nm">${name(i)}${v && v.button === i ? html` <span class="btnchip" title="Dealer button">D</span>` : ''}</div>
          ${cards.length ? html`<${Cards} cards=${cards} small />` : ''}
          <div class="stk">${fmt(stack ?? 0)}</div>
          ${s && s.street > 0 && !over ? html`<div class="bet">${fmt(s.street)}</div>` : ''}
          ${thinking ? html`<div class="think">thinking…</div>` : ''}${s?.status === 'allin' ? html`<div class="think">all-in</div>` : ''}
          ${label.get(i) && shown.has(i) ? html`<div class="hl">${label.get(i)}</div>` : ''}
        </div>`; })}
    </section>
    <div class="log" aria-live="polite">${log.map((a: any) => html`<span>${name(a.seat)} ${KIND_TXT[a.kind]}${a.amount && a.kind !== 'fold' && a.kind !== 'check' ? ' ' + fmt(a.amount) : ''}</span>`)}</div>
    ${over && st.result && html`<p class="result" role="status">${st.result.pots.map((p: any) => `${p.winners.map(name).join(' & ')} win${p.winners.length === 1 && p.winners[0] !== 0 ? 's' : ''} ${fmt(p.share.reduce((a: number, b: number) => a + b, 0))}`).join(' · ')}${st.result.rake ? ` · rake ${fmt(st.result.rake)}` : ''}${st.result.uncalled ? ` · ${fmt(st.result.uncalled.amount)} uncalled returned to ${name(st.result.uncalled.seat)}` : ''}</p>`}
    <div class="actions">
      ${L ? html`
        <button class="btn act" disabled=${busy || !has('fold')} onClick=${() => act('fold')}>Fold (F)</button>
        ${has('check') ? html`<button class="btn act" disabled=${busy} onClick=${() => act('check')}>Check (C)</button>` : html`<button class="btn act" disabled=${busy || !has('call')} onClick=${() => act('call')}>Call ${fmt(L.toCall)} (L)</button>`}
        ${(has('bet') || has('raise')) && html`<span class="sizer">
          <button class="btn sm" onClick=${() => preset(0.5)}>½</button><button class="btn sm" onClick=${() => preset(0.667)}>⅔</button><button class="btn sm" onClick=${() => preset(1)}>Pot</button>
          ${v.currentBet > 0 && html`<button class="btn sm" onClick=${() => preset(2)}>2×</button><button class="btn sm" onClick=${() => preset(3)}>3×</button>`}
          <input type="number" aria-label="Amount (total for this street)" min=${L.minRaiseTo} max=${L.maxTo - 1} value=${amt} onInput=${(e: any) => setAmt(Number(e.target.value))} />
          <button class="btn act gold" disabled=${busy} onClick=${() => act(betKind, amt)}>${betKind === 'bet' ? 'Bet' : 'Raise to'} ${fmt(amt)} (B)</button></span>`}
        <button class="btn act" disabled=${busy || !has('allin')} onClick=${() => act('allin')}>All-in ${fmt(L.maxTo)} (A)</button>`
      : (!v || over) ? html`
        <button class="btn gold" disabled=${busy || st.stack <= 0} onClick=${() => call('next')}>${v ? 'Next hand (N)' : 'Deal first hand (N)'}</button>
        ${over && st.myHole && v.seats[0].status !== 'folded' && !shown.has(0) && html`<button class="btn" disabled=${busy} onClick=${() => call('show')}>Show my cards</button>`}
        ${st.stack < f.maxBuyBB * f.bb && html`<button class="btn" disabled=${busy} onClick=${() => call('rebuy', { amount: Math.min(f.maxBuyBB * f.bb - st.stack, 100 * f.bb) })}>Top up ${fmt(Math.min(f.maxBuyBB * f.bb - st.stack, 100 * f.bb))}</button>`}
        <button class="btn ghost" disabled=${busy} onClick=${() => call('leave')}>Leave table (cash out ${fmt(st.stack)})</button>`
      : html`<span class="small">${v.seats[0].status === 'folded' ? 'You folded. The hand plays out…' : 'Waiting for the other players…'}</span>`}
    </div>
    ${msg && html`<p class="notice" role="status">${msg}</p>`}
    <p class="small">Your stack: ${fmt(v && !v.over ? v.seats[0].stack : st.stack)} GC${v && !v.over && v.seats[0].total ? ` (+${fmt(v.seats[0].total)} in the pot)` : ''} · Blinds ${fmt(f.sb)}/${fmt(f.bb)} · Bots act after a 1.2–4.5 s delay that's fixed from public table information before they decide, so timing can't give away their cards.</p>
    <${FairBar} fair=${st.fair} busy=${busy} onVerify=${() => verifyLast(kind)} onRotate=${async () => { if (v && !over) return setMsg('Finish the hand first.'); await rotate(kind); setMsg('Server seed revealed and a new one committed. "Verify last round" now re-derives every card and bot draw.'); load(); }} />
  </main>`;
}
