// stage.ts: the 3D casino hall (three.js), ported from the Gemini prototype's CasinoCanvas.tsx into a framework-free module.
// It is a pure renderer: it draws whatever public state the pages hand it (server views and the server's roulette
// trajectory). It never draws a card the server hasn't sent, and it never decides an outcome.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { WHEEL_ORDER } from '../../shared/roulette.ts';
import { S, flags, info, hooks, reduced, type CameraRail } from './stage-state.ts';
export type { CameraRail };
import {
  getBlackjackFeltTexture, getCardBackTexture, getCardFaceTexture, getFloorTexture, getHoldemFeltTexture,
  getPlaqueTexture, getRouletteFeltTexture, getWheelNumberRingTexture, getWoodTexture,
} from './textures.ts';

const CAMERA_RAILS: Record<Exclude<CameraRail, 'off'>, { pos: [number, number, number]; look: [number, number, number] }> = {
  lobby: { pos: [0, 3.6, 8.8], look: [0, 1.7, -2.5] },
  blackjack: { pos: [0, 3.1, -7.0], look: [0, 0.75, -11.1] },
  holdem: { pos: [8.4, 3.3, 0], look: [12.8, 0.75, 0] },
  roulette: { pos: [-8.7, 3.3, 0.35], look: [-12.6, 0.9, 0.35] },
  roulette_dolly: { pos: [-10.45, 2.8, 0.94], look: [-12.6, 0.92, 0.94] },   // wheel centre is at world (-12.6, 0.92, 0.94)
};
const PORTRAIT_RAILS: Partial<typeof CAMERA_RAILS> = {   // phones: pull back so the whole table fits a tall, narrow frame
  blackjack: { pos: [0, 4.6, -5.4], look: [0, 0.75, -11.0] },
  holdem: { pos: [7.4, 4.6, 0], look: [12.8, 0.75, 0] },
  roulette: { pos: [-8.2, 4.2, 0.6], look: [-12.6, 0.9, 0.6] },
  roulette_dolly: { pos: [-10.0, 3.55, 0.94], look: [-12.6, 0.92, 0.94] },
  lobby: { pos: [0, 4.2, 12.5], look: [0, 1.8, -2.5] },
};

let started = false;

function makeCardMesh(code: string | null) {
  const faceUp = !!code && code !== '??';
  const geo = new THREE.BoxGeometry(0.14, 0.004, 0.2);
  const mat = new THREE.MeshStandardMaterial({ map: faceUp ? getCardFaceTexture(code!) : getCardBackTexture(), roughness: 0.45, metalness: 0.04 });
  return new THREE.Mesh(geo, mat);
}
function clearGroup(g: THREE.Group) {
  while (g.children.length) {
    const ch = g.children[0] as THREE.Mesh; g.remove(ch);
    ch.geometry?.dispose();
    const m = ch.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(m)) m.forEach(x => x.dispose()); else if (m && !(m as any).__shared) m.dispose();
  }
}

