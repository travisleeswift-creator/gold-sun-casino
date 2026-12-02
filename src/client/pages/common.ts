import { api } from '../api.ts';
export async function verifyLast(kind: string) {
  const r = await api(`/tables/${kind}/transcript`);
  if (!r.transcript) { alert('No finished round on this table yet.'); return; }
  sessionStorage.setItem('gsc.verify', JSON.stringify(r.transcript, null, 1));
  location.hash = '#/verify';
}
export async function rotate(kind: string) {
  const r = await api(`/tables/${kind}/rotate`, { method: 'POST' });
  if (r.transcript) sessionStorage.setItem('gsc.verify', JSON.stringify(r.transcript, null, 1));
  return r;
}
