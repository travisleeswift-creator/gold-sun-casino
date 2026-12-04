import * as THREE from 'three';
// Procedural canvas textures, ported from the Gemini 3D prototype (scene/textures.ts). No image downloads.
import { WHEEL_ORDER as EUROPEAN_WHEEL_ORDER, REDS as RED_NUMBERS } from '../../shared/roulette.ts';

const cache = new Map<string, THREE.CanvasTexture>();

function finalizeTex(canvas: HTMLCanvasElement, key: string, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cache.set(key, tex);
  return tex;
}

export function getWoodTexture(): THREE.CanvasTexture {
  const key = 'wood-walnut';
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#4B2412';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 2) {
    const wave = Math.sin(y * 0.05) * 14 + Math.cos(y * 0.13) * 6;
    ctx.strokeStyle = y % 6 === 0 ? 'rgba(28, 12, 5, 0.42)' : 'rgba(110, 58, 28, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(170, y + wave, 340, y - wave, 512, y);
    ctx.stroke();
  }
  return finalizeTex(c, key);
}

export function getFloorTexture(): THREE.CanvasTexture {
  const key = 'floor-navy-brass';
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0D1526';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle tile stone variation
  for (let x = 0; x < 4; x++) {
    for (let y = 0; y < 4; y++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? 'rgba(22, 34, 58, 0.45)' : 'rgba(12, 20, 38, 0.55)';
      ctx.fillRect(x * 128 + 2, y * 128 + 2, 124, 124);
    }
  }
  ctx.strokeStyle = 'rgba(242, 163, 58, 0.16)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }
  const tex = finalizeTex(c, key);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 6);
  return tex;
}

export function getWheelNumberRingTexture(): THREE.CanvasTexture {
  const key = 'wheel-ring-37';
  if (cache.has(key)) return cache.get(key)!;
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 492;
  const innerR = 305;
  const step = (Math.PI * 2) / 37;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#141923';
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.fill();

  EUROPEAN_WHEEL_ORDER.forEach((num, idx) => {
    const a0 = idx * step - Math.PI / 2;
    const a1 = a0 + step;
    const mid = (a0 + a1) / 2;

    ctx.beginPath();
    ctx.arc(cx, cy, outerR - 8, a0, a1);
    ctx.arc(cx, cy, innerR, a1, a0, true);
    ctx.closePath();

    if (num === 0) {
      ctx.fillStyle = '#156042';
    } else if (RED_NUMBERS.has(num)) {
      ctx.fillStyle = '#BA2D25';
    } else {
      ctx.fillStyle = '#131823';
    }
    ctx.fill();

    // Hatching overlay on zero for colour-blind clarity
    if (num === 0) {
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(244, 239, 228, 0.24)';
      ctx.lineWidth = 3;
      for (let d = -outerR; d < outerR; d += 14) {
        ctx.beginPath();
        ctx.moveTo(cx + d, cy - outerR);
        ctx.lineTo(cx + d + 120, cy + outerR);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Gold fret radial border
    ctx.strokeStyle = '#D99E46';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a0) * innerR, cy + Math.sin(a0) * innerR);
    ctx.lineTo(cx + Math.cos(a0) * (outerR - 6), cy + Math.sin(a0) * (outerR - 6));
    ctx.stroke();

    // Crisp numeral
    ctx.save();
    ctx.translate(cx + Math.cos(mid) * 412, cy + Math.sin(mid) * 412);
    ctx.rotate(mid + Math.PI / 2);
    ctx.fillStyle = '#F4EFE4';
    ctx.font = '700 32px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), 0, 0);
    ctx.restore();
  });

  // Inner brass ring
  ctx.strokeStyle = '#F2A33A';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.stroke();

  return finalizeTex(c, key);
}

export function getRouletteFeltTexture(feltTint = '#125A3C'): THREE.CanvasTexture {
  const key = `rl-felt-${feltTint}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = feltTint;
  ctx.fillRect(0, 0, 1024, 512);

  // Subtle radial vignette
  const grad = ctx.createRadialGradient(512, 256, 60, 512, 256, 560);
  grad.addColorStop(0, 'rgba(255,255,255,0.06)');
  grad.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  // Betting grid outline
  ctx.strokeStyle = 'rgba(242, 163, 58, 0.72)';
  ctx.lineWidth = 3;
  ctx.strokeRect(120, 92, 780, 270);

  // Zero box
  ctx.fillStyle = '#176E4A';
  ctx.fillRect(120, 92, 72, 270);
  ctx.strokeRect(120, 92, 72, 270);
  ctx.fillStyle = '#F4EFE4';
  ctx.font = '700 44px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('0', 156, 227);

  // 12x3 cells
  const cellW = 708 / 12;
  const cellH = 270 / 3;
  for (let col = 0; col < 12; col++) {
    for (let row = 0; row < 3; row++) {
      const n = col * 3 + (3 - row);
      const x = 192 + col * cellW;
      const y = 92 + row * cellH;
      ctx.fillStyle = RED_NUMBERS.has(n) ? '#A32A23' : '#121824';
      ctx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);
      ctx.strokeStyle = 'rgba(242, 163, 58, 0.65)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cellW, cellH);
      ctx.fillStyle = '#F4EFE4';
      ctx.font = '700 24px "JetBrains Mono", monospace';
      ctx.fillText(String(n), x + cellW / 2, y + cellH / 2);
    }
  }

  // Play money legend on felt
  ctx.fillStyle = 'rgba(244, 239, 228, 0.72)';
  ctx.font = '600 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('EUROPEAN & FRENCH SINGLE-ZERO  ·  PLAY MONEY — NO REAL VALUE', 512, 430);

  return finalizeTex(c, key);
}

export function getBlackjackFeltTexture(feltTint = '#125A3C'): THREE.CanvasTexture {
  const key = `bj-felt-${feltTint}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 640;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = feltTint;
  ctx.fillRect(0, 0, 1024, 640);

  const grad = ctx.createRadialGradient(512, 160, 40, 512, 280, 560);
  grad.addColorStop(0, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 640);

  // Semicircular insurance arc
  ctx.strokeStyle = 'rgba(242, 163, 58, 0.78)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(512, 120, 320, 0.14 * Math.PI, 0.86 * Math.PI);
  ctx.stroke();

  ctx.fillStyle = '#F4EFE4';
  ctx.font = '700 28px "Cormorant Garamond", serif';
  ctx.textAlign = 'center';
  ctx.fillText('BLACKJACK PAYS 3 TO 2', 512, 238);
  ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = 'rgba(242, 163, 58, 0.9)';
  ctx.fillText('INSURANCE PAYS 2 TO 1  ·  PLAY MONEY — NO REAL VALUE', 512, 274);

  // 3 active betting circles
  [-382, -191, 0, 191, 382].forEach((dx, i) => {   // five seats, matching the HUD boxes and stage.ts card positions
    ctx.strokeStyle = 'rgba(242, 163, 58, 0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(512 + dx, 468, 38, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(244, 239, 228, 0.6)';
    ctx.font = '600 14px "JetBrains Mono", monospace';
    ctx.fillText(`BOX ${i + 1}`, 512 + dx, 534);
  });

  return finalizeTex(c, key);
}

