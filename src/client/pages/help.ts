import { html } from 'htm/preact';

/** How to play, in plain English. Mirrors the "How to play" section of README.md. */
export function HelpPage() {
  return html`<main class="page narrow help">
    <h1>How to play</h1>
    <p><b>Everything here is play money.</b> Gold Coins (GC) have no cash value and can't be bought or cashed out. You can change chip size, sound, graphics (3D hall or simple 2D) and reduced motion in <a href="#/settings">Settings</a>. In the 3D hall you can drag the scene to look around. It springs back when you let go.</p>

    <h2>Getting around</h2>
    <ul>
      <li>The <b>lobby</b> is the hall. Pick a table in the north pit (blackjack), the east room (Hold'em) or the west salon (roulette). The camera glides to that room.</li>
      <li><b>← Lobby</b> at the top of every table takes you back. Your wallet balance and session timer are always in the header.</li>
    </ul>

    <h2>Blackjack</h2>
    <ol>
      <li><b>Pick a chip</b> under the table (25, 100, 500…). Then tap a <b>Box</b> to put that chip on it. Tap again to add more. You can play up to 3 boxes.</li>
      <li><b>Side bets (optional):</b> tap <b>PP</b> (Perfect Pairs: your first two cards are a pair) or <b>21+3</b> (your two cards plus the dealer's up card make a poker hand). Only boxes with a main bet can have side bets.</li>
      <li><b>Clear</b> takes all your chips back. After a round, <b>Same bets again</b> deals the last layout and <b>Change bets</b> lets you re-place them.</li>
      <li>Press <b>Deal</b>. If the dealer shows an Ace you'll be asked about <b>insurance</b> (costs half your bet and pays 2:1 if the dealer has blackjack). Taking it on a blackjack works as even money.</li>
      <li>On your turn: <b>Hit</b> (H) takes a card, <b>Stand</b> (S) stops, <b>Double</b> (D) doubles your bet for exactly one more card, <b>Split</b> (P) turns a pair into two hands (10, J, Q and K all count as ten-value pairs, per the house rules), and <b>Surrender</b> (R) gives up the hand for half your bet back (first two cards only).</li>
      <li>The dealer then plays and every box is paid: blackjack pays 3:2, a win pays 1:1, a tie (push) returns your bet.</li>
    </ol>

    <h2>Texas Hold'em against bots</h2>
    <ol>
      <li>Choose your buy-in and press <b>Sit down</b>. The chips move from your wallet to the table.</li>
      <li>Press <b>Deal first hand</b> (N). You get two private cards. Five shared cards come out in stages: the flop (3), the turn (1) and the river (1).</li>
      <li>When it's your turn: <b>Fold</b> (F) gives up the hand, <b>Check</b> (C) passes if nobody has bet, <b>Call</b> (L) matches the bet, <b>Bet / Raise to</b> (B) puts in more. Use the ½, ⅔, Pot, 2× and 3× buttons or type your own amount. <b>All-in</b> (A) puts in your whole stack.</li>
      <li>The bots act after a short pause that's fixed before they decide, so the timing never gives their cards away. At showdown the best five-card hand wins the pot.</li>
      <li><b>Next hand</b> deals again. <b>Top up</b> adds chips. <b>Leave table</b> pays your stack back to your wallet.</li>
    </ol>

    <h2>Roulette (European and French)</h2>
    <ol>
      <li><b>Pick a chip</b>, then tap the felt. Choose a bet type first: <b>Straight</b> (one number, 35:1), <b>Split</b> (tap two side-by-side numbers, 17:1), <b>Street</b> (a row of three, 11:1), <b>Corner</b> (tap four numbers in a square, 8:1) or <b>Six line</b> (two rows, 5:1).</li>
      <li><b>Outside bets</b> are the boxes round the edge: dozens and columns pay 2:1, red/black, odd/even and 1–18/19–36 pay 1:1.</li>
      <li><b>French tables</b> add the <b>racetrack</b>: tap a number on the oval for that number plus two neighbours either side, or tap Voisins, Tiers, Orphelins or Jeu Zéro for the classic call bets.</li>
      <li><b>Undo</b> removes your last chip, <b>Clear</b> (X) removes everything and <b>Repeat</b> (R) puts back last spin's bets.</li>
      <li>Press <b>Spin</b> (S or Space). The server works out where the ball lands with its seeded physics before the animation starts. The wheel you see then plays back that exact path.</li>
      <li><b>French rules on zero:</b> with <b>La Partage</b> you get half of an even-money bet back. With <b>En Prison</b> the bet stays on the table for the next spin, and it comes back to you if that spin wins.</li>
      <li>There's a maximum liability per spin (5,000 GC on Salon tables, 50,000 GC on Prestige). If your layout could win more than that, the spin is refused and nothing is taken.</li>
      <li>The strip of past numbers is history only. It has no predictive value.</li>
    </ol>

    <h2>Checking it's fair</h2>
    <p>Before you play, each table shows a <b>commitment</b>, which is a fingerprint of the server's secret seed. Press <b>Rotate & reveal</b> to see the seed, then <b>Verify last round</b>. The verifier re-shuffles the cards (or re-runs the roulette physics) in your browser and checks every card and number.</p>
    <p><a class="btn" href="#/">Back to the lobby</a></p>
  </main>`;
}
