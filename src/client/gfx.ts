// gfx.ts: glue between the pages and the 3D stage + sound. Pages call these; nothing here talks to the server.
import { gfxMode, setStage, onWheelEvent, info, GFX_KEY, type CameraRail, type StageState } from './scene/stage-state.ts';
import { soundEngine, DEFAULT_AUDIO_SETTINGS } from './scene/sound.ts';

export { setStage, info as stageInfo };
export const is3d = () => info.mode === '3d';

export function bootGfx() {
  const el = document.getElementById('stage');
  const want3d = gfxMode() === '3d' && !!el;
  info.mode = want3d ? '3d' : '2d';
  document.documentElement.classList.toggle('gfx-3d', want3d);
  document.documentElement.classList.toggle('gfx-2d', !want3d);
  // three.js is a separate chunk: 2D devices never download it
  if (want3d) import('./scene/stage.ts').then(m => m.startStage(el!)).catch(e => {
    info.mode = '2d'; info.error = String(e);
    document.documentElement.classList.remove('gfx-3d'); document.documentElement.classList.add('gfx-2d');
  });
  onWheelEvent((kind, impulse) => { if (!soundOn()) return; if (kind === 1) soundEngine.playDiamondTick(impulse); else if (kind === 2) soundEngine.playFretTick(impulse); else soundEngine.playSettleKnock(); });
}
export function setRail(rail: CameraRail) {
  setStage({ rail });
  document.documentElement.classList.toggle('stage-off', rail === 'off');
}
export function setGfx(mode: '3d' | '2d') { localStorage.setItem(GFX_KEY, mode); location.reload(); }
export const gfxPref = () => (localStorage.getItem(GFX_KEY) === '2d' ? '2d' : '3d');

// Sound is off until the player turns it on (it then follows the iPhone ringer switch via audioSession "ambient").
export const soundOn = () => localStorage.getItem('gsc.sound') === '1';
export function setSound(on: boolean) {
  localStorage.setItem('gsc.sound', on ? '1' : '0');
  if (on) soundEngine.unlock();
  soundEngine.updateSettings({ ...DEFAULT_AUDIO_SETTINGS, muted: !on });
}
export const sfx = {
  chip: () => soundOn() && soundEngine.playChipClack(),
  card: () => soundOn() && soundEngine.playCardSnap(),
  win: () => soundOn() && soundEngine.playWinChime(),
  bell: () => soundOn() && soundEngine.playSoftBell(),
  drop: () => soundOn() && soundEngine.pocketDrop(1500),
};
export type { StageState };
