// stage-state.ts: three-free state shared by the pages and the 3D stage, so the 3D code (three.js) can load lazily.
export type CameraRail = 'lobby' | 'blackjack' | 'holdem' | 'roulette' | 'roulette_dolly' | 'off';
export interface StageState {
  rail: CameraRail;
  bj: { dealer: string[]; boxes: { seat: number; hands: string[][]; active?: boolean }[] };
  pk: { seats: number; board: string[]; cards: (string[] | null)[]; pot: number; button: number; toAct: number; folded: boolean[] };
  rl: { frames: number[][] | null; events?: number[][]; startedAt: number | null; pocket: number | null };
}
export const S: StageState = {
  rail: 'lobby',
  bj: { dealer: [], boxes: [] },
  pk: { seats: 6, board: [], cards: [], pot: 0, button: -1, toAct: -1, folded: [] },
  rl: { frames: null, startedAt: null, pocket: null },
};
export const flags = { dirty: true };
export function setStage(p: Partial<StageState>) { Object.assign(S, p); flags.dirty = true; }

export const GFX_KEY = 'gsc.gfx';
export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}
export function gfxMode(): '3d' | '2d' {
  const v = localStorage.getItem(GFX_KEY);
  if (v === '2d') return '2d';
  return webglAvailable() ? '3d' : '2d';
}
export const reduced = () => document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Debug/test surface (read-only facts about what is on screen). */
export const info = {
  mode: '2d' as '3d' | '2d', renderer: '', software: false, frames: 0, fps: 0, pixelRatio: 1, rail: 'lobby' as CameraRail,
  rouletteAnimating: false, ballPocket: null as number | null, ballSettledPocket: null as number | null, error: '',
};
(window as any).__gsc3d = info;

export const hooks: { wheel: ((kind: number, impulse: number) => void) | null } = { wheel: null };
export function onWheelEvent(f: (kind: number, impulse: number) => void) { hooks.wheel = f; }

