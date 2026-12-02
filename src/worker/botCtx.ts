// botCtx.ts — the ONLY place ctx.mcSeed is assigned. delay/action words at k=0 (words 0,1); mcSeed = k=1 words 0–3.
import { FairStream } from '../shared/fair.ts';
import { botCursor, BOT_MAX_DECISIONS } from '../shared/fair.config.ts';
import type { BotCtx } from '../shared/bots/engine.ts';

export class FairInvariantError extends Error {}
export function buildBotCtx(s: FairStream, seat: number, decisionIdx: number): BotCtx & { cursor0: number; cursor1: number } {
  if (decisionIdx >= BOT_MAX_DECISIONS) throw new FairInvariantError('decision_idx_overrun');
  const c0 = botCursor(seat, decisionIdx, 0);
  const c1 = botCursor(seat, decisionIdx, 1);
  return {
    decisionIdx, cursor0: c0, cursor1: c1,
    delayU32: s.u32At(c0, 0),
    actionU32: s.u32At(c0, 1),
    mcSeed: [s.u32At(c1, 0), s.u32At(c1, 1), s.u32At(c1, 2), s.u32At(c1, 3)] as const,   // k=2,3 never drawn
  };
}
