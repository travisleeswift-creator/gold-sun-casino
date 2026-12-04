// roulette-physics.ts: deterministic Q32.32 fixed-point roulette integrator (Anika, station 6).
// Ported from the Gemini 3D prototype. Runs on the server (TableDO) to pick the pocket, and in the browser verifier to re-check it.
// Zero floating-point arithmetic in the physics loop: identical across x86, ARM, Node, and browser.

import { FairStream, sha256Hex } from './fair.ts';

export const EUROPEAN_WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,
  5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
] as const;

export const RED_NUMBERS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

export const PHYSICS_VERSION = 'roulette-fp/1.0.0';

// Q32.32 constants (all pure BigInt integers)
const ONE_Q32 = 1n << 32n;
const TWO_PI_Q32 = 26986075409n; // round(2 * pi * 2^32)
const STEP_HZ = 120n;
const MAX_STEPS = 900; // 7.5 s hard cap
const FORCE_RAMP_STEP = 780;
const MIN_SETTLE_STEP = 540; // 4.5 s floor

// Geometry constants (Q32.32 metres)
export const ROULETTE_PHYSICS_JSON = {
  physics_version: PHYSICS_VERSION,
  step_hz: 120,
  max_steps: MAX_STEPS,
  r_rim_q32: 1803886264, // 0.42 m
  r_cone_outer_q32: 1803886264, // 0.42 m
  r_pocket_outer_q32: 1159641170, // 0.27 m
  r_pocket_inner_q32: 858993459, // 0.20 m
  r_floor_q32: 1009317315, // 0.235 m
  ball_radius_q32: 38654706, // 0.009 m
  diamonds_count: 8,
  pockets_count: 37,
  diamond_restitution_q32: 1932735283, // 0.45
  pocket_restitution_q32: 1503238554, // 0.35
  friction_q32: 515396076, // 0.12
  track_drag_per_step_q32: 11264000, // tuned so track duration ~3.2-5.0s
  omega_crit_q32: 19327352832n.toString(), // 4.5 rad/s
} as const;

export const PHYSICS_CONSTANTS_HASH = sha256Hex(JSON.stringify(ROULETTE_PHYSICS_JSON));

export interface RouletteICs {
  wheelW: number; // mrad/s [2100..2700]
  ballW: number; // mrad/s [18000..28000] (applied opposite)
  releaseA: number; // 0..65535 (1/65536 turn)
  releaseH: number; // 0..40 (0.1mm steps)
  salt: number; // uint32
  wheelPhase: number; // uint32
}

export interface RouletteFrame {
  step: number;
  tMs: number;
  r: number; // metres
  y: number; // metres above pocket floor
  thetaBall: number; // radians
  thetaWheel: number; // radians
  omegaBall: number; // rad/s
}

export interface RouletteImpactEvent {
  step: number;
  tMs: number;
  kind: 'diamond' | 'fret' | 'settle';
  impulse: number;
  pocket?: number;
}

export interface RouletteSimResult {
  ics: RouletteICs;
  pocket: number;
  pocketIndex: number;
  settleStep: number;
  durationMs: number;
  stateHashesEvery10th: string[];
  finalHash: string;
  frames: RouletteFrame[]; // 30 Hz subsampled frames (every 4th step)
  events: RouletteImpactEvent[];
}

export function drawRouletteICs(stream: FairStream): RouletteICs {
  const wheelW = 2100 + stream.int(601);
  const ballW = 18000 + stream.int(10001);
  const releaseA = stream.int(65536);
  const releaseH = stream.int(41);
  const salt = stream.uint32();
  const wheelPhase = stream.uint32();
  return { wheelW, ballW, releaseA, releaseH, salt, wheelPhase };
}

function mulQ32(a: bigint, b: bigint): bigint {
  return (a * b) >> 32n;
}

function mradPerSecToStepQ32(mradPerS: number): bigint {
  // (mrad/s * 2^32) / (1000 * 120)
  return (BigInt(mradPerS) * ONE_Q32) / (1000n * STEP_HZ);
}

