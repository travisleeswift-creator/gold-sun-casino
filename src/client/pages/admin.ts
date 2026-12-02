import { html } from 'htm/preact';
import { useState } from 'preact/hooks';
import { api, ApiError, fmt } from '../api.ts';
import { TABLES } from '../../shared/tables.ts';

export function AdminPage() {
  const [key, setKey] = useState(sessionStorage.getItem('gsc.admin') ?? '');
  const [ov, setOv] = useState<any>(null), [rows, setRows] = useState<any[]>([]), [users, setUsers] = useState<any[]>([]), [msg, setMsg] = useState('');
  const call = async (path: string, body?: unknown) => {
    setMsg('');
    try { const r = await api('/admin/' + path, { admin: key, body, method: body ? 'POST' : 'GET' }); sessionStorage.setItem('gsc.admin', key); return r; }
    catch (e) { setMsg((e as ApiError).reason); throw e; }
  };
  const load = async () => { setOv(await call('overview')); setRows((await call('ledger?limit=100')).rows); setUsers((await call('users')).users); };
  if (!ov) return html`<main class="page narrow"><h1>Operator panel</h1>
    <form onSubmit=${(e: Event) => { e.preventDefault(); load().catch(() => undefined); }}><label>Admin key <input type="password" autocomplete="off" value=${key} onInput=${(e: any) => setKey(e.target.value)} /></label> <button class="btn gold">Open</button></form>
    ${msg && html`<p class="notice">${msg}</p>`}<p><a href="#/">Back to the lobby</a></p></main>`;
  const c = ov.conservation;
  const enabled = (k: string) => ov.flags['table:' + k] !== '0';
  return html`<main class="page">
    <h1>Operator panel</h1>${msg && html`<p class="notice">${msg}</p>`}
    <section class=${'panel verdict ' + (c.ok ? 'match' : 'mismatch')}><h2>${c.ok ? '✔ Chip conservation holds' : '✖ Conservation drift (P0)'}</h2>
      <p class="mono">${c.formula}</p>
      <p class="mono">wallets ${fmt(c.wallets)} + escrow ${fmt(c.escrow)} + house_float ${fmt(c.house_float)} = ${fmt(c.lhs)} · grants ${fmt(c.grants)} − rake/fees ${fmt(c.rake_and_fees)} = ${fmt(c.rhs)}</p>
      ${c.drift.length ? html`<p>Drift: ${c.drift.join(', ')}</p>` : ''}<p class="small">${ov.users} players · ${ov.ledger_rows} ledger rows</p></section>
    <section class="panel row">
      <button class="btn" onClick=${async () => { if (confirm('Reset every wallet to 10,000 GC? (Ledgered as admin_reset rows.)')) { const r = await call('reset-balances', {}); setMsg(`Reset ${r.wallets_reset} wallets.`); load(); } }}>Reset all balances to 10,000</button>
      <button class="btn" onClick=${async () => { const r = await call('rotate-seeds', {}); setMsg(`Rotated ${r.rotated} table seeds${r.skipped.length ? `; skipped (mid-round): ${r.skipped.join(', ')}` : ''}.`); load(); }}>Rotate & reveal all seeds</button>
      <button class="btn ghost" onClick=${load}>Refresh</button></section>
    <section class="panel"><h2>Tables</h2><div class="tgrid">${TABLES.map(t => html`<label class="tog"><input type="checkbox" checked=${enabled(t.kind)} onChange=${async (e: any) => { await call('tables', { kind: t.kind, enabled: e.target.checked }); load(); }} /> ${t.kind}</label>`)}</div></section>
    <section class="panel"><h2>Players</h2><table class="ledger"><thead><tr><th>Handle</th><th>Id</th><th>Wallet</th><th>Last seen (UK)</th></tr></thead><tbody>
      ${users.map(u => html`<tr><td>${u.handle}</td><td class="mono">${u.id}</td><td>${fmt(u.balance)}</td><td>${new Date(Number(u.last_seen_at)).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</td></tr>`)}</tbody></table></section>
    <section class="panel"><h2>Ledger (latest 100)</h2><table class="ledger"><thead><tr><th>#</th><th>Time (UK)</th><th>Type</th><th>From</th><th>To</th><th>GC</th><th>Hand</th></tr></thead><tbody>
      ${rows.map(r => html`<tr><td>${r.id}</td><td>${new Date(r.ts).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</td><td>${r.type}</td><td class="mono">${r.from_acct}</td><td class="mono">${r.to_acct}</td><td>${fmt(r.amount)}</td><td class="mono">${r.hand_id ?? ''}</td></tr>`)}</tbody></table></section>
    <section class="panel"><h2>Audit</h2><ul>${ov.audit.map((a: any) => html`<li>${new Date(a.ts).toLocaleString('en-GB', { timeZone: 'Europe/London' })} · ${a.action} · ${a.detail}</li>`)}</ul></section>
  </main>`;
}
