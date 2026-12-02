// tables.ts — the always-on table set for the v1 test build.
import { BJ_BANDS, BJ_VARIANTS, type BJVariantId } from './blackjack.ts';
import { R_BANDS, type RBand, type RWheel } from './roulette.ts';

export interface HoldemFormat { id: string; label: string; seats: number; sb: number; bb: number; minBuyBB: number; maxBuyBB: number; personas: string[] }
export const HOLDEM_FORMATS: Record<string, HoldemFormat> = {
  'he-6max': { id: 'he-6max', label: "No-Limit Hold'em · 6-max · 25/50 (default)", seats: 6, sb: 25, bb: 50, minBuyBB: 40, maxBuyBB: 200, personas: ['mira', 'chen', 'lila', 'anton', 'rosa'] },
  'he-9max': { id: 'he-9max', label: "No-Limit Hold'em · 9-max · 50/100", seats: 9, sb: 50, bb: 100, minBuyBB: 40, maxBuyBB: 200, personas: ['mira', 'anton', 'lila', 'jonah', 'rosa', 'chen', 'idris', 'sabine'] },
  'he-hu': { id: 'he-hu', label: "No-Limit Hold'em · heads-up · 100/200", seats: 2, sb: 100, bb: 200, minBuyBB: 40, maxBuyBB: 200, personas: ['mira'] },
};

export type TableInfo =
  | { kind: string; game: 'blackjack'; label: string; variant: BJVariantId; band: number; min: number; max: number }
  | { kind: string; game: 'holdem'; label: string; format: string }
  | { kind: string; game: 'roulette'; label: string; wheel: RWheel; band: RBand };

export const TABLES: TableInfo[] = [];
for (const v of Object.keys(BJ_VARIANTS) as BJVariantId[]) BJ_BANDS.forEach((b, i) =>
  TABLES.push({ kind: `bj-${v}-${i + 1}`, game: 'blackjack', label: `${BJ_VARIANTS[v].label} · ${b.min.toLocaleString('en-GB')}–${b.max.toLocaleString('en-GB')} GC`, variant: v, band: i, min: b.min, max: b.max }));
for (const f of Object.values(HOLDEM_FORMATS)) TABLES.push({ kind: f.id, game: 'holdem', label: f.label, format: f.id });
for (const w of ['european', 'french'] as RWheel[]) for (const b of ['salon', 'prestige'] as RBand[])
  TABLES.push({ kind: `rl-${w}-${b}`, game: 'roulette', label: `${w === 'french' ? 'French' : 'European'} single-zero · ${R_BANDS[b].label}`, wheel: w, band: b });

export const tableInfo = (kind: string) => TABLES.find(t => t.kind === kind) ?? null;