function xorshift32(state: number): number {
  let x = state >>> 0;
  if (x === 0) x = 0x6d2b79f5;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

function modTwoPi(angle: bigint): bigint {
  let a = angle % TWO_PI_Q32;
  if (a < 0n) a += TWO_PI_Q32;
  return a;
}

export function simulateRoulette(ics: RouletteICs): RouletteSimResult {
  // All state variables are BigInt Q32.32
  const rRim = BigInt(ROULETTE_PHYSICS_JSON.r_rim_q32);
  const rPocketOuter = BigInt(ROULETTE_PHYSICS_JSON.r_pocket_outer_q32);
  const rPocketInner = BigInt(ROULETTE_PHYSICS_JSON.r_pocket_inner_q32);
  const rFloor = BigInt(ROULETTE_PHYSICS_JSON.r_floor_q32);
  const trackDrag = BigInt(ROULETTE_PHYSICS_JSON.track_drag_per_step_q32);

  // Critical drop angular velocity ~4.5 rad/s per step
  const omegaCrit = (4500n * ONE_Q32) / (1000n * STEP_HZ);

  let r = rRim;
  let vr = 0n;
  let y = (70n * ONE_Q32) / 1000n + (BigInt(ics.releaseH) * ONE_Q32) / 10000n;
  let thetaBall = (BigInt(ics.releaseA) * TWO_PI_Q32) / 65536n;
  let omegaBall = -mradPerSecToStepQ32(ics.ballW); // opposite direction
  let thetaWheel = (BigInt(ics.wheelPhase) * TWO_PI_Q32) / 4294967296n;
  const omegaWheel = mradPerSecToStepQ32(ics.wheelW);

  let prng = ics.salt >>> 0;
  let phase: 'track' | 'cone' | 'rotor' | 'settled' = 'track';
  let settleCounter = 0;
  let settleStep = MAX_STEPS;
  let settlePocketIdx = 0;

  let runningHash = sha256Hex(`${PHYSICS_CONSTANTS_HASH}:${ics.wheelW}:${ics.ballW}:${ics.releaseA}:${ics.releaseH}:${ics.salt}:${ics.wheelPhase}`);
  const stateHashesEvery10th: string[] = [];
  const frames: RouletteFrame[] = [];
  const events: RouletteImpactEvent[] = [];

  const q32ToFloat = (v: bigint) => Number(v) / 4294967296;

  // Record initial frame
  frames.push({
    step: 0,
    tMs: 0,
    r: q32ToFloat(r),
    y: q32ToFloat(y),
    thetaBall: q32ToFloat(thetaBall),
    thetaWheel: q32ToFloat(thetaWheel),
    omegaBall: q32ToFloat(omegaBall) * 120,
  });

  // Gravity radial acceleration per step on 25-degree cone: ~0.00028 m/step^2 in Q32
  const coneGravityR = -(1220000n);
  const diamondR1 = (300n * ONE_Q32) / 1000n;
  const diamondR2 = (400n * ONE_Q32) / 1000n;
  const sector8 = TWO_PI_Q32 / 8n;
  const sector37 = TWO_PI_Q32 / 37n;

  let lastDiamondSector = -1n;
  let lastFretSector = -1n;

  for (let step = 1; step <= MAX_STEPS; step++) {
    thetaWheel = modTwoPi(thetaWheel + omegaWheel);

    if (phase === 'track') {
      // Linear + quadratic track drag
      const absW = omegaBall < 0n ? -omegaBall : omegaBall;
      const decel = trackDrag + (mulQ32(absW, absW) >> 3n);
      if (absW > decel) {
        omegaBall = omegaBall < 0n ? -(absW - decel) : absW - decel;
      } else {
        omegaBall = 0n;
      }
      thetaBall = modTwoPi(thetaBall + omegaBall);

      if (absW <= omegaCrit) {
        phase = 'cone';
        vr = -(4000000n); // drops off rim
      }
    } else if (phase === 'cone') {
      // Descend cone toward pocket ring
      vr += coneGravityR;
      // Extra damping if approaching step limit
      if (step >= FORCE_RAMP_STEP) {
        vr = (vr * 85n) / 100n;
      }
      r += vr;
      thetaBall = modTwoPi(thetaBall + omegaBall);

      // Check diamond deflectors at r in [0.30, 0.40]
      if (r >= diamondR1 && r <= diamondR2) {
        const dSec = thetaBall / sector8;
        const localFrac = thetaBall % sector8;
        if (dSec !== lastDiamondSector && localFrac < (sector8 / 10n)) {
          lastDiamondSector = dSec;
          prng = xorshift32(prng);
          const jitter = BigInt((prng % 1001) - 500);
          vr = -mulQ32(vr, BigInt(ROULETTE_PHYSICS_JSON.diamond_restitution_q32)) - 1500000n;
          omegaBall = (omegaBall * (880n + (jitter / 5n))) / 1000n;
          events.push({
            step,
            tMs: Math.round((step * 1000) / 120),
            kind: 'diamond',
            impulse: 0.7,
          });
        }
      }

      // Compute cone height y linearly from r_pocket_outer (y=0) to r_rim (y=0.070)
      const frac = ((r - rPocketOuter) * ONE_Q32) / (rRim - rPocketOuter);
      y = frac > 0n ? mulQ32(frac, (70n * ONE_Q32) / 1000n) : 0n;

      if (r <= rPocketOuter) {
        phase = 'rotor';
        r = rPocketOuter - 1000000n;
        y = 0n;
      }
    } else if (phase === 'rotor') {
      // Bounce & rattle inside pocket ring relative to rotating rotor
      const relAngle = modTwoPi(thetaBall - thetaWheel);
      const fretSec = relAngle / sector37;
      if (fretSec !== lastFretSector) {
        lastFretSector = fretSec;
        prng = xorshift32(prng);
        // Fret collision dampens relative angular speed toward wheel speed
        const relW = omegaBall - omegaWheel;
        const dampedRelW = -(mulQ32(relW, BigInt(ROULETTE_PHYSICS_JSON.pocket_restitution_q32)));
        const saltBump = BigInt((prng % 401) - 200) * 15000n;
        omegaBall = omegaWheel + dampedRelW + (step < FORCE_RAMP_STEP ? saltBump : 0n);

        if (events.length < 48) {
          events.push({
            step,
            tMs: Math.round((step * 1000) / 120),
            kind: 'fret',
            impulse: Math.min(1, Number(relW < 0n ? -relW : relW) / 200000000),
          });
        }
      }

      // Friction toward wheel speed and radial floor
      const relW = omegaBall - omegaWheel;
      const dampNum = step >= FORCE_RAMP_STEP ? 80n : 94n;
      omegaBall = omegaWheel + (relW * dampNum) / 100n;
      thetaBall = modTwoPi(thetaBall + omegaBall);

      const dr = rFloor - r;
      vr = (vr * 82n) / 100n + (dr >> 4n);
      r += vr;
      if (r < rPocketInner) {
        r = rPocketInner;
        vr = -vr / 2n;
      }
      if (r > rPocketOuter) {
        r = rPocketOuter;
        vr = -vr / 2n;
      }
      y = 0n;

      const absRelW = relW < 0n ? -relW : relW;
      const absVr = vr < 0n ? -vr : vr;
      const settleEpsW = (400n * ONE_Q32) / (1000n * STEP_HZ); // 0.4 rad/s
      const settleEpsVr = 1500000n;

      if (step >= MIN_SETTLE_STEP && absRelW < settleEpsW && absVr < settleEpsVr) {
        settleCounter++;
      } else {
        settleCounter = 0;
      }

      if (settleCounter >= 24 || step === MAX_STEPS) {
        phase = 'settled';
        settleStep = step;
        const finalRel = modTwoPi(thetaBall - thetaWheel);
        settlePocketIdx = Number((finalRel * 37n) / TWO_PI_Q32) % 37;
        // Snap ball cleanly to settled pocket center
        const pocketCenterRel = (BigInt(settlePocketIdx) * TWO_PI_Q32 + TWO_PI_Q32 / 2n) / 37n;
        thetaBall = modTwoPi(thetaWheel + pocketCenterRel);
        r = rFloor;
        y = 0n;
        omegaBall = omegaWheel;
        events.push({
          step,
          tMs: Math.round((step * 1000) / 120),
          kind: 'settle',
          impulse: 0.9,
          pocket: EUROPEAN_WHEEL_ORDER[settlePocketIdx],
        });
      }
    } else if (phase === 'settled') {
      thetaBall = modTwoPi(thetaBall + omegaWheel);
    }

    if (step % 10 === 0) {
      runningHash = sha256Hex(`${runningHash}|${step}|${r}|${thetaBall}|${thetaWheel}|${omegaBall}`);
      stateHashesEvery10th.push(runningHash);
    }

    if (step % 4 === 0 || phase === 'settled') {
      frames.push({
        step,
        tMs: Math.round((step * 1000) / 120),
        r: q32ToFloat(r),
        y: q32ToFloat(y),
        thetaBall: q32ToFloat(thetaBall),
        thetaWheel: q32ToFloat(thetaWheel),
        omegaBall: q32ToFloat(omegaBall) * 120,
      });
    }

    if (phase === 'settled' && step >= settleStep + 12) {
      break;
    }
  }

  const pocket = EUROPEAN_WHEEL_ORDER[settlePocketIdx];
  const finalHash = stateHashesEvery10th[stateHashesEvery10th.length - 1] ?? runningHash;

  return {
    ics,
    pocket,
    pocketIndex: settlePocketIdx,
    settleStep,
    durationMs: Math.round((settleStep * 1000) / 120),
    stateHashesEvery10th,
    finalHash,
    frames,
    events,
  };
}
