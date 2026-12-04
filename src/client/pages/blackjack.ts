import { html } from 'htm/preact';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, fmt } from '../api.ts';
import { Cards, FairBar, useKeys } from '../ui.ts';
import { verifyLast, rotate } from './common.ts';
import { total } from '../../shared/blackjack.ts';
import { setStage, is3d, sfx } from '../gfx.ts';

const CHIPS = [25, 100, 500, 1000, 5000, 25000];
type Spot = { main: number; pp: number; t213: number };
const empty = (): Spot[] => Array.from({ length: 5 }, () => ({ main: 0, pp: 0, t213: 0 }));
const LABEL: Record<string, string> = { hit: 'Hit (H)', stand: 'Stand (S)', double: 'Double (D)', split: 'Split (P)', surrender: 'Surrender (R)' };

export function BlackjackPage({ kind, onMoney }: { kind: string; onMoney: () => void }) {
  const [st, setSt] = useState<any>(null), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const [chip, setChip] = useState(25), [spots, setSpots] = useState<Spot[]>(empty()), [last, setLast] = useState<Spot[] | null>(null);
  useEffect(() => { api(`/tables/${kind}/state`).then(setSt).catch(e => setMsg(e.reason)); }, [kind]);
  // the 3D table mirrors the server's public round (the hole card stays "??" until the server reveals it)
  useEffect(() => {
    const r = st?.round;
    setStage({ bj: { dealer: r?.dealer ?? [], boxes: (r?.boxes ?? []).map((b: any, i: number) => ({ seat: b.seat, hands: b.hands.map((h: any) => h.cards), active: r.phase === 'play' && r.active?.[0] === i })) } });
  }, [st]);
  const call = async (op: string, body?: unknown) => {
    setBusy(true); setMsg('');
    try { const r = await api(`/tables/${kind}/${op}`, { method: 'POST', body: body ?? {} }); setSt(r); onMoney(); sfx.card(); if (r.round?.phase === 'settled' && r.round.returned > r.round.staked) sfx.win(); return r; }
    catch (e) { setMsg((e as ApiError).reason === 'reality_check' ? 'Play is paused for a reality check.' : (e as ApiError).reason); }
    finally { setBusy(false); }
  };
  const round = st?.round; const inPlay = round && round.phase !== 'settled';
  const legal: string[] = round?.legal ?? [];
  const deal = (use = spots) => {
    const bets = use.map((s, seat) => ({ seat, ...s })).filter(b => b.main > 0);
    if (!bets.length) { setMsg('Tap a box to place a main bet (play 1–3 boxes).'); return; }
    setLast(use); call('deal', { bets });
  };
  const act = (a: string) => legal.includes(a) && !busy && call('act', { action: a });
  useKeys({ h: () => act('hit'), s: () => act('stand'), d: () => act('double'), p: () => act('split'), r: () => act('surrender') }, [legal.join(), busy]);
  const add = (i: number, k: keyof Spot) => { if (inPlay) return; sfx.chip(); const n = spots.map(x => ({ ...x })); n[i][k] += chip; if (st && n[i][k] > st.table.max) n[i][k] = st.table.max; setSpots(n); };
  if (!st) return html`<main class="page"><p>${msg || 'Opening the table…'}</p></main>`;
  const t = st.table;
  const dealerTotal = round && !round.dealer.includes('??') ? total(round.dealer).total : null;
  const boxBySeat = (seat: number) => round?.boxes.find((b: any) => b.seat === seat);
  return html`<main class="table bj">
    <div class="tablehead"><a class="btn ghost" href="#/">← Lobby</a><h1>Blackjack</h1><span class="small">${t.label}</span></div>
    ${is3d() && html`<div class="stage-window" aria-hidden="true"></div>`}
    <p class="felt-note">Blackjack pays 3:2 · Insurance pays 2:1 · ${t.variant.startsWith('vegas') ? (t.variant.endsWith('h17') ? 'Dealer hits soft 17' : 'Dealer stands on all 17s') + ' · Dealer peeks' : 'Dealer stands on all 17s · No hole card'} · Late surrender · DAS · Split to 4 hands, aces once</p>
    <section class="felt bjfelt">
      <div class="dealer"><span class="lbl">Dealer ${dealerTotal != null ? `· ${round.dealerResult ?? dealerTotal}` : ''}</span>${round ? html`<${Cards} cards=${round.dealer} />` : html`<span class="small">Place your bets</span>`}</div>
      <div class="boxes">
        ${spots.map((s, seat) => { const bx = boxBySeat(seat); const active = round?.active && round.boxes[round.active[0]]?.seat === seat;
          return html`<div class=${'box' + (active ? ' active' : '') + (bx ? ' live' : '')}>
            ${bx ? html`${bx.hands.map((h: any, hi: number) => html`<div class=${'hand' + (active && round.active[1] === hi ? ' cur' : '')}>
                <${Cards} cards=${h.cards} small /><span class="tot">${total(h.cards).total}</span>
                <span class="chipline">${fmt(h.bet)} GC${h.doubled ? ' ×2' : ''}</span>${h.outcome && html`<span class=${'out ' + (h.ret > h.bet ? 'win' : h.ret === h.bet ? 'push' : 'lose')}>${h.outcome}</span>`}</div>`)}
                ${bx.ppResult && html`<span class="side">PP: ${bx.ppResult}${bx.ppRet ? ` +${fmt(bx.ppRet)}` : ''}</span>`}
                ${bx.t213Result && html`<span class="side">21+3: ${bx.t213Result}${bx.t213Ret ? ` +${fmt(bx.t213Ret)}` : ''}</span>`}
                ${bx.insurance > 0 && html`<span class="side">Insurance ${fmt(bx.insurance)}${round.phase === 'settled' ? (bx.insRet ? ` +${fmt(bx.insRet)}` : ' lost') : ''}</span>`}`
              : html`<button class="spot main" disabled=${inPlay} onClick=${() => add(seat, 'main')} aria-label=${`Box ${seat + 1} main bet`}>${s.main ? fmt(s.main) : `Box ${seat + 1}`}</button>
                <div class="sides"><button class="spot side" disabled=${inPlay} onClick=${() => add(seat, 'pp')} aria-label="Perfect Pairs">PP ${s.pp ? fmt(s.pp) : ''}</button>
                <button class="spot side" disabled=${inPlay} onClick=${() => add(seat, 't213')} aria-label="21+3">21+3 ${s.t213 ? fmt(s.t213) : ''}</button></div>`}
          </div>`; })}
      </div>
    </section>
    ${round?.phase === 'insurance' && html`<div class="panel"><b>Insurance?</b> The dealer shows an Ace. Insurance costs half your main bet and pays 2:1 if the dealer has blackjack (even money on a blackjack works the same way).
      ${round.boxes.map((b: any, i: number) => { const nat = b.hands[0]?.cards.length === 2 && total(b.hands[0].cards).total === 21;
        return !b.insuranceDecided && html`<div class="equal"><span>Box ${b.seat + 1} (${nat ? `you have blackjack: even money locks in a 1:1 win, staked as ${fmt(st.insuranceStake[i])} GC insurance` : `${fmt(st.insuranceStake[i])} GC`})</span>
        <button class="btn" disabled=${busy} onClick=${() => call('insurance', { box: i, take: true })}>${nat ? 'Take even money' : 'Take insurance'}</button>
        <button class="btn" disabled=${busy} onClick=${() => call('insurance', { box: i, take: false })}>${nat ? 'No, play on' : 'No insurance'}</button></div>`; })}</div>`}
    <div class="actions">
      ${round?.phase === 'play' ? ['hit', 'stand', 'double', 'split', 'surrender'].map(a => html`<button class="btn act" disabled=${busy || !legal.includes(a)} onClick=${() => act(a)}>${LABEL[a]}</button>`)
        : round?.phase === 'settled' ? html`<button class="btn gold" disabled=${busy} onClick=${() => deal(last ?? spots)}>Same bets again</button>
          <button class="btn" disabled=${busy} onClick=${() => setSt({ ...st, round: null })}>Change bets</button>`
        : !inPlay && html`<div class="chips" role="group" aria-label="Chip value">${CHIPS.filter(c => c <= t.max).map(c => html`<button class=${'chip c' + c + (chip === c ? ' sel' : '')} onClick=${() => setChip(c)} aria-pressed=${chip === c} aria-label=${`${c} GC chip`}>${c >= 1000 ? c / 1000 + 'k' : c}</button>`)}</div>
          <button class="btn gold" disabled=${busy} onClick=${() => deal()}>Deal</button>
          <button class="btn ghost" disabled=${busy} onClick=${() => setSpots(empty())}>Clear</button>`}
    </div>
    ${msg && html`<p class="notice" role="status">${msg}</p>`}
    ${round?.phase === 'settled' && html`<p class="result" role="status">Round settled: staked ${fmt(round.staked)} GC, returned ${fmt(round.returned)} GC.</p>`}
    <p class="small">Limits ${fmt(t.min)}–${fmt(t.max)} GC per box · side bets up to ${fmt(t.max)} · Side bets have a higher house edge than the main game. Play money only. ${st.shoe ? `Shoe: card ${st.shoe.pos} of ${st.shoe.cards}, cut at ${st.shoe.cut}.` : ''} House edge figure: pending the CI combinatoric run (not guessed).</p>
    <${FairBar} fair=${st.fair} busy=${busy} onVerify=${() => verifyLast(kind)} onRotate=${async () => { if (inPlay) return setMsg('Finish the round first.'); await rotate(kind); setMsg('Server seed revealed and a new one committed. The current shoe ended. "Verify last round" now does a full check.'); api(`/tables/${kind}/state`).then(setSt); }} />
  </main>`;
}
