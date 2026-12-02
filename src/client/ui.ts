import { html } from 'htm/preact';
import { useEffect } from 'preact/hooks';

const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' } as const;
const SUIT_NAME = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' } as const;
const RANK = (r: string) => (r === 'T' ? '10' : r);

export function CardView({ c, small }: { c: string; small?: boolean }) {
  if (!c || c === '??') return html`<span class=${'card back' + (small ? ' sm' : '')} aria-label="face-down card"><span>GS</span></span>`;
  const s = c[1] as keyof typeof SUIT;
  return html`<span class=${`card suit-${s}` + (small ? ' sm' : '')} aria-label=${`${RANK(c[0])} of ${SUIT_NAME[s]}`}>
    <b>${RANK(c[0])}</b><i>${SUIT[s]}</i><em>${s.toUpperCase()}</em></span>`;
}
export function Cards({ cards, small }: { cards: string[]; small?: boolean }) {
  return html`<span class="cards">${cards.map(c => html`<${CardView} c=${c} small=${small} />`)}</span>`;
}
export function Modal({ title, children, onClose }: { title: string; children: any; onClose?: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && onClose) onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return html`<div class="modal-bg" role="dialog" aria-modal="true" aria-label=${title}><div class="modal"><h2>${title}</h2>${children}</div></div>`;
}
export function useKeys(map: Record<string, () => void>, deps: unknown[]) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
      const f = map[e.key.toLowerCase()]; if (f) { e.preventDefault(); f(); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, deps);
}
export const reducedMotion = () => document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
export function FairBar({ fair, onVerify, onRotate, busy }: { fair: any; onVerify: () => void; onRotate: () => void; busy?: boolean }) {
  return html`<div class="fairbar">
    <span class="mono" title="SHA-256 of the server seed, published before play">Commitment ${fair ? fair.commitment.slice(0, 16) + '…' : '— (made on your first round)'}</span>
    ${fair && html`<span class="mono">client seed ${fair.client_seed} · next nonce ${fair.next_nonce}</span>`}
    <span class="spacer"></span>
    <button class="btn ghost" onClick=${onVerify} disabled=${busy}>Verify last ${'round'}</button>
    <button class="btn ghost" onClick=${onRotate} disabled=${busy} title="Reveal this server seed now and start a new committed one">Rotate & reveal</button>
  </div>`;
}