export function getHoldemFeltTexture(feltTint = '#6B1D2A'): THREE.CanvasTexture {
  const key = `pk-felt-${feltTint}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 640;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = feltTint;
  ctx.fillRect(0, 0, 1024, 640);

  const grad = ctx.createRadialGradient(512, 320, 50, 512, 320, 500);
  grad.addColorStop(0, 'rgba(255, 220, 180, 0.08)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.36)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 640);

  // Inner brass betting rail line
  ctx.strokeStyle = 'rgba(242, 163, 58, 0.72)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(120, 105, 784, 430, 200);
  ctx.stroke();

  // Sun crest watermark
  ctx.strokeStyle = 'rgba(242, 163, 58, 0.25)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(512, 320, 72, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(244, 239, 228, 0.78)';
  ctx.font = '700 24px "Cormorant Garamond", serif';
  ctx.textAlign = 'center';
  ctx.fillText('GOLD SUN HOLD\'EM ROOM', 512, 180);
  ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = 'rgba(242, 163, 58, 0.85)';
  ctx.fillText('PLAY MONEY — NO REAL VALUE', 512, 466);

  return finalizeTex(c, key);
}

// Cards are our two-character codes ("Ah", "Tc"). The prototype indexed suit glyphs in the wrong order
// (clubs drew a spade, hearts a diamond); here the glyph comes straight from the suit letter.
const SUIT_GLYPH: Record<string, string> = { s: '\u2660', h: '\u2665', d: '\u2666', c: '\u2663' };
export function getCardFaceTexture(code: string): THREE.CanvasTexture {
  const key = `card-${code}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 356;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#F7F3EA'; ctx.fillRect(0, 0, 256, 356);
  ctx.strokeStyle = '#C9BBA3'; ctx.lineWidth = 6; ctx.strokeRect(6, 6, 244, 344);
  const suit = code[1], isRed = suit === 'h' || suit === 'd';
  ctx.fillStyle = isRed ? '#B92924' : '#131926';
  const rStr = code[0] === 'T' ? '10' : code[0], sStr = SUIT_GLYPH[suit] ?? '?';
  ctx.font = '700 64px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(rStr, 20, 70);
  ctx.font = '700 48px sans-serif'; ctx.fillText(sStr, 24, 122);
  ctx.font = '700 120px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(sStr, 140, 220);
  return finalizeTex(c, key);
}

export function getCardBackTexture(): THREE.CanvasTexture {
  const key = 'card-back-gold-sun';
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 356;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0F1B30';
  ctx.fillRect(0, 0, 256, 356);
  ctx.strokeStyle = '#F2A33A';
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, 228, 328);
  ctx.strokeStyle = 'rgba(242, 163, 58, 0.4)';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, 208, 308);
  ctx.beginPath();
  ctx.arc(128, 178, 46, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#F2A33A';
  ctx.beginPath();
  ctx.arc(128, 178, 14, 0, Math.PI * 2);
  ctx.fill();
  return finalizeTex(c, key);
}

export function getPlaqueTexture(): THREE.CanvasTexture {
  const key = 'arch-plaque-play-money';
  if (cache.has(key)) return cache.get(key)!;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0B1220';
  ctx.fillRect(0, 0, 1024, 192);
  ctx.strokeStyle = '#F2A33A';
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, 1004, 172);
  ctx.fillStyle = '#F4EFE4';
  ctx.font = '700 48px "Cormorant Garamond", serif';
  ctx.textAlign = 'center';
  ctx.fillText('GOLD SUN CASINO', 512, 78);
  ctx.fillStyle = '#F2A33A';
  ctx.font = '700 26px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('PLAY MONEY — NO REAL VALUE  ·  18+ NIGHT HOUSE', 512, 134);
  return finalizeTex(c, key);
}
