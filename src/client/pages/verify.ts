import { html } from 'htm/preact';
import { useEffect, useState } from 'preact/hooks';
import { verifyTranscript, type VerifyResult } from '../../shared/verify.ts';

export function VerifyPage() {
  const [text, setText] = useState(sessionStorage.getItem('gsc.verify') ?? '');
  const [res, setRes] = useState<VerifyResult | null>(null);
  const run = (t = text) => {
    try { setRes(verifyTranscript(JSON.parse(t))); }
    catch { setRes({ status: 'mismatch', checks: [{ name: 'parse', ok: false, detail: 'That is not valid transcript JSON.' }] }); }
  };
  useEffect(() => { if (text) run(text); }, []);
  return html`<main class="page narrow">
    <h1>Verifier</h1>
    <p>Paste a fair transcript (or use “Verify last round” at any table). Everything is recomputed here in your browser from the server seed, your client seed and the nonce: HMAC-SHA256 stream, rejection sampling, Fisher–Yates shuffle, bot draws and the roulette pocket.</p>
    <textarea class="mono" rows="12" value=${text} onInput=${(e: any) => setText(e.target.value)} aria-label="Transcript JSON" placeholder='{"schema":"fair-transcript/1", ...}'></textarea>
    <div class="row"><button class="btn gold" onClick=${() => run()}>Verify</button><button class="btn ghost" onClick=${() => { setText(''); setRes(null); sessionStorage.removeItem('gsc.verify'); }}>Clear</button></div>
    ${res && html`<section class=${'verdict ' + res.status} role="status">
      <h2>${res.status === 'match' ? '✔ Match — every check re-derived' : res.status === 'pending' ? '… Seed not revealed yet' : '✖ Mismatch'}</h2>
      <ul>${res.checks.map(c => html`<li class=${c.ok ? 'ok' : 'bad'}><b>${c.ok ? '✔' : '✖'} ${c.name}</b>${c.detail ? html`<br /><span class="mono small">${c.detail}</span>` : ''}</li>`)}</ul>
    </section>`}
    <p class="small">Protocol: block(c) = HMAC-SHA256(key = server_seed, msg = client_seed:nonce:c). Integers use rejection sampling (limit = 2³² − 2³² mod n), never a bare modulo. Bot draws live at cursor 2²⁰ + ((seat·64 + decision)·4 + k), far above the deck draws. The commitment SHA-256(server_seed) is shown at every table before play.</p>
  </main>`;
}