export function startStage(container: HTMLElement) {
  if (started) return; started = true;
  info.mode = '3d';
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); }
  catch (e) { info.mode = '2d'; info.error = String(e); document.documentElement.classList.remove('gfx-3d'); document.documentElement.classList.add('gfx-2d'); return; }
  let lowGfx = false;
  try {
    const gl = renderer.getContext(); const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    info.renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    lowGfx = /SwiftShader|llvmpipe|Software|softpipe/i.test(info.renderer);
  } catch { /* ignore */ }
  info.software = lowGfx;
  let pixelRatio = lowGfx ? 0.75 : Math.min(window.devicePixelRatio || 1, 2);
  info.pixelRatio = pixelRatio;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !lowGfx;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0B1220');
  scene.fog = new THREE.FogExp2('#0B1220', 0.022);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 80);
  const R: { bjGroup?: THREE.Group; pkGroup?: THREE.Group; bjFeltMat?: THREE.MeshStandardMaterial; rlFeltMat?: THREE.MeshStandardMaterial; pkFeltMat?: THREE.MeshStandardMaterial } = {};
  // Lighting — Gold-Sun Skylight key + cool architectural hemisphere + wing accents
  const hemi = new THREE.HemisphereLight('#78A6E8', '#151E32', 0.65);
  scene.add(hemi);

  const sunLight = new THREE.SpotLight('#F6B958', 58, 36, Math.PI * 0.28, 0.55, 1.4);
  sunLight.position.set(0, 11.5, 0);
  sunLight.target.position.set(0, 0, 0);
  if (!lowGfx) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
  }
  scene.add(sunLight, sunLight.target);

  // Wing warm table lights + architectural neon signage
  const makeWingLight = (x: number, z: number, color: string) => {
    const p = new THREE.PointLight(color, 12, 16, 1.5);
    p.position.set(x, 3.6, z);
    scene.add(p);
  };
  makeWingLight(0, -11.3, '#E8FBFF'); // Blackjack pit overhead
  makeWingLight(12.8, 0, '#FFE8D4'); // Poker room pendant
  makeWingLight(-12.6, 0, '#F5EBFF'); // Roulette salon

  const woodMat = new THREE.MeshStandardMaterial({
    map: getWoodTexture(),
    roughness: 0.42,
    metalness: 0.08,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: '#F2A33A',
    roughness: 0.26,
    metalness: 0.88,
  });
  const navyWallMat = new THREE.MeshStandardMaterial({
    color: '#101A2E',
    roughness: 0.72,
    metalness: 0.14,
  });

  // 40m x 28m Cross-Plan Floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(44, 32),
    new THREE.MeshStandardMaterial({ map: getFloorTexture(), roughness: 0.36, metalness: 0.22 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = !lowGfx;
  scene.add(floor);

  // Brass Sun Floor Inlay & Skylight Shaft
  const floorInlay = new THREE.Mesh(new THREE.RingGeometry(2.6, 2.82, 64), brassMat);
  floorInlay.rotation.x = -Math.PI / 2;
  floorInlay.position.y = 0.01;
  scene.add(floorInlay);

  const floorPool = new THREE.Mesh(
    new THREE.CircleGeometry(2.55, 48),
    new THREE.MeshBasicMaterial({ color: '#F2A33A', transparent: true, opacity: 0.12 })
  );
  floorPool.rotation.x = -Math.PI / 2;
  floorPool.position.y = 0.008;
  scene.add(floorPool);

  const sunShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(2.8, 3.6, 10.5, 32, 1, true),
    new THREE.MeshBasicMaterial({
      color: '#F2A33A',
      transparent: true,
      opacity: 0.055,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  sunShaft.position.y = 5.4;
  scene.add(sunShaft);

  // Skylight Oculus Ring
  const skylight = new THREE.Mesh(new THREE.TorusGeometry(3.0, 0.16, 12, 48), brassMat);
  skylight.rotation.x = Math.PI / 2;
  skylight.position.y = 10.8;
  scene.add(skylight);

  // Architectural Walls & Wing Arches
  const addArch = (x: number, z: number, rotY: number, accentHex: string) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.rotation.y = rotY;
    const colGeo = new THREE.BoxGeometry(0.45, 5.2, 0.65);
    const left = new THREE.Mesh(colGeo, navyWallMat);
    left.position.set(-2.9, 2.6, 0);
    const right = new THREE.Mesh(colGeo, navyWallMat);
    right.position.set(2.9, 2.6, 0);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.65, 0.7), navyWallMat);
    lintel.position.set(0, 5.2, 0);
    const neonStrip = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.09, 0.1),
      new THREE.MeshBasicMaterial({ color: accentHex })
    );
    neonStrip.position.set(0, 4.92, 0.34);
    grp.add(left, right, lintel, neonStrip);
    scene.add(grp);

    // Floor guide path from central inlay
    const pathLen = Math.hypot(x, z) - 3.2;
    if (pathLen > 0) {
      const path = new THREE.Mesh(
        new THREE.PlaneGeometry(0.18, pathLen),
        new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.45 })
      );
      path.rotation.x = -Math.PI / 2;
      path.rotation.z = rotY;
      path.position.set(x * 0.48, 0.012, z * 0.48);
      scene.add(path);
    }
  };

  addArch(0, -6.5, 0, '#3DE0FF'); // North Blackjack Pit (Cyan)
  addArch(7.4, 0, -Math.PI / 2, '#FF3DBE'); // East Poker Room (Magenta)
  addArch(-7.4, 0, Math.PI / 2, '#8B5CFF'); // West Roulette Salon (Violet)

  // Central Hall Plaque ("PLAY MONEY — NO REAL VALUE")
  const plaque = new THREE.Mesh(
    new THREE.PlaneGeometry(5.0, 0.94),
    new THREE.MeshStandardMaterial({ map: getPlaqueTexture(), roughness: 0.35 })
  );
  plaque.position.set(0, 6.25, -6.2);
  scene.add(plaque);

  // Mezzanine Balcony (South, Warm Amber Alcove)
  const mezzDeck = new THREE.Mesh(new THREE.BoxGeometry(14, 0.3, 4.4), navyWallMat);
  mezzDeck.position.set(0, 4.2, 11.4);
  const mezzRail = new THREE.Mesh(new THREE.BoxGeometry(14, 0.12, 0.14), brassMat);
  mezzRail.position.set(0, 5.1, 9.28);
  scene.add(mezzDeck, mezzRail);

  // =====================================================
  // 1. NORTH PIT — BLACKJACK TABLE (0, 0, -11.3)
  // =====================================================
  const bjRoot = new THREE.Group();
  bjRoot.position.set(0, 0, -11.3);
  const bjPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.78, 24), woodMat);
  bjPedestal.position.y = 0.39;
  const bjBase = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 1.9), woodMat);
  bjBase.position.y = 0.8;
  const bjFeltMat = new THREE.MeshStandardMaterial({
    map: getBlackjackFeltTexture('#125A3C'),
    roughness: 0.84,
  });
  R.bjFeltMat = bjFeltMat;
  const bjFelt = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.04, 1.65), bjFeltMat);
  bjFelt.position.y = 0.87;
  const bjRail = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.11, 12, 40, Math.PI), woodMat);
  bjRail.rotation.x = Math.PI / 2;
  bjRail.position.set(0, 0.9, -0.5);
  // Shoe
  const shoeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.34), navyWallMat);
  shoeMesh.position.set(1.05, 0.96, -0.45);
  shoeMesh.rotation.y = -0.35;
  bjRoot.add(bjPedestal, bjBase, bjFelt, bjRail, shoeMesh);

  const bjCardsGrp = new THREE.Group();
  bjRoot.add(bjCardsGrp);
  R.bjGroup = bjCardsGrp;
  scene.add(bjRoot);

  // =====================================================
  // 2. EAST ROOM — TEXAS HOLD'EM TABLE (12.8, 0, 0)
  // =====================================================
  const pkRoot = new THREE.Group();
  pkRoot.position.set(12.8, 0, 0);
  pkRoot.rotation.y = -Math.PI / 2;
  const pkPed = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.25, 0.78, 24), woodMat);
  pkPed.position.y = 0.39;
  const pkSlab = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.12, 36), woodMat);
  pkSlab.scale.set(1.35, 1, 0.82);
  pkSlab.position.y = 0.82;
  const pkFeltMat = new THREE.MeshStandardMaterial({
    map: getHoldemFeltTexture('#6B1D2A'),
    roughness: 0.85,
  });
  R.pkFeltMat = pkFeltMat;
  const pkFelt = new THREE.Mesh(new THREE.CylinderGeometry(1.58, 1.58, 0.04, 36), pkFeltMat);
  pkFelt.scale.set(1.32, 1, 0.78);
  pkFelt.position.y = 0.89;
  const pkRim = new THREE.Mesh(new THREE.TorusGeometry(1.64, 0.11, 14, 48), woodMat);
  pkRim.rotation.x = Math.PI / 2;
  pkRim.scale.set(1.32, 0.78, 1);
  pkRim.position.y = 0.92;
  // Brass pendant shade
  const pendant = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.35, 24, 1, true), brassMat);
  pendant.position.y = 2.65;
  pkRoot.add(pkPed, pkSlab, pkFelt, pkRim, pendant);

  const pkDynamicGrp = new THREE.Group();
  pkRoot.add(pkDynamicGrp);
  R.pkGroup = pkDynamicGrp;
  scene.add(pkRoot);

  // =====================================================
  // 3. WEST SALON — EUROPEAN/FRENCH ROULETTE (-12.6, 0, 0)
  // =====================================================
  const rlRoot = new THREE.Group();
  rlRoot.position.set(-12.6, 0, 0);
  rlRoot.rotation.y = Math.PI / 2;

  const rlPed = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.2, 0.78, 24), woodMat);
  rlPed.position.y = 0.39;
  const rlTableTop = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 1.75), woodMat);
  rlTableTop.position.set(0.35, 0.82, 0);
  const rlFeltMat = new THREE.MeshStandardMaterial({
    map: getRouletteFeltTexture('#125A3C'),
    roughness: 0.86,
  });
  R.rlFeltMat = rlFeltMat;
  const rlFelt = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.04, 1.35), rlFeltMat);
  rlFelt.position.set(0.88, 0.9, 0);
  rlRoot.add(rlPed, rlTableTop, rlFelt);

  // Composite Roulette Wheel centered at (-0.76, 0.92, 0) in rlRoot
  const wheelGroup = new THREE.Group();
  wheelGroup.position.set(-0.76, 0.92, 0);
  wheelGroup.scale.setScalar(1.24);

  // Outer walnut bowl base + open wall + inward-sloping cone + brass rim
  const bowlBase = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.43, 0.04, 48), woodMat);
  bowlBase.position.y = 0.01;
  const bowlWall = new THREE.Mesh(
    new THREE.CylinderGeometry(0.51, 0.45, 0.12, 48, 1, true),
    new THREE.MeshStandardMaterial({ map: getWoodTexture(), roughness: 0.42, metalness: 0.08, side: THREE.DoubleSide })
  );
  bowlWall.position.y = 0.07;
  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.042, 12, 48), brassMat);
  rimRing.rotation.x = Math.PI / 2;
  rimRing.position.y = 0.115;
  const coneMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.445, 0.28, 0.065, 48, 1, true),
    new THREE.MeshStandardMaterial({ color: '#47220F', roughness: 0.36, metalness: 0.1, side: THREE.DoubleSide })
  );
  coneMesh.position.y = 0.068;
  wheelGroup.add(bowlBase, bowlWall, rimRing, coneMesh);

  // 8 brass canoe diamond deflectors on inward-sloping cone
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI * 2) / 8;
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.016), brassMat);
    d.position.set(Math.cos(a) * 0.365, 0.082, Math.sin(a) * 0.365);
    d.rotation.y = -a;
    wheelGroup.add(d);
  }

  // Spinning rotor assembly (37 pockets + frets + turret)
  const rotorGroup = new THREE.Group();
  const rotorDisc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, 0.024, 48),
    new THREE.MeshStandardMaterial({ map: getWheelNumberRingTexture(), roughness: 0.28, metalness: 0.15 })
  );
  rotorDisc.position.y = 0.036;
  const turretCenter = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.088, 0.125, 24), brassMat);
  turretCenter.position.y = 0.088;
  const turretKnob = new THREE.Mesh(new THREE.SphereGeometry(0.034, 16, 16), brassMat);
  turretKnob.position.y = 0.16;
  rotorGroup.add(rotorDisc, turretCenter, turretKnob);

  // 4-arm brass cross turret
  for (let arm = 0; arm < 4; arm++) {
    const a = (arm * Math.PI) / 2;
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.22, 8), brassMat);
    spoke.rotation.z = Math.PI / 2;
    spoke.rotation.y = a;
    spoke.position.set(Math.cos(a) * 0.09, 0.128, Math.sin(a) * 0.09);
    rotorGroup.add(spoke);
  }

  // 37 radial brass pocket frets
  for (let f = 0; f < 37; f++) {
    const a = (f * Math.PI * 2) / 37;
    const fret = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.016, 0.003), brassMat);
    fret.position.set(Math.cos(a) * 0.225, 0.052, Math.sin(a) * 0.225);
    fret.rotation.y = -a;
    rotorGroup.add(fret);
  }
  wheelGroup.add(rotorGroup);

  // Ivory ceramic ball
  const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.014, 16, 16), new THREE.MeshStandardMaterial({ color: '#FAF8F2', roughness: 0.12, metalness: 0.05 }));
  ballMesh.position.set(0.235, 0.058, 0);
  wheelGroup.add(ballMesh);
  rlRoot.add(wheelGroup);
  scene.add(rlRoot);

  // Hold'em seats: a simple chair puck per seat with an "acting" ring. Seat 0 (you) is nearest the camera.
  const seatMat = new THREE.MeshStandardMaterial({ color: '#1A2740', roughness: 0.6, metalness: 0.2 }); (seatMat as any).__shared = true;
  const ringOn = new THREE.MeshBasicMaterial({ color: '#3DE0FF' }); (ringOn as any).__shared = true;
  const ringWin = new THREE.MeshBasicMaterial({ color: '#F2A33A' }); (ringWin as any).__shared = true;
  const chipMat = brassMat; (chipMat as any).__shared = true;
  const seatXZ = (i: number, n: number, rx: number, rz: number) => { const a = Math.PI / 2 + (2 * Math.PI * i) / n; return [rx * Math.cos(a), rz * Math.sin(a)] as const; };

  const syncTables = () => {
    // Blackjack: dealer row, then each live box at its seat position (5 seats across the arc).
    const bj = R.bjGroup!; clearGroup(bj);
    S.bj.dealer.forEach((c, i) => { const m = makeCardMesh(c); m.position.set(-0.2 + i * 0.17, 0.905 + i * 0.002, -0.35); bj.add(m); });
    for (const box of S.bj.boxes) {
      const bx = (box.seat - 2) * 0.58;
      box.hands.forEach((h, hi) => h.forEach((c, ci) => {
        const m = makeCardMesh(c); m.position.set(bx + (hi - (box.hands.length - 1) / 2) * 0.2 + ci * 0.035, 0.905 + ci * 0.003, 0.36 - ci * 0.045); bj.add(m);
      }));
      if (box.active) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.008, 8, 32), ringOn); r.rotation.x = Math.PI / 2; r.position.set(bx, 0.9, 0.42); bj.add(r); }
    }
    // Hold'em: board, every seat's cards (backs unless the server revealed them), pot tower, seats.
    const pk = R.pkGroup!; clearGroup(pk);
    S.pk.board.forEach((c, i) => { const m = makeCardMesh(c); m.position.set(-0.36 + i * 0.18, 0.916, -0.05); pk.add(m); });
    const n = S.pk.seats;
    for (let i = 0; i < n; i++) {
      const [sx, sz] = seatXZ(i, n, 2.45, 1.55);
      if (i !== 0) { const chair = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.5, 18), seatMat); chair.position.set(sx, 0.25, sz); pk.add(chair); }   // no chair in front of your own view
      if (S.pk.toAct === i) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.015, 8, 32), ringOn); r.rotation.x = Math.PI / 2; r.position.set(sx, 0.58, sz); pk.add(r); }
      const cards = S.pk.cards[i];
      if (cards && cards.length && !S.pk.folded[i]) {
        const [cx, cz] = seatXZ(i, n, 1.45, 0.72);
        cards.forEach((c, k) => { const m = makeCardMesh(c); m.position.set(cx + (k - 0.5) * 0.15, 0.92 + k * 0.002, cz); m.rotation.y = Math.atan2(cx, cz) + (k ? -0.06 : 0.06); pk.add(m); });
      }
      if (S.pk.button === i) { const [dx, dz] = seatXZ(i, n, 1.2, 0.55); const d = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.015, 20), new THREE.MeshStandardMaterial({ color: '#F4EFE4' })); d.position.set(dx + 0.18, 0.92, dz); pk.add(d); }
    }
    if (S.pk.pot > 0) {
      const chips = Math.min(12, Math.max(2, Math.round(Math.log2(S.pk.pot) )));
      for (let i = 0; i < chips; i++) { const chip = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 18), chipMat); chip.position.set(0, 0.918 + i * 0.013, 0.24); pk.add(chip); }
    }
    flags.dirty = false;
  };

  // Gentle drag-to-look (±22° yaw, ±8° pitch), springs back when released.
  let lookYaw = 0, lookPitch = 0, targetYaw = 0, targetPitch = 0, dragging = false, lastX = 0, lastY = 0;
  const dom = renderer.domElement;
  dom.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
  window.addEventListener('pointermove', e => {
    if (!dragging) return;
    targetYaw = THREE.MathUtils.clamp(targetYaw + (e.clientX - lastX) * 0.0028, -0.4, 0.4);
    targetPitch = THREE.MathUtils.clamp(targetPitch + (e.clientY - lastY) * 0.0018, -0.15, 0.15);
    lastX = e.clientX; lastY = e.clientY;
  });
  window.addEventListener('pointerup', () => { dragging = false; });
  const onResize = () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); };
  window.addEventListener('resize', onResize);

  const railCfg = (r: CameraRail) => { const k = (r === 'off' ? 'lobby' : r) as keyof typeof CAMERA_RAILS; return (window.innerWidth < window.innerHeight && PORTRAIT_RAILS[k]) || CAMERA_RAILS[k]; };
  const init = railCfg(S.rail);
  camera.position.set(...init.pos);
  const currentLook = new THREE.Vector3(...init.look);
  camera.lookAt(currentLook);

  let last = performance.now(), activeRail: CameraRail = S.rail, railStartPos = camera.position.clone(), railStartLook = currentLook.clone(), railStart = last;
  const goalPos = new THREE.Vector3(), goalLook = new THREE.Vector3();
  let viewOff = 0;
  let idle = 0, fpsAcc = 0, fpsN = 0, slowFor = 0, lastEvt = -1, rlKey: unknown = null;
  const pocketOfBall = () => {
    const tb = Math.atan2(ballMesh.position.z, ballMesh.position.x);
    const tw = -rotorGroup.rotation.y;
    const rel = (((tb - tw) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return WHEEL_ORDER[Math.floor(rel * 37 / (2 * Math.PI)) % 37];
  };

  const animate = (now: number) => {
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000)); last = now;
    if (S.rail === 'off' || document.hidden) { setTimeout(() => requestAnimationFrame(animate), 250); return; }
    if (flags.dirty) syncTables();
    if (S.rail !== activeRail) { activeRail = S.rail; railStartPos = camera.position.clone(); railStartLook = currentLook.clone(); railStart = now; }
    info.rail = S.rail;
    const cfg = railCfg(S.rail); goalPos.set(...cfg.pos); goalLook.set(...cfg.look);
    const rm = reduced();
    const durMs = rm ? 1 : 850;   // reduced motion: cut, don't glide
    const u = THREE.MathUtils.clamp((now - railStart) / durMs, 0, 1);
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    camera.position.lerpVectors(railStartPos, goalPos, e);
    currentLook.lerpVectors(railStartLook, goalLook, e);
    if (!dragging) { targetYaw *= Math.exp(-3 * dt); targetPitch *= Math.exp(-3 * dt); }
    lookYaw += (targetYaw - lookYaw) * 0.16; lookPitch += (targetPitch - lookPitch) * 0.16;
    const fl = currentLook.clone(); fl.x += lookYaw * 1.4; fl.y += lookPitch * 0.8; camera.lookAt(fl);
    // Tables: shift the projection so the table sits in the upper "stage window" above the HUD, not mid-screen.
    const portrait = window.innerWidth < window.innerHeight;
    const wantOff = S.rail === 'lobby' ? 0.1 : S.rail === 'roulette_dolly' ? (portrait ? 0 : 0.13) : 0.08;   // dolly: lift the wheel above the betting HUD
    viewOff += (wantOff - viewOff) * (rm ? 1 : 0.12);
    const W = window.innerWidth, H = window.innerHeight;
    camera.setViewOffset(W, H, 0, Math.round(viewOff * H), W, H);

    // Roulette: play the server's trajectory. The last frame is the integrator's settled state, so the ball
    // always comes to rest in the official pocket. Reduced motion jumps straight to that frame.
    const fr = S.rl.frames;
    if (fr !== rlKey) { rlKey = fr; lastEvt = -1; }
    if (fr && fr.length > 1 && S.rl.startedAt != null) {
      const el = rm ? Number.MAX_SAFE_INTEGER : performance.now() - S.rl.startedAt;
      const lastF = fr[fr.length - 1];
      if (el >= lastF[0]) {
        // settled: ball stays in its pocket while the rotor keeps turning slowly
        const rel = lastF[3] - lastF[4];
        const tw = lastF[4] + (rm ? 0 : Math.min(el - lastF[0], 6e5) / 1000 * 0.45);
        rotorGroup.rotation.y = -tw;
        ballMesh.position.set(Math.cos(tw + rel) * lastF[1], 0.055 + lastF[2], Math.sin(tw + rel) * lastF[1]);
        info.rouletteAnimating = false; info.ballSettledPocket = pocketOfBall();
      } else {
        let i = 0; while (i < fr.length - 2 && fr[i + 1][0] < el) i++;
        const f0 = fr[i], f1 = fr[i + 1]; const t = THREE.MathUtils.clamp((el - f0[0]) / Math.max(1, f1[0] - f0[0]), 0, 1);
        const unwrap = (a: number, b: number) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
        const tw = unwrap(f0[4], f1[4]), tb = unwrap(f0[3], f1[3]);
        rotorGroup.rotation.y = -tw;
        const rr = f0[1] + (f1[1] - f0[1]) * t, yy = f0[2] + (f1[2] - f0[2]) * t;
        ballMesh.position.set(Math.cos(tb) * rr, 0.055 + yy, Math.sin(tb) * rr);
        info.rouletteAnimating = true; info.ballSettledPocket = null;
        const evs: number[][] = S.rl.events ?? [];
        for (let k = lastEvt + 1; k < evs.length && evs[k][0] <= el; k++) { lastEvt = k; hooks.wheel?.(evs[k][1], evs[k][2]); }
      }
    } else {
      rotorGroup.rotation.y += dt * (rm ? 0 : 0.45);
      if (S.rl.pocket != null) {
        const idx = WHEEL_ORDER.indexOf(S.rl.pocket); const relA = ((idx + 0.5) / 37) * Math.PI * 2; const a = relA - rotorGroup.rotation.y;
        ballMesh.position.set(Math.cos(a) * 0.235, 0.058, Math.sin(a) * 0.235);
      }
      info.rouletteAnimating = false;
    }
    info.ballPocket = pocketOfBall();
    if (!rm) { idle += dt; sunLight.intensity = 56 + Math.sin(idle * 1.1) * 3; }
    renderer.render(scene, camera);
    info.frames++;
    fpsAcc += dt; fpsN++;
    if (fpsAcc >= 1) {
      info.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0;
      // dynamic resolution: drop the pixel ratio (floor 0.5) if we stay under ~24 fps for 3 s
      slowFor = info.fps < 24 && !lowGfx ? slowFor + 1 : 0;
      if (slowFor >= 3 && pixelRatio > 0.5) { pixelRatio = Math.max(0.5, pixelRatio * 0.8); renderer.setPixelRatio(pixelRatio); info.pixelRatio = pixelRatio; slowFor = 0; }
    }
    const settledIdle = !info.rouletteAnimating && u >= 1 && !dragging;
    if (lowGfx && settledIdle) setTimeout(() => requestAnimationFrame(animate), 65);   // software GL: ~15 fps when nothing moves
    else requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}
