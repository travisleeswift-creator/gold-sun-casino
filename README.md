# Gold Sun Casino: play-money test build

> **PLAY MONEY: NO REAL VALUE.** Gold Coins (GC) can't be bought, sold, cashed out or transferred. This is an 18+ test build for game design and fairness review. It is not a gambling product.

Three games, all server-authoritative on Cloudflare Workers with Durable Objects:

| Game | What's in this build |
|---|---|
| **Blackjack** | Vegas S17 / H17 (6 decks, hole card and peek), European 6-deck and 2-deck (no hole card, dealer blackjack takes full stakes). 5 seats, up to 3 boxes, insurance, double, split (up to 3 times), surrender on the first two cards of an unsplit hand, Perfect Pairs (25/12/6) and 21+3 (100/40/30/10/5). Four stake bands per variant. Cut card at 234 (6 decks) or 78 (2 decks). |
| **Texas Hold'em vs bots** | 6-max 25/50 (default), 9-max 50/100 and heads-up 100/200 against eight bot personas (Mira, Anton, Lila, Jonah, Rosa, Chen, Idris, Sabine). No-limit, side pots, rake of 5% capped at 3bb with no flop no drop, 8 aggressive actions max per street (the BB counts as #1 preflop, and an all-in over the call counts). Show/muck, top up and leave. |
| **Roulette** | European and French single zero. French has La Partage and En Prison as a toggle. Inside, outside, call bets (voisins, tiers, orphelins, jeu zéro) and neighbours on a racetrack. Two limit bands with a per-spin maximum liability (5,000 GC Salon, 50,000 GC Prestige). The pocket comes from a server-side fixed-point physics integrator, and the 3D wheel plays back the server's trajectory. |

Also in this build:

- **3D casino hall** (three.js, lazy-loaded): a lobby hall with a blackjack pit, a Hold'em room and a roulette salon. The camera glides along rails between rooms. The 3D layer only *renders* what the server sent (cards in the public view, the roulette trajectory), and it never decides anything. A **Simple 2D** mode in Settings (also used automatically when WebGL is missing) keeps the original SVG wheel. Software GL (SwiftShader) is detected and throttled, the pixel ratio adapts to frame time, and reduced motion skips the spin and camera moves. Sound effects are off by default (header toggle).

- **18+ DOB gate** with day/month/year fields, checked against the London date. The DOB is never stored. Under 18 blocks the device for 24 h.
- **"PLAY MONEY: NO REAL VALUE" strip** on every screen.
- **Session clock** in the header, plus a **reality check** at 30/60/90/120 min (first check at 15 or 30 min, set in Settings). The buttons have equal weight and there's no pressure copy. **Take a break** leaves every table.
- **Responsible play** page linking BeGambleAware and GamCare.
- **Provably fair** (`fair/1.1`): HMAC-SHA256 stream, commitment shown before play, seed revealed on rotation. There's a **Verifier** page (paste or load a transcript, everything recomputes in the browser) and a **Verify last** button at every table.
- **Double-entry ledger** in a Durable Object with idempotent postings and a conservation invariant.
- **Admin panel** (`#/admin`): overview with the conservation check, ledger, users, reset balances, rotate all seeds, enable/disable tables. Protected by an admin key whose SHA-256 is stored as a Worker secret.
- **PWA**: manifest "Gold Sun Casino", icons, offline shell (the service worker never caches the API).
- **Accessibility**: 48 px touch targets, keyboard shortcuts (blackjack H/S/D/P/R, Hold'em F/C/L/B/A/N, roulette Space or S to spin, X to clear, R to repeat), reduced motion (system setting or Settings toggle), mobile layout. Red/black always carry hatching plus R/B letters, magenta is used only for attention, and red is never used as an alert colour.

## How to play

The same text is in the app at **How to play** (`#/help`).

**Getting around.** The lobby is the hall. Pick a table in the north pit (blackjack), the east room (Hold'em) or the west salon (roulette) and the camera glides there. **← Lobby** takes you back. Your balance and session timer are always in the header. Settings has chip size, sound, graphics (3D hall or Simple 2D) and reduced motion.

**Blackjack**
1. Pick a chip (25, 100, 500…) and tap a **Box** to put it there. Tap again to add more. You can play up to 3 boxes.
2. Optional side bets: **PP** (Perfect Pairs, your first two cards are a pair: 25/12/6 to 1) and **21+3** (your two cards plus the dealer's up card make a poker hand: 100/40/30/10/5 to 1). They need a main bet on the same box and settle on the deal.
3. **Clear** takes the chips back. After a round, **Same bets again** re-deals the same layout and **Change bets** lets you re-place it.
4. Press **Deal**. If the dealer shows an Ace you're offered **insurance** (half your bet, pays 2:1 if the dealer has blackjack). With a blackjack of your own it's offered as **Take even money** (paid 1:1 right away) or **No, play on**.
5. Your turn: **Hit** (H) one more card, **Stand** (S) stop, **Double** (D) double the bet for exactly one card, **Split** (P) turn a pair into two hands (any two ten-value cards count as a pair, per the house rules), **Surrender** (R) give up for half your bet back (first two cards only).
6. The dealer plays (stands on soft 17 at S17 tables) and every box is paid: blackjack 3:2, win 1:1, push returns the bet.

**Texas Hold'em against bots**
1. Set a buy-in (within the table's min–max) and press **Sit down**. The chips move from your wallet to the table.
2. **Deal first hand** (N). You get two private cards. The flop (3 cards), turn (1) and river (1) are shared.
3. On your turn: **Fold** (F), **Check** (C) if nobody has bet, **Call** (L), **Bet / Raise to** (B) using the ½, ⅔, Pot, 2× and 3× presets or a typed amount (the total for this street), or **All-in** (A).
4. Bots act after a pause that's fixed before they decide, so the timing never leaks their cards. At showdown the best five-card hand wins. Side pots are handled for all-ins.
5. **Next hand** (N) deals again, **Top up** adds chips and **Leave table** pays your stack back to your wallet.

**Roulette (European and French)**
1. Pick a chip and a bet type (**Straight** 35:1, **Split** 17:1, **Street** 11:1, **Corner** 8:1, **Six line** 5:1), then tap the numbers. Split and corner need two or four touching numbers.
2. Outside bets round the edge: dozens and columns 2:1; red/black, odd/even, 1–18/19–36 1:1.
3. French tables add the **racetrack**: tap a number for it plus two neighbours each side (5 chips), or tap Voisins du Zéro, Tiers, Orphelins or Jeu Zéro.
4. **Undo** removes the last chip, **Clear** (X) everything, **Repeat** (R) last spin's bets.
5. **Spin** (S or Space). The server runs the seeded physics and fixes the pocket *before* the animation, then the 3D wheel plays back that exact path and the ball comes to rest in the official pocket.
6. French zero rules (toggle at the table): **La Partage** returns half of an even-money bet; **En Prison** locks it for the next spin and returns it if that spin wins.
7. Each spin has a maximum liability (5,000 GC Salon, 50,000 GC Prestige). If your layout could win more, the spin is refused and nothing is taken.
8. The past-numbers strip is history only. It has no predictive value.

**Checking it's fair.** Each table shows a commitment (SHA-256 of the server seed) before you play. Press **Rotate & reveal**, then **Verify last round**: the verifier re-shuffles the cards, or re-runs the roulette integrator, in your browser and checks every result.

## Architecture

```
src/shared/   pure game + fairness logic (used by the Worker, the browser verifier and tests)
  fair.ts, fair.config.ts   HMAC stream, rejection sampling, Fisher-Yates, bot cursor namespace
  cards.ts, eval7.ts         cards, 7-card evaluator
  blackjack.ts, roulette.ts, holdem.ts
  roulette-physics.ts        Q32.32 BigInt wheel/ball integrator (roulette-fp/1.0.0), also ported to scripts/roulette_physics.py
  bots/engine.ts, charts.json   bot engine (PublicView only, Q16 distributions)
  verify.ts                  transcript verifier
  tables.ts                  table catalogue
src/worker/   Cloudflare Worker
  index.ts       routes /api/v1/*, static assets, admin auth
  ledger.ts      LedgerDO (SQLite): accounts, ledger, users, age gate, flags, audit
  table.ts       TableDO (SQLite), one per player per table kind: seeds, rounds, bots, transcripts
  botCtx.ts      the only place mcSeed is assigned
src/client/   Preact + htm UI (no JSX step), built by Vite
  scene/       three.js hall (lazy chunk): stage.ts, textures.ts, sound.ts, stage-state.ts (render-only state)
```

* **Server authority.** The client only receives public views. Hidden cards (blackjack hole card, bot hole cards, undealt deck) stay in the TableDO. Bot decisions are made server-side with a due time that's fixed *before* `decide()` runs. While a bot is thinking, the client sees only "seat N pending, due T", never the chosen action.
* **Fair stream.** `block(c) = HMAC-SHA256(serverSeed, "${clientSeed}:${nonce}:${c}")`, read as eight u32 words. Integers use rejection sampling (`limit = 2^32 − 2^32 mod n`). Shuffles are Fisher-Yates with `j = int(i+1)`. Card draws must stay below cursor 2^20. Bot draws live at `2^20 + ((seat·64 + d)·4 + k)`, which are random-access and never move the deck cursor. A bot's delay comes from block k=0 word 0 and its action sample from k=0 word 1 (`>>>16` against a Q16 distribution). Its Monte Carlo seed is block k=1 words 0–3 (sfc32 with 12 warm-up rounds).
* **Roulette physics.** Per spin the fair stream draws initial conditions (wheel speed, ball speed, release angle and height, a salt and the wheel phase) with rejection sampling. A deterministic Q32.32 fixed-point integrator (120 Hz, max 900 steps) runs on the server, and the pocket is wherever the ball settles. The transcript carries the ICs, `physics_constants_hash`, the settle step and a hash of the final state. The verifier re-runs the integrator, and the TS and Python ports agree byte for byte in `vectors.json`. The client gets a down-sampled trajectory to animate. It never computes the result.
* **Seeds** rotate after 50 Hold'em hands, 36 spins, a blackjack reshuffle, or on demand (the **Rotate** button). Rotating reveals the old seed and fills it into every transcript under that commitment.
* **Ledger.** Accounts are `wallet:<uid>`, `escrow:<uid>:<table>`, `house`, `sink:rake`, `mint`. Every posting is balanced and idempotent (`tableId:tag:seq` keys), and wallets and escrows can't go negative. Conservation: `Σ wallets + Σ escrow + house float = grants − rake`, plus each account balance is checked against the sum of its ledger rows. Each player gets private tables, and bot stacks are virtual house chips, so only the player's net per hand touches the ledger.

## Run it

```bash
npm ci
npm test            # vitest: fairness, blackjack, hold'em, roulette, bots, ledger, verifier
npm run vectors     # regenerates vectors.json from TS and Python and checks they match byte for byte
npm run build       # vite client + embedded assets + esbuild worker bundle (.deploy/worker.js)
npm run typecheck   # after a build (needs the generated src/worker/assets.gen.ts)
echo "ADMIN_KEY_SHA256=$(printf %s "$YOUR_KEY" | sha256sum | cut -d' ' -f1)" > .dev.vars
npx wrangler dev --local
npm run smoke -- http://127.0.0.1:8787 path/to/admin-key.txt   # end-to-end API check
```

End-to-end UI tests (headless Chrome via playwright-core, needs a preview with test hooks): `node --experimental-transform-types e2e/run.mjs <base-url> <admin-key-file> <out.json> <screens-dir>`.

**Test hooks (preview only).** With `TEST_HOOKS=1` (a plain-text binding set only on the `gold-sun-casino-3d` preview), `POST /api/v1/tables/{kind}/test-seed` with the admin key installs a chosen server seed so the e2e suite can force specific spots (a pair to split, a dealer Ace, a zero at roulette). The previous seed is revealed first, the new seed is still committed and revealed normally, and its transcripts are flagged `test_seed: true`. Without the binding the route returns 404, and `deploy:gen` refuses to set it on the `gold-sun-casino` Worker.

Deploying: `ADMIN_KEY_FILE=… BUILD_SHA=$(git rev-parse --short HEAD) [WORKER_NAME=…] [TEST_HOOKS=1] npm run deploy:gen` writes `.deploy/deploy-connector.js`. Run it with the Cloudflare API execute connector, or adapt `wrangler.jsonc` and run `wrangler deploy`. Static assets are embedded in the Worker bundle, so there's no separate asset upload.

## Test vectors

`vectors.json` holds known-answer vectors for the commitment, HMAC blocks, u32 words, rejection-sampled ints, shuffles, bot cursors, bot contexts, Q16 sampling and roulette ICs/pockets. Two independent generators (`scripts/gen-vectors.ts` and `scripts/gen_vectors.py`) must produce identical bytes.

## API (all JSON, `/api/v1`)

`GET health | version | help/responsible | lobby/tables | me | me/ledger` ·
`POST age/verify | auth/guest | me/reality-check | me/house-stake` · `PATCH me` ·
`GET|POST tables/{tableKind}/{op}` where op is `state, deal, insurance, act` (blackjack), `sit, next, act, show, rebuy, leave` (Hold'em), `spin, rule` (roulette), and `rotate, transcript, seeds` (all) ·
Admin (`X-Admin-Key` header): `GET admin/overview | admin/ledger | admin/users`, `POST admin/reset-balances | admin/tables | admin/rotate-seeds`.

## Simplified versus the full spec (G3 / later)

* **3D is a presentation layer.** Card and chip models are simple procedural meshes and canvas textures. Bots are shown as chairs and cards, not avatars. The roulette ball's bounce detail is the server trajectory sampled at 30 fps, not a separate client simulation.
* **Single player per table** (private tables). No multiplayer, tournaments or chat.
* **No deposit limits, cool-off or self-exclusion** tools yet. The reality check, session clock, responsible-play page and the 24 h under-18 device block are in.
* **No action clocks or time bank** for the human player at Hold'em.
* **Bots:** 6-max preflop charts only. The 9-max and heads-up tables reuse them with position mapping, and dedicated charts are **G3**. Idris's adaptation and Sabine's ICM logic aren't implemented, so both play their base profiles. Postflop play uses a simplified Monte Carlo equity against modelled ranges (90–140 samples) with pot odds, c-bet and give-up rules.
* **House edge / RTP reports** need a CI simulation job, which is pending.
* **Guest accounts only** (no sign-in). Tokens live in localStorage. Rejoining from a new device starts a new guest.
* Admin auth is a single shared key (no per-admin accounts or 2FA).

## Licence

All rights reserved. Test build.
