import * as THREE from 'three';
import type { ArenaPillar } from '../types';
import type {
  ArenaLightPreset,
  ArenaTorchLight,
  ArenaTorchVisual,
  BuiltArena,
} from './types';

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    draw(ctx, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createAsylumFloorTexture(): THREE.CanvasTexture {
  const rng = createRng(101);
  return makeCanvasTexture(
    512,
    (ctx, size) => {
      ctx.fillStyle = '#242228';
      ctx.fillRect(0, 0, size, size);

      const rows = 4;
      const cols = 4;
      const tileW = size / cols;
      const tileH = size / rows;

      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (tileW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * tileW + offset;
          const y = r * tileH;
          const shade = 34 + Math.floor(rng() * 16);
          ctx.fillStyle = `rgb(${shade}, ${shade - 1}, ${shade + 4})`;
          ctx.fillRect(x + 3, y + 3, tileW - 6, tileH - 6);

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
          ctx.lineWidth = 2;
          ctx.strokeRect(x + 4, y + 4, tileW - 8, tileH - 8);
        }
      }

      for (let i = 0; i < 4200; i++) {
        const nx = rng() * size;
        const ny = rng() * size;
        const r = 1 + rng() * 3.5;
        ctx.fillStyle =
          rng() < 0.55 ? 'rgba(8, 8, 12, 0.16)' : 'rgba(130, 125, 138, 0.06)';
        ctx.fillRect(nx, ny, r, r);
      }

      ctx.strokeStyle = 'rgba(10, 10, 14, 0.45)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 14; i++) {
        let cx = rng() * size;
        let cy = rng() * size;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        for (let s = 0; s < 4; s++) {
          cx += (rng() - 0.5) * 44;
          cy += (rng() - 0.5) * 44;
          ctx.lineTo(cx, cy);
        }
        ctx.stroke();
      }
    },
    6,
    7
  );
}

function createStoneWallTexture(
  seed: number,
  bgHex: string,
  baseR: number,
  baseG: number,
  baseB: number,
  repeatX = 4,
  repeatY = 2
): THREE.CanvasTexture {
  const rng = createRng(seed);
  return makeCanvasTexture(
    512,
    (ctx, size) => {
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, size, size);

      const rows = 8;
      const cols = 4;
      const blockW = size / cols;
      const blockH = size / rows;

      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (blockW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * blockW + offset;
          const y = r * blockH;
          const v = Math.floor(rng() * 14);
          ctx.fillStyle = `rgb(${baseR + v}, ${baseG + v}, ${baseB + v})`;
          ctx.fillRect(x + 2, y + 2, blockW - 4, blockH - 4);

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 3, y + 3, blockW - 6, blockH - 6);
        }
      }

      for (let i = 0; i < 3000; i++) {
        const nx = rng() * size;
        const ny = rng() * size;
        const sz = 2 + rng() * 3;
        ctx.fillStyle =
          rng() < 0.5 ? 'rgba(5, 5, 8, 0.18)' : 'rgba(130, 120, 125, 0.05)';
        ctx.fillRect(nx, ny, sz, sz);
      }
    },
    repeatX,
    repeatY
  );
}

function createCobblestoneTexture(): THREE.CanvasTexture {
  const rng = createRng(202);
  return makeCanvasTexture(
    512,
    (ctx, size) => {
      ctx.fillStyle = '#241c19';
      ctx.fillRect(0, 0, size, size);

      const rows = 8;
      const cols = 6;
      const cellW = size / cols;
      const cellH = size / rows;

      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (cellW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * cellW + offset + (rng() - 0.5) * 4;
          const y = r * cellH + (rng() - 0.5) * 3;
          const w = cellW - 7;
          const h = cellH - 7;
          const warm = 48 + Math.floor(rng() * 20);
          ctx.fillStyle = `rgb(${warm + 6}, ${warm}, ${warm - 6})`;
          ctx.beginPath();
          ctx.roundRect(x + 3.5, y + 3.5, w, h, 7);
          ctx.fill();

          ctx.strokeStyle = 'rgba(255, 210, 175, 0.05)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      for (let i = 0; i < 3800; i++) {
        const nx = rng() * size;
        const ny = rng() * size;
        const s = 1.5 + rng() * 3.5;
        ctx.fillStyle =
          rng() < 0.58 ? 'rgba(12, 8, 6, 0.2)' : 'rgba(165, 130, 108, 0.06)';
        ctx.fillRect(nx, ny, s, s);
      }
    },
    4,
    9
  );
}

function createSlateRoofTexture(): THREE.CanvasTexture {
  const rng = createRng(303);
  return makeCanvasTexture(
    512,
    (ctx, size) => {
      ctx.fillStyle = '#181c26';
      ctx.fillRect(0, 0, size, size);

      const rows = 10;
      const cols = 6;
      const tileW = size / cols;
      const tileH = size / rows;

      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (tileW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * tileW + offset;
          const y = r * tileH;
          const base = 30 + Math.floor(rng() * 14);
          ctx.fillStyle = `rgb(${base}, ${base + 4}, ${base + 14})`;
          ctx.fillRect(x + 2, y + 2, tileW - 4, tileH - 3);

          // Overlapping slate lower lip shadow & highlight
          ctx.fillStyle = 'rgba(6, 8, 14, 0.42)';
          ctx.fillRect(x + 1, y + tileH - 3, tileW - 2, 3);
          ctx.fillStyle = 'rgba(140, 165, 210, 0.06)';
          ctx.fillRect(x + 3, y + 3, tileW - 6, 2);
        }
      }

      for (let i = 0; i < 3200; i++) {
        const nx = rng() * size;
        const ny = rng() * size;
        const s = 1 + rng() * 3;
        ctx.fillStyle =
          rng() < 0.5 ? 'rgba(8, 10, 18, 0.2)' : 'rgba(120, 140, 180, 0.05)';
        ctx.fillRect(nx, ny, s, s);
      }
    },
    6,
    8
  );
}

function createForestFloorTexture(): THREE.CanvasTexture {
  const rng = createRng(404);
  return makeCanvasTexture(
    512,
    (ctx, size) => {
      ctx.fillStyle = '#16211c';
      ctx.fillRect(0, 0, size, size);

      // Soft moss & dark soil patches
      for (let i = 0; i < 95; i++) {
        const x = rng() * size;
        const y = rng() * size;
        const radius = 18 + rng() * 44;
        const isMoss = rng() < 0.62;
        const grad = ctx.createRadialGradient(x, y, 2, x, y, radius);
        if (isMoss) {
          grad.addColorStop(0, 'rgba(38, 66, 48, 0.42)');
          grad.addColorStop(1, 'rgba(22, 36, 28, 0)');
        } else {
          grad.addColorStop(0, 'rgba(26, 24, 20, 0.45)');
          grad.addColorStop(1, 'rgba(22, 30, 26, 0)');
        }
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Grass blades & twigs speckling
      for (let i = 0; i < 4800; i++) {
        const nx = rng() * size;
        const ny = rng() * size;
        const pick = rng();
        if (pick < 0.45) {
          ctx.fillStyle = 'rgba(12, 18, 15, 0.26)';
        } else if (pick < 0.85) {
          ctx.fillStyle = 'rgba(54, 92, 66, 0.16)';
        } else {
          ctx.fillStyle = 'rgba(130, 175, 165, 0.08)';
        }
        ctx.fillRect(nx, ny, 1.5 + rng() * 2.5, 1.5 + rng() * 3.5);
      }
    },
    7,
    7
  );
}

function createFogGateTexture(): THREE.CanvasTexture {
  const rng = createRng(505);
  return makeCanvasTexture(256, (ctx, size) => {
    ctx.clearRect(0, 0, size, size);
    for (let i = 0; i < 36; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const radius = 32 + rng() * 56;
      const grad = ctx.createRadialGradient(x, y, 4, x, y, radius);
      grad.addColorStop(0, 'rgba(220, 232, 245, 0.22)');
      grad.addColorStop(0.5, 'rgba(165, 185, 210, 0.1)');
      grad.addColorStop(1, 'rgba(120, 140, 170, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function createFireBrazier(
  x: number,
  y: number,
  z: number,
  ironMat: THREE.Material,
  emberMat: THREE.Material,
  outerFlameGeo: THREE.BufferGeometry,
  innerFlameGeo: THREE.BufferGeometry,
  outerFlameMat: THREE.Material,
  innerFlameMat: THREE.Material,
  phase: number,
  torches: ArenaTorchVisual[]
): THREE.Group {
  const group = new THREE.Group();
  group.position.set(x, y, z);

  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 0.85, 6), ironMat);
  stand.position.y = 0.425;
  stand.castShadow = true;
  stand.receiveShadow = true;
  group.add(stand);

  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.3, 0.36, 8), ironMat);
  bowl.position.y = 0.98;
  bowl.castShadow = true;
  group.add(bowl);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.055, 6, 8), ironMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 1.16;
  group.add(rim);

  const coals = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), emberMat);
  coals.scale.set(1.2, 0.45, 1.2);
  coals.position.y = 1.14;
  group.add(coals);

  const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);
  outerFlame.position.y = 1.56;
  outerFlame.scale.set(1.65, 1.35, 1.65);
  group.add(outerFlame);

  const innerFlame = new THREE.Mesh(innerFlameGeo, innerFlameMat);
  innerFlame.position.y = 1.44;
  innerFlame.scale.set(1.5, 1.25, 1.5);
  group.add(innerFlame);

  torches.push({
    outerFlame,
    innerFlame,
    phase,
    baseScaleY: 1.35,
  });

  return group;
}

/**
 * 1. Demonio del Refugio — Undead Asylum Hall
 */
export function buildAsylumArena(): BuiltArena {
  const root = new THREE.Group();
  const pillars: ArenaPillar[] = [];
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const lighting: ArenaLightPreset = {
    bgColor: 0x111017,
    fogColor: 0x111017,
    fogDensity: 0.017,
    hemiSky: 0x7c93bd,
    hemiGround: 0x2c242b,
    hemiIntensity: 1.25,
    ambientColor: 0x3a3d52,
    ambientIntensity: 0.72,
    moonColor: 0xc8daf7,
    moonIntensity: 2.1,
    moonPos: [12, 24, 15],
    rimColor: 0xffa45b,
    rimIntensity: 0.75,
    emberColor: 0xffa857,
  };

  const floorTex = createAsylumFloorTexture();
  const wallTex = createStoneWallTexture(102, '#211f26', 38, 36, 42, 4, 2);

  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    bumpMap: floorTex,
    bumpScale: 0.035,
    roughness: 0.88,
    metalness: 0.08,
  });

  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTex,
    bumpMap: wallTex,
    bumpScale: 0.03,
    roughness: 0.9,
    metalness: 0.05,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x3b3840,
    roughness: 0.85,
    metalness: 0.1,
  });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x201e24,
    roughness: 0.55,
    metalness: 0.72,
  });

  // Floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(32, 38), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Perimeter Gothic Walls + Buttresses + North Balcony
  const wallGroup = new THREE.Group();
  const wallHeight = 14;
  const sideWallGeo = new THREE.BoxGeometry(1.2, wallHeight, 39.2);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(sideWallGeo, wallMat);
    wall.position.set(side * 16.1, wallHeight / 2, 0);
    wall.receiveShadow = true;
    wallGroup.add(wall);
  }

  const endWallGeo = new THREE.BoxGeometry(33.4, wallHeight, 1.2);
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(endWallGeo, wallMat);
    wall.position.set(0, wallHeight / 2, side * 19.1);
    wall.receiveShadow = true;
    wallGroup.add(wall);
  }

  const sideCorniceGeo = new THREE.BoxGeometry(0.65, 0.55, 38.4);
  for (const side of [-1, 1]) {
    const cornice = new THREE.Mesh(sideCorniceGeo, trimMat);
    cornice.position.set(side * 15.35, 9.2, 0);
    cornice.castShadow = true;
    cornice.receiveShadow = true;
    wallGroup.add(cornice);
  }

  const buttressGeo = new THREE.BoxGeometry(1.1, 13.5, 1.3);
  const archHeaderGeo = new THREE.BoxGeometry(0.75, 1.2, 7.6);
  const archRibGeo = new THREE.BoxGeometry(0.55, 0.5, 3.6);
  const buttressZs = [-16, -8, 0, 8, 16];

  for (const side of [-1, 1]) {
    for (let i = 0; i < buttressZs.length; i++) {
      const z = buttressZs[i];
      const buttress = new THREE.Mesh(buttressGeo, trimMat);
      buttress.position.set(side * 15.1, 6.75, z);
      buttress.castShadow = true;
      buttress.receiveShadow = true;
      wallGroup.add(buttress);

      if (i < buttressZs.length - 1) {
        const midZ = (z + buttressZs[i + 1]) * 0.5;
        const header = new THREE.Mesh(archHeaderGeo, trimMat);
        header.position.set(side * 15.2, 11.4, midZ);
        wallGroup.add(header);

        for (const dir of [-1, 1]) {
          const rib = new THREE.Mesh(archRibGeo, trimMat);
          rib.position.set(side * 15.05, 10.2, midZ + dir * 1.9);
          rib.rotation.x = dir * 0.52;
          wallGroup.add(rib);
        }
      }
    }
  }

  // North High Balcony & Archway
  const balconyFloor = new THREE.Mesh(new THREE.BoxGeometry(14.0, 0.7, 3.0), trimMat);
  balconyFloor.position.set(0, 7.2, -17.3);
  balconyFloor.castShadow = true;
  balconyFloor.receiveShadow = true;
  wallGroup.add(balconyFloor);

  const railTop = new THREE.Mesh(new THREE.BoxGeometry(14.0, 0.28, 0.36), trimMat);
  railTop.position.set(0, 8.45, -15.95);
  wallGroup.add(railTop);

  const balusterGeo = new THREE.BoxGeometry(0.24, 0.95, 0.24);
  for (let bx = -6.2; bx <= 6.21; bx += 1.24) {
    const baluster = new THREE.Mesh(balusterGeo, trimMat);
    baluster.position.set(bx, 7.9, -15.95);
    wallGroup.add(baluster);
  }

  const pierGeo = new THREE.BoxGeometry(1.5, 13.8, 2.2);
  for (const side of [-1, 1]) {
    const pier = new THREE.Mesh(pierGeo, trimMat);
    pier.position.set(side * 7.2, 6.9, -17.7);
    pier.castShadow = true;
    pier.receiveShadow = true;
    wallGroup.add(pier);
  }

  const alcove = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 5.2),
    new THREE.MeshBasicMaterial({ color: 0x05060a })
  );
  alcove.position.set(0, 10.3, -18.42);
  wallGroup.add(alcove);

  const archLegGeo = new THREE.BoxGeometry(5.6, 0.9, 1.4);
  for (const side of [-1, 1]) {
    const archLeg = new THREE.Mesh(archLegGeo, trimMat);
    archLeg.position.set(side * 2.2, 12.6, -17.8);
    archLeg.rotation.z = -side * 0.42;
    wallGroup.add(archLeg);
  }

  const nButtressGeo = new THREE.BoxGeometry(1.4, 13.5, 1.3);
  for (const bx of [-12.5, 12.5]) {
    const nButtress = new THREE.Mesh(nButtressGeo, trimMat);
    nButtress.position.set(bx, 6.75, -18.1);
    nButtress.castShadow = true;
    nButtress.receiveShadow = true;
    wallGroup.add(nButtress);
  }
  root.add(wallGroup);

  // South Fog Gate (z = 18.0)
  const gateGroup = new THREE.Group();
  const jambGeo = new THREE.BoxGeometry(1.3, 7.6, 1.6);
  for (const side of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, trimMat);
    jamb.position.set(side * 3.1, 3.8, 18.2);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    gateGroup.add(jamb);
  }

  const lintel = new THREE.Mesh(new THREE.BoxGeometry(7.8, 1.2, 1.8), trimMat);
  lintel.position.set(0, 7.8, 18.2);
  gateGroup.add(lintel);

  const archSlopeGeo = new THREE.BoxGeometry(4.1, 0.85, 1.6);
  for (const side of [-1, 1]) {
    const archSlope = new THREE.Mesh(archSlopeGeo, trimMat);
    archSlope.position.set(side * 1.65, 8.95, 18.2);
    archSlope.rotation.z = -side * 0.36;
    gateGroup.add(archSlope);
  }

  const fogLayers: Array<{
    mesh: THREE.Mesh;
    texture: THREE.CanvasTexture;
    speedX: number;
    speedY: number;
    baseOpacity: number;
    phase: number;
  }> = [];

  const fogGeo = new THREE.PlaneGeometry(5.4, 7.2);
  const layerConfigs = [
    { z: 18.02, speedX: 0.055, speedY: 0.08, opacity: 0.44, tint: 0xd8e2ee, phase: 0 },
    { z: 17.94, speedX: -0.042, speedY: 0.11, opacity: 0.32, tint: 0x9eb4cc, phase: 2.1 },
  ];

  for (const cfg of layerConfigs) {
    const tex = createFogGateTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: cfg.tint,
      transparent: true,
      opacity: cfg.opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(fogGeo, mat);
    mesh.position.set(0, 3.6, cfg.z);
    gateGroup.add(mesh);
    fogLayers.push({
      mesh,
      texture: tex,
      speedX: cfg.speedX,
      speedY: cfg.speedY,
      baseOpacity: cfg.opacity,
      phase: cfg.phase,
    });
  }
  root.add(gateGroup);

  // 6 Destructible Stone Pillars
  const pillarCoords: Array<[number, number, number]> = [
    [-7.5, 0, -8],
    [7.5, 0, -8],
    [-7.5, 0, 0],
    [7.5, 0, 0],
    [-7.5, 0, 8],
    [7.5, 0, 8],
  ];

  const plinthGeo = new THREE.BoxGeometry(2.15, 0.55, 2.15);
  const subPlinthGeo = new THREE.BoxGeometry(1.8, 0.4, 1.8);
  const shaftGeo = new THREE.CylinderGeometry(0.84, 0.92, 9.4, 8);
  const collarGeo = new THREE.CylinderGeometry(1.02, 0.88, 0.55, 8);
  const capGeo = new THREE.BoxGeometry(2.1, 0.65, 2.1);
  const stumpGeo = new THREE.CylinderGeometry(0.76, 0.92, 0.85, 7);
  const chunkGeo = new THREE.DodecahedronGeometry(0.32, 0);

  for (let i = 0; i < pillarCoords.length; i++) {
    const [x, y, z] = pillarCoords[i];
    const pos = new THREE.Vector3(x, y, z);

    const intactGroup = new THREE.Group();
    intactGroup.position.copy(pos);

    const plinth = new THREE.Mesh(plinthGeo, trimMat);
    plinth.position.y = 0.275;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    intactGroup.add(plinth);

    const subPlinth = new THREE.Mesh(subPlinthGeo, trimMat);
    subPlinth.position.y = 0.75;
    subPlinth.castShadow = true;
    subPlinth.receiveShadow = true;
    intactGroup.add(subPlinth);

    const shaft = new THREE.Mesh(shaftGeo, wallMat);
    shaft.position.y = 5.65;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    intactGroup.add(shaft);

    const collar = new THREE.Mesh(collarGeo, trimMat);
    collar.position.y = 10.55;
    collar.castShadow = true;
    collar.receiveShadow = true;
    intactGroup.add(collar);

    const cap = new THREE.Mesh(capGeo, trimMat);
    cap.position.y = 11.15;
    cap.castShadow = true;
    cap.receiveShadow = true;
    intactGroup.add(cap);
    root.add(intactGroup);

    const rubbleGroup = new THREE.Group();
    rubbleGroup.position.copy(pos);
    rubbleGroup.visible = false;

    const brokenPlinth = new THREE.Mesh(plinthGeo, trimMat);
    brokenPlinth.position.y = 0.24;
    brokenPlinth.castShadow = true;
    brokenPlinth.receiveShadow = true;
    rubbleGroup.add(brokenPlinth);

    const stump = new THREE.Mesh(stumpGeo, wallMat);
    stump.position.y = 0.75;
    stump.rotation.set(0.08, i * 0.9, -0.06);
    stump.castShadow = true;
    stump.receiveShadow = true;
    rubbleGroup.add(stump);

    for (let c = 0; c < 6; c++) {
      const angle = (c / 6) * Math.PI * 2 + i * 0.5;
      const dist = 0.68 + (c % 2) * 0.35;
      const chunk = new THREE.Mesh(chunkGeo, c % 2 === 0 ? wallMat : trimMat);
      chunk.position.set(
        Math.cos(angle) * dist,
        0.22 + (c % 3) * 0.08,
        Math.sin(angle) * dist
      );
      chunk.scale.set(1.1, 0.65, 0.95);
      chunk.rotation.set(c * 0.7, angle, c * 0.4);
      chunk.castShadow = true;
      chunk.receiveShadow = true;
      rubbleGroup.add(chunk);
    }
    root.add(rubbleGroup);

    pillars.push({
      id: i,
      position: pos,
      radius: 1.1,
      intact: true,
      mesh: intactGroup,
      rubbleMesh: rubbleGroup,
    });
  }

  // 8 Wall Torches + 4 Warm Flickering PointLights
  const torchZs = [-12, -4, 4, 12];
  const bracketGeo = new THREE.BoxGeometry(0.45, 0.12, 0.14);
  const stemGeo = new THREE.CylinderGeometry(0.07, 0.05, 0.85, 6);
  const cupGeo = new THREE.CylinderGeometry(0.16, 0.09, 0.2, 7);
  const outerFlameGeo = new THREE.ConeGeometry(0.18, 0.58, 7);
  const innerFlameGeo = new THREE.ConeGeometry(0.09, 0.34, 6);

  const outerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff6b1a,
    transparent: true,
    opacity: 0.88,
  });
  const innerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffe68a,
    transparent: true,
    opacity: 0.96,
  });

  let idx = 0;
  for (const side of [-1, 1]) {
    for (const z of torchZs) {
      const tGroup = new THREE.Group();
      tGroup.position.set(side * 15.25, 3.6, z);

      const bracket = new THREE.Mesh(bracketGeo, ironMat);
      bracket.position.set(side * 0.12, 0, 0);
      tGroup.add(bracket);

      const stem = new THREE.Mesh(stemGeo, ironMat);
      stem.position.set(-side * 0.18, 0.22, 0);
      stem.rotation.z = side * 0.32;
      tGroup.add(stem);

      const cup = new THREE.Mesh(cupGeo, ironMat);
      cup.position.set(-side * 0.32, 0.58, 0);
      tGroup.add(cup);

      const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);
      outerFlame.position.set(-side * 0.32, 0.92, 0);
      tGroup.add(outerFlame);

      const innerFlame = new THREE.Mesh(innerFlameGeo, innerFlameMat);
      innerFlame.position.set(-side * 0.32, 0.84, 0);
      tGroup.add(innerFlame);

      root.add(tGroup);
      torches.push({
        outerFlame,
        innerFlame,
        phase: idx * 1.37,
        baseScaleY: 1,
      });
      idx++;
    }
  }

  const torchLightPositions: Array<[number, number, number]> = [
    [-13.2, 4.3, -8],
    [13.2, 4.3, -8],
    [-13.2, 4.3, 8],
    [13.2, 4.3, 8],
  ];
  for (let i = 0; i < torchLightPositions.length; i++) {
    const [lx, ly, lz] = torchLightPositions[i];
    const light = new THREE.PointLight(0xff8433, 28, 28, 1.35);
    light.position.set(lx, ly, lz);
    root.add(light);
    torchLights.push({
      light,
      baseIntensity: 28,
      phase: i * 1.7 + 0.4,
    });
  }

  const balconyLight = new THREE.PointLight(0x88a9e0, 14, 26, 1.4);
  balconyLight.position.set(0, 9.2, -16.2);
  root.add(balconyLight);

  const fogLight = new THREE.PointLight(0xb8cde3, 12, 18, 1.4);
  fogLight.position.set(0, 3.2, 16.8);
  root.add(fogLight);

  return {
    root,
    bounds: { minX: -14.5, maxX: 14.5, minZ: -17.5, maxZ: 17.5 },
    pillars,
    torches,
    torchLights,
    lighting,
    updateExtra: (_dt: number, elapsed: number) => {
      for (let i = 0; i < fogLayers.length; i++) {
        const fl = fogLayers[i];
        fl.texture.offset.x = (elapsed * fl.speedX) % 1;
        fl.texture.offset.y = (elapsed * fl.speedY) % 1;
        const mat = fl.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = fl.baseOpacity + Math.sin(elapsed * 1.4 + fl.phase) * 0.06;
      }
    },
  };
}

/**
 * 2. Demonio de Tauro — Undead Burg Narrow Rampart
 */
export function buildRampartArena(): BuiltArena {
  const root = new THREE.Group();
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const lighting: ArenaLightPreset = {
    bgColor: 0x1f1210,
    fogColor: 0x1f1210,
    fogDensity: 0.014,
    hemiSky: 0xd49674,
    hemiGround: 0x2e1e1a,
    hemiIntensity: 1.3,
    ambientColor: 0x452d26,
    ambientIntensity: 0.75,
    moonColor: 0xffcfa6,
    moonIntensity: 2.25,
    moonPos: [14, 22, 12],
    rimColor: 0xff6b2b,
    rimIntensity: 1.05,
    emberColor: 0xff7b33,
  };

  const cobbleTex = createCobblestoneTexture();
  const wallTex = createStoneWallTexture(204, '#2a201d', 56, 44, 40, 5, 2);

  const floorMat = new THREE.MeshStandardMaterial({
    map: cobbleTex,
    bumpMap: cobbleTex,
    bumpScale: 0.04,
    roughness: 0.88,
    metalness: 0.06,
  });

  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTex,
    bumpMap: wallTex,
    bumpScale: 0.035,
    roughness: 0.9,
    metalness: 0.05,
  });

  const trimStoneMat = new THREE.MeshStandardMaterial({
    color: 0x4a3d38,
    roughness: 0.86,
    metalness: 0.08,
  });

  const darkVoidMat = new THREE.MeshBasicMaterial({ color: 0x0c0707 });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x241d1c,
    roughness: 0.55,
    metalness: 0.74,
  });

  const emberMat = new THREE.MeshStandardMaterial({
    color: 0xff4512,
    emissive: 0xff5a18,
    emissiveIntensity: 1.4,
    roughness: 0.7,
  });

  // Narrow cobblestone walkway floor (16 x 39)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 39), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Rampart substructure apron dropping down into the Undead Burg abyss
  const dropWallGeo = new THREE.BoxGeometry(0.95, 9, 40);
  for (const side of [-1, 1]) {
    const dropWall = new THREE.Mesh(dropWallGeo, wallMat);
    dropWall.position.set(side * 8.15, -4.5, 0);
    dropWall.receiveShadow = true;
    root.add(dropWall);
  }

  // Stone walkway curb strips
  const curbGeo = new THREE.BoxGeometry(0.55, 0.16, 39);
  for (const side of [-1, 1]) {
    const curb = new THREE.Mesh(curbGeo, trimStoneMat);
    curb.position.set(side * 7.6, 0.08, 0);
    curb.receiveShadow = true;
    root.add(curb);
  }

  // Waist-high parapet walls + alternating crenellations / merlons along x = ±8.1
  const parapetGeo = new THREE.BoxGeometry(0.85, 1.05, 39);
  const parapetCapGeo = new THREE.BoxGeometry(1.02, 0.18, 39);
  const merlonGeo = new THREE.BoxGeometry(0.85, 1.15, 1.45);
  const merlonCapGeo = new THREE.BoxGeometry(1.05, 0.2, 1.65);

  for (const side of [-1, 1]) {
    const parapet = new THREE.Mesh(parapetGeo, wallMat);
    parapet.position.set(side * 8.1, 0.525, 0);
    parapet.castShadow = true;
    parapet.receiveShadow = true;
    root.add(parapet);

    const pCap = new THREE.Mesh(parapetCapGeo, trimStoneMat);
    pCap.position.set(side * 8.1, 1.12, 0);
    pCap.castShadow = true;
    pCap.receiveShadow = true;
    root.add(pCap);

    for (let z = -16.8; z <= 16.81; z += 2.8) {
      const merlon = new THREE.Mesh(merlonGeo, wallMat);
      merlon.position.set(side * 8.1, 1.78, z);
      merlon.castShadow = true;
      merlon.receiveShadow = true;
      root.add(merlon);

      const mCap = new THREE.Mesh(merlonCapGeo, trimStoneMat);
      mCap.position.set(side * 8.1, 2.45, z);
      mCap.castShadow = true;
      mCap.receiveShadow = true;
      root.add(mCap);
    }
  }

  // North End: Looming Medieval Watchtower with Arched Doorway (z = -19.5)
  const northTower = new THREE.Group();
  northTower.position.set(0, 0, -19.5);

  const towerSideGeo = new THREE.BoxGeometry(5.6, 17.5, 4.4);
  for (const side of [-1, 1]) {
    const sideBlock = new THREE.Mesh(towerSideGeo, wallMat);
    sideBlock.position.set(side * 5.8, 8.75, -1.2);
    sideBlock.castShadow = true;
    sideBlock.receiveShadow = true;
    northTower.add(sideBlock);

    const pilaster = new THREE.Mesh(new THREE.BoxGeometry(1.3, 18.2, 1.1), trimStoneMat);
    pilaster.position.set(side * 3.1, 9.1, 1.0);
    pilaster.castShadow = true;
    pilaster.receiveShadow = true;
    northTower.add(pilaster);
  }

  // Upper watchtower bridge spanning over the doorway
  const towerUpper = new THREE.Mesh(new THREE.BoxGeometry(6.4, 11.2, 4.4), wallMat);
  towerUpper.position.set(0, 12.1, -1.2);
  towerUpper.castShadow = true;
  towerUpper.receiveShadow = true;
  northTower.add(towerUpper);

  // Dark arched doorway interior
  const doorwayBack = new THREE.Mesh(new THREE.BoxGeometry(5.8, 6.8, 2.2), darkVoidMat);
  doorwayBack.position.set(0, 3.4, -1.8);
  northTower.add(doorwayBack);

  // Pointed stone arch lintel over doorway
  const archHalfGeo = new THREE.BoxGeometry(3.4, 0.9, 1.1);
  for (const side of [-1, 1]) {
    const archHalf = new THREE.Mesh(archHalfGeo, trimStoneMat);
    archHalf.position.set(side * 1.45, 6.6, 0.9);
    archHalf.rotation.z = -side * 0.34;
    archHalf.castShadow = true;
    northTower.add(archHalf);
  }

  // Watchtower cornice + crenellated crown
  const towerCornice = new THREE.Mesh(new THREE.BoxGeometry(18.0, 0.65, 5.1), trimStoneMat);
  towerCornice.position.set(0, 17.7, -1.2);
  northTower.add(towerCornice);

  const towerMerlonGeo = new THREE.BoxGeometry(1.6, 1.5, 0.95);
  for (let mx = -7.6; mx <= 7.61; mx += 3.04) {
    const tMerlon = new THREE.Mesh(towerMerlonGeo, trimStoneMat);
    tMerlon.position.set(mx, 18.75, 0.9);
    tMerlon.castShadow = true;
    northTower.add(tMerlon);
  }

  // Subtle glowing dusk slit windows high on tower
  const slitMat = new THREE.MeshBasicMaterial({ color: 0xff8a3c });
  for (const side of [-1, 1]) {
    const slit = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 1.5), slitMat);
    slit.position.set(side * 5.8, 12.6, 1.05);
    northTower.add(slit);
  }
  root.add(northTower);

  // South End: Ruined Tower Gate (z = 19.5)
  const southGate = new THREE.Group();
  southGate.position.set(0, 0, 19.5);

  const gatePierGeo = new THREE.BoxGeometry(5.4, 9.2, 3.4);
  for (const side of [-1, 1]) {
    const pier = new THREE.Mesh(gatePierGeo, wallMat);
    pier.position.set(side * 5.8, 4.6, 0.8);
    pier.castShadow = true;
    pier.receiveShadow = true;
    southGate.add(pier);

    const capJamb = new THREE.Mesh(new THREE.BoxGeometry(1.3, 8.2, 1.1), trimStoneMat);
    capJamb.position.set(side * 3.1, 4.1, -0.7);
    capJamb.castShadow = true;
    southGate.add(capJamb);

    // Jagged ruined masonry blocks atop the broken gate piers
    const ruinBlock = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.8, 2.4), trimStoneMat);
    ruinBlock.position.set(side * 6.4, 9.9, 0.8);
    ruinBlock.rotation.z = side * 0.14;
    southGate.add(ruinBlock);
  }

  // Cracked arch bridge over south gate
  const southLintel = new THREE.Mesh(new THREE.BoxGeometry(6.6, 1.4, 2.8), trimStoneMat);
  southLintel.position.set(0, 8.0, 0.7);
  southLintel.rotation.z = 0.04;
  southLintel.castShadow = true;
  southGate.add(southLintel);

  const southVoid = new THREE.Mesh(new THREE.PlaneGeometry(5.8, 7.4), darkVoidMat);
  southVoid.position.set(0, 3.7, 1.6);
  southVoid.rotation.y = Math.PI;
  southGate.add(southVoid);
  root.add(southGate);

  // 6 Iron Fire Braziers along the Battlements + 4 Warm Orange PointLights
  const outerFlameGeo = new THREE.ConeGeometry(0.22, 0.68, 7);
  const innerFlameGeo = new THREE.ConeGeometry(0.11, 0.4, 6);
  const outerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff6b1a,
    transparent: true,
    opacity: 0.9,
  });
  const innerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffe485,
    transparent: true,
    opacity: 0.96,
  });

  const brazierCoords: Array<[number, number]> = [
    [-7.15, -11],
    [7.15, -11],
    [-7.15, 0],
    [7.15, 0],
    [-7.15, 11],
    [7.15, 11],
  ];

  for (let i = 0; i < brazierCoords.length; i++) {
    const [bx, bz] = brazierCoords[i];
    const brazier = createFireBrazier(
      bx,
      0,
      bz,
      ironMat,
      emberMat,
      outerFlameGeo,
      innerFlameGeo,
      outerFlameMat,
      innerFlameMat,
      i * 1.45,
      torches
    );
    root.add(brazier);
  }

  const lightCoords: Array<[number, number, number]> = [
    [-6.9, 2.6, -11],
    [6.9, 2.6, -11],
    [-6.9, 2.6, 11],
    [6.9, 2.6, 11],
  ];
  for (let i = 0; i < lightCoords.length; i++) {
    const [lx, ly, lz] = lightCoords[i];
    const light = new THREE.PointLight(0xff7728, 26, 26, 1.35);
    light.position.set(lx, ly, lz);
    root.add(light);
    torchLights.push({
      light,
      baseIntensity: 26,
      phase: i * 1.8 + 0.3,
    });
  }

  return {
    root,
    bounds: { minX: -7.5, maxX: 7.5, minZ: -18.5, maxZ: 18.5 },
    pillars: [],
    torches,
    torchLights,
    lighting,
  };
}

/**
 * 3. Gárgolas de la Campana — Undead Parish Church Rooftop
 */
export function buildRooftopArena(): BuiltArena {
  const root = new THREE.Group();
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const lighting: ArenaLightPreset = {
    bgColor: 0x101424,
    fogColor: 0x101424,
    fogDensity: 0.014,
    hemiSky: 0x8ea6de,
    hemiGround: 0x202230,
    hemiIntensity: 1.3,
    ambientColor: 0x343b54,
    ambientIntensity: 0.72,
    moonColor: 0xd8e6ff,
    moonIntensity: 2.25,
    moonPos: [10, 26, 14],
    rimColor: 0xff9444,
    rimIntensity: 0.85,
    emberColor: 0xffb366,
  };

  const slateTex = createSlateRoofTexture();
  const stoneWallTex = createStoneWallTexture(305, '#202432', 42, 46, 58, 3, 3);

  const slateMat = new THREE.MeshStandardMaterial({
    map: slateTex,
    bumpMap: slateTex,
    bumpScale: 0.035,
    roughness: 0.82,
    metalness: 0.14,
  });

  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneWallTex,
    bumpMap: stoneWallTex,
    bumpScale: 0.03,
    roughness: 0.88,
    metalness: 0.08,
  });

  const trimStoneMat = new THREE.MeshStandardMaterial({
    color: 0x454a5c,
    roughness: 0.84,
    metalness: 0.1,
  });

  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0x9e7d45,
    roughness: 0.38,
    metalness: 0.82,
  });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x1d2029,
    roughness: 0.5,
    metalness: 0.78,
  });

  const emberMat = new THREE.MeshStandardMaterial({
    color: 0xff5a18,
    emissive: 0xff7020,
    emissiveIntensity: 1.35,
    roughness: 0.65,
  });

  // Main slate-tile rooftop floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 35), slateMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Subtle central gothic stone nave spine / ridge walkway
  const ridgeStrip = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 34), trimStoneMat);
  ridgeStrip.position.set(0, 0.04, 0);
  ridgeStrip.receiveShadow = true;
  root.add(ridgeStrip);

  // Sloped outer gothic slate eaves along east & west edges (x = ±13.5)
  const eaveGeo = new THREE.BoxGeometry(4.2, 0.45, 36.4);
  for (const side of [-1, 1]) {
    const eave = new THREE.Mesh(eaveGeo, slateMat);
    eave.position.set(side * 14.4, -0.9, 0);
    eave.rotation.z = -side * 0.48;
    eave.receiveShadow = true;
    root.add(eave);

    // Low stone parapet rail along east/west edges
    const railBase = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.85, 35.6), trimStoneMat);
    railBase.position.set(side * 12.9, 0.425, 0);
    railBase.castShadow = true;
    railBase.receiveShadow = true;
    root.add(railBase);

    const railCoping = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.18, 35.8), trimStoneMat);
    railCoping.position.set(side * 12.9, 0.92, 0);
    railCoping.castShadow = true;
    root.add(railCoping);
  }

  // Pointed Gothic Finials along east & west parapet rails
  const postGeo = new THREE.BoxGeometry(0.75, 1.5, 0.75);
  const spireTipGeo = new THREE.ConeGeometry(0.45, 1.35, 4);
  for (const side of [-1, 1]) {
    for (let z = -15.5; z <= 15.51; z += 6.2) {
      const post = new THREE.Mesh(postGeo, trimStoneMat);
      post.position.set(side * 12.9, 0.75, z);
      post.castShadow = true;
      post.receiveShadow = true;
      root.add(post);

      const tip = new THREE.Mesh(spireTipGeo, trimStoneMat);
      tip.position.set(side * 12.9, 2.15, z);
      tip.rotation.y = Math.PI / 4;
      tip.castShadow = true;
      root.add(tip);
    }
  }

  // South parapet edge + gothic finials
  const southRail = new THREE.Mesh(new THREE.BoxGeometry(26.4, 0.8, 0.65), trimStoneMat);
  southRail.position.set(0, 0.4, 17.2);
  southRail.castShadow = true;
  southRail.receiveShadow = true;
  root.add(southRail);

  for (const sx of [-9, -3, 3, 9]) {
    const sPost = new THREE.Mesh(postGeo, trimStoneMat);
    sPost.position.set(sx, 0.75, 17.2);
    sPost.castShadow = true;
    root.add(sPost);
    const sTip = new THREE.Mesh(spireTipGeo, trimStoneMat);
    sTip.position.set(sx, 2.15, 17.2);
    sTip.rotation.y = Math.PI / 4;
    root.add(sTip);
  }

  // Towering Undead Parish Bell Tower Spire at the North End (z = -18.5)
  const bellTower = new THREE.Group();
  bellTower.position.set(0, 0, -19.2);

  // Lower church nave facade & tower base
  const towerBase = new THREE.Mesh(new THREE.BoxGeometry(10.5, 10.5, 6.2), stoneMat);
  towerBase.position.set(0, 5.25, 0);
  towerBase.castShadow = true;
  towerBase.receiveShadow = true;
  bellTower.add(towerBase);

  // Side nave roof shoulders flanking the tower
  const shoulderGeo = new THREE.BoxGeometry(8.5, 4.2, 4.6);
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Mesh(shoulderGeo, stoneMat);
    shoulder.position.set(side * 9.0, 2.1, 0.4);
    shoulder.castShadow = true;
    shoulder.receiveShadow = true;
    bellTower.add(shoulder);

    const shoulderRoof = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.5, 5.0), slateMat);
    shoulderRoof.position.set(side * 9.0, 4.6, 0.4);
    shoulderRoof.rotation.z = -side * 0.22;
    bellTower.add(shoulderRoof);
  }

  // Gothic tower buttresses
  const tButtressGeo = new THREE.BoxGeometry(1.1, 11.2, 1.1);
  for (const bx of [-4.9, 4.9]) {
    for (const bz of [-2.8, 2.8]) {
      const tb = new THREE.Mesh(tButtressGeo, trimStoneMat);
      tb.position.set(bx, 5.6, bz);
      tb.castShadow = true;
      bellTower.add(tb);
    }
  }

  // Belfry cornice deck
  const belfryDeck = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.7, 7.0), trimStoneMat);
  belfryDeck.position.set(0, 10.6, 0);
  bellTower.add(belfryDeck);

  // Open Stone Belfry Arches (4 tall corner piers)
  const belfryPierGeo = new THREE.BoxGeometry(1.45, 7.4, 1.45);
  for (const bx of [-3.6, 3.6]) {
    for (const bz of [-2.1, 2.1]) {
      const bp = new THREE.Mesh(belfryPierGeo, trimStoneMat);
      bp.position.set(bx, 14.6, bz);
      bp.castShadow = true;
      bellTower.add(bp);
    }
  }

  // Belfry arch lintels & spire cornice
  const belfryCrown = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.1, 6.4), trimStoneMat);
  belfryCrown.position.set(0, 18.6, 0);
  belfryCrown.castShadow = true;
  bellTower.add(belfryCrown);

  // Corner spirelet pinnacles on belfry crown
  const miniSpireGeo = new THREE.ConeGeometry(0.62, 2.6, 4);
  for (const bx of [-4.1, 4.1]) {
    for (const bz of [-2.5, 2.5]) {
      const ms = new THREE.Mesh(miniSpireGeo, trimStoneMat);
      ms.position.set(bx, 20.4, bz);
      ms.rotation.y = Math.PI / 4;
      bellTower.add(ms);
    }
  }

  // Pointed Dark-Slate Spire Roof + Iron Finial Cross
  const mainSpire = new THREE.Mesh(new THREE.ConeGeometry(4.4, 9.6, 4), slateMat);
  mainSpire.position.set(0, 23.9, 0);
  mainSpire.rotation.y = Math.PI / 4;
  mainSpire.castShadow = true;
  bellTower.add(mainSpire);

  const finialPole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), ironMat);
  finialPole.position.set(0, 29.6, 0);
  bellTower.add(finialPole);

  const finialCross = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.14), ironMat);
  finialCross.position.set(0, 30.1, 0);
  bellTower.add(finialCross);

  // Visible Bronze Bell of Awakening hanging inside the Belfry
  const bellPivot = new THREE.Group();
  bellPivot.position.set(0, 17.8, 0);

  const yoke = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.38, 0.45), ironMat);
  yoke.position.y = -0.1;
  bellPivot.add(yoke);

  const bellCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.35, 1.8, 12), bronzeMat);
  bellCrown.position.y = -1.35;
  bellPivot.add(bellCrown);

  const bellSkirt = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.85, 1.15, 12), bronzeMat);
  bellSkirt.position.y = -2.65;
  bellPivot.add(bellSkirt);

  const bellLip = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.14, 6, 12), bronzeMat);
  bellLip.rotation.x = Math.PI / 2;
  bellLip.position.y = -3.22;
  bellPivot.add(bellLip);

  const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), ironMat);
  clapper.position.y = -3.38;
  bellPivot.add(clapper);

  bellTower.add(bellPivot);

  // Warm lantern glow inside belfry to highlight the bronze bell
  const belfryLight = new THREE.PointLight(0xffb866, 22, 22, 1.3);
  belfryLight.position.set(0, 14.4, 1.8);
  bellTower.add(belfryLight);

  root.add(bellTower);

  // 4 Glowing Iron Rooftop Braziers + 4 Warm PointLights
  const outerFlameGeo = new THREE.ConeGeometry(0.22, 0.68, 7);
  const innerFlameGeo = new THREE.ConeGeometry(0.11, 0.4, 6);
  const outerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff7020,
    transparent: true,
    opacity: 0.9,
  });
  const innerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffe896,
    transparent: true,
    opacity: 0.96,
  });

  const brazierCoords: Array<[number, number]> = [
    [-11.2, -12.5],
    [11.2, -12.5],
    [-11.2, 12.5],
    [11.2, 12.5],
  ];

  for (let i = 0; i < brazierCoords.length; i++) {
    const [bx, bz] = brazierCoords[i];
    const brazier = createFireBrazier(
      bx,
      0,
      bz,
      ironMat,
      emberMat,
      outerFlameGeo,
      innerFlameGeo,
      outerFlameMat,
      innerFlameMat,
      i * 1.55,
      torches
    );
    root.add(brazier);

    const light = new THREE.PointLight(0xff893b, 26, 26, 1.35);
    light.position.set(bx, 2.5, bz);
    root.add(light);
    torchLights.push({
      light,
      baseIntensity: 26,
      phase: i * 1.6 + 0.5,
    });
  }

  return {
    root,
    bounds: { minX: -12.5, maxX: 12.5, minZ: -16.5, maxZ: 16.5 },
    pillars: [],
    torches,
    torchLights,
    lighting,
    updateExtra: (_dt: number, elapsed: number) => {
      // Gentle wind sway on the Parish Bell in the belfry
      bellPivot.rotation.z = Math.sin(elapsed * 1.15) * 0.055;
    },
  };
}

/**
 * 4. Sif, el Gran Lobo Gris — Darkroot Garden Forest Clearing
 */
export function buildDarkrootArena(): BuiltArena {
  const root = new THREE.Group();
  const rng = createRng(4040);

  const lighting: ArenaLightPreset = {
    bgColor: 0x0b151a,
    fogColor: 0x0b151a,
    fogDensity: 0.017,
    hemiSky: 0x90cad6,
    hemiGround: 0x162621,
    hemiIntensity: 1.35,
    ambientColor: 0x294247,
    ambientIntensity: 0.75,
    moonColor: 0xcff2ff,
    moonIntensity: 2.4,
    moonPos: [10, 26, 14],
    rimColor: 0x6bd4ff,
    rimIntensity: 0.95,
    emberColor: 0xb8f0ff,
  };

  const floorTex = createForestFloorTexture();
  const gravestoneTex = createStoneWallTexture(409, '#242b2d', 54, 62, 66, 2, 3);

  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    bumpMap: floorTex,
    bumpScale: 0.045,
    roughness: 0.94,
    metalness: 0.03,
  });

  const stoneMat = new THREE.MeshStandardMaterial({
    map: gravestoneTex,
    bumpMap: gravestoneTex,
    bumpScale: 0.035,
    roughness: 0.88,
    metalness: 0.08,
  });

  const mossStoneMat = new THREE.MeshStandardMaterial({
    color: 0x2c3b34,
    roughness: 0.92,
    metalness: 0.04,
  });

  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x2f231b,
    roughness: 0.95,
    metalness: 0.02,
  });

  const pineDarkMat = new THREE.MeshStandardMaterial({
    color: 0x172b22,
    roughness: 0.9,
    metalness: 0.03,
  });

  const pineDeepMat = new THREE.MeshStandardMaterial({
    color: 0x1e382b,
    roughness: 0.88,
    metalness: 0.03,
  });

  const silverBladeMat = new THREE.MeshStandardMaterial({
    color: 0xc8d8e6,
    emissive: 0x243b4a,
    emissiveIntensity: 0.45,
    roughness: 0.28,
    metalness: 0.88,
  });

  const swordHiltMat = new THREE.MeshStandardMaterial({
    color: 0x455a70,
    roughness: 0.42,
    metalness: 0.72,
  });

  // Circular mossy forest floor
  const floor = new THREE.Mesh(new THREE.CircleGeometry(22, 48), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Subtle weathered stone clearing ring around perimeter (radius ~17.2)
  const ringStoneGeo = new THREE.BoxGeometry(2.1, 0.14, 0.9);
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2;
    const r = 17.05 + (rng() - 0.5) * 0.35;
    const stone = new THREE.Mesh(ringStoneGeo, i % 3 === 0 ? mossStoneMat : stoneMat);
    stone.position.set(Math.cos(angle) * r, 0.05, Math.sin(angle) * r);
    stone.rotation.y = -angle + Math.PI / 2 + (rng() - 0.5) * 0.12;
    stone.receiveShadow = true;
    root.add(stone);
  }

  // Dense ring of ~22 dark stylized low-poly twisted pine & deadwood trees
  const trunkLowerGeo = new THREE.CylinderGeometry(0.32, 0.56, 3.6, 6);
  const trunkUpperGeo = new THREE.CylinderGeometry(0.16, 0.32, 3.8, 6);
  const coneBaseGeo = new THREE.ConeGeometry(2.4, 4.2, 7);
  const coneMidGeo = new THREE.ConeGeometry(1.9, 3.8, 7);
  const coneTopGeo = new THREE.ConeGeometry(1.25, 3.2, 6);
  const branchGeo = new THREE.CylinderGeometry(0.06, 0.14, 2.4, 5);

  const treeCount = 22;
  for (let i = 0; i < treeCount; i++) {
    const angle = (i / treeCount) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    // Leave a clear theatrical frame right behind Artorias's gravestone (north: -Z, angle ~ -PI/2)
    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    if (nz < -0.9 && Math.abs(nx) < 0.36) {
      continue;
    }

    const dist = 18.6 + rng() * 5.2;
    const tx = nx * dist;
    const tz = nz * dist;
    const scale = 0.85 + rng() * 0.55;

    const tree = new THREE.Group();
    tree.position.set(tx, 0, tz);
    tree.scale.setScalar(scale);

    const lowerTrunk = new THREE.Mesh(trunkLowerGeo, trunkMat);
    lowerTrunk.position.y = 1.7;
    lowerTrunk.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI, (rng() - 0.5) * 0.14);
    lowerTrunk.castShadow = true;
    lowerTrunk.receiveShadow = true;
    tree.add(lowerTrunk);

    const upperTrunk = new THREE.Mesh(trunkUpperGeo, trunkMat);
    upperTrunk.position.set((rng() - 0.5) * 0.25, 4.9, (rng() - 0.5) * 0.25);
    upperTrunk.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI, (rng() - 0.5) * 0.16);
    upperTrunk.castShadow = true;
    tree.add(upperTrunk);

    const isDeadwood = i % 5 === 2;
    if (isDeadwood) {
      for (let b = 0; b < 3; b++) {
        const branch = new THREE.Mesh(branchGeo, trunkMat);
        branch.position.set(0, 3.8 + b * 1.1, 0);
        branch.rotation.set(0.55 + rng() * 0.3, b * 2.1 + rng() * 0.4, 0.55);
        branch.castShadow = true;
        tree.add(branch);
      }
    } else {
      const fMat = i % 2 === 0 ? pineDarkMat : pineDeepMat;
      const c1 = new THREE.Mesh(coneBaseGeo, fMat);
      c1.position.y = 5.2;
      c1.rotation.y = rng() * Math.PI;
      c1.castShadow = true;
      c1.receiveShadow = true;
      tree.add(c1);

      const c2 = new THREE.Mesh(coneMidGeo, fMat);
      c2.position.y = 7.4;
      c2.rotation.y = rng() * Math.PI;
      c2.castShadow = true;
      tree.add(c2);

      const c3 = new THREE.Mesh(coneTopGeo, fMat);
      c3.position.y = 9.4;
      c3.rotation.y = rng() * Math.PI;
      c3.castShadow = true;
      tree.add(c3);
    }

    root.add(tree);
  }

  // Scattered mossy boulders around the clearing rim
  const boulderGeo = new THREE.DodecahedronGeometry(1.0, 0);
  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * Math.PI * 2 + 0.18;
    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    if (nz < -0.92 && Math.abs(nx) < 0.32) continue;

    const r = 17.5 + rng() * 2.6;
    const boulder = new THREE.Mesh(boulderGeo, i % 2 === 0 ? mossStoneMat : stoneMat);
    boulder.position.set(nx * r, 0.35 + rng() * 0.25, nz * r);
    boulder.scale.set(0.8 + rng() * 0.9, 0.55 + rng() * 0.5, 0.8 + rng() * 0.85);
    boulder.rotation.set(rng() * 0.6, rng() * Math.PI, rng() * 0.6);
    boulder.castShadow = true;
    boulder.receiveShadow = true;
    root.add(boulder);
  }

  // Iconic Artorias's Giant Gravestone on the North Edge (z = -17.5)
  const monument = new THREE.Group();
  monument.position.set(0, 0, -17.5);

  // Stepped stone dais
  const dais1 = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.45, 4.4), stoneMat);
  dais1.position.set(0, 0.225, 0.2);
  dais1.receiveShadow = true;
  dais1.castShadow = true;
  monument.add(dais1);

  const dais2 = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.45, 3.2), stoneMat);
  dais2.position.set(0, 0.675, 0.1);
  dais2.receiveShadow = true;
  dais2.castShadow = true;
  monument.add(dais2);

  // Massive weathered gothic headstone (~7 units tall)
  const headstoneBase = new THREE.Mesh(new THREE.BoxGeometry(3.8, 5.2, 1.15), stoneMat);
  headstoneBase.position.set(0, 3.4, -0.5);
  headstoneBase.castShadow = true;
  headstoneBase.receiveShadow = true;
  monument.add(headstoneBase);

  // Gothic pointed headstone crown
  const crownSlopeGeo = new THREE.BoxGeometry(2.7, 1.35, 1.18);
  for (const side of [-1, 1]) {
    const slope = new THREE.Mesh(crownSlopeGeo, stoneMat);
    slope.position.set(side * 0.9, 6.25, -0.5);
    slope.rotation.z = -side * 0.52;
    slope.castShadow = true;
    monument.add(slope);
  }

  // Carved stone side pilasters & cross relief on gravestone face
  const sideRibGeo = new THREE.BoxGeometry(0.45, 5.4, 0.35);
  for (const side of [-1, 1]) {
    const rib = new THREE.Mesh(sideRibGeo, mossStoneMat);
    rib.position.set(side * 1.55, 3.45, 0.12);
    monument.add(rib);
  }

  const crossVert = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.4, 0.2), mossStoneMat);
  crossVert.position.set(0, 4.0, 0.1);
  monument.add(crossVert);

  const crossHoriz = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.2), mossStoneMat);
  crossHoriz.position.set(0, 4.65, 0.1);
  monument.add(crossHoriz);

  // Giant Silver Greatsword of Artorias planted upright in front of the gravestone
  const greatsword = new THREE.Group();
  greatsword.position.set(0, 0.9, 0.88);
  greatsword.rotation.x = 0.06;

  // Wide silvery-steel blade sunk into the stone dais
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.6, 0.09), silverBladeMat);
  blade.position.y = 1.65;
  blade.castShadow = true;
  greatsword.add(blade);

  const bladeSpine = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.55, 0.14), silverBladeMat);
  bladeSpine.position.y = 1.68;
  greatsword.add(bladeSpine);

  // Ornate swept crossguard
  const guardCenter = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 0.24), swordHiltMat);
  guardCenter.position.y = 3.48;
  guardCenter.castShadow = true;
  greatsword.add(guardCenter);

  const guardWingGeo = new THREE.BoxGeometry(0.85, 0.18, 0.18);
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(guardWingGeo, swordHiltMat);
    wing.position.set(side * 0.56, 3.56, 0);
    wing.rotation.z = side * 0.28;
    wing.castShadow = true;
    greatsword.add(wing);
  }

  // Hilt & heavy pommel
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 1.05, 8), swordHiltMat);
  grip.position.y = 4.1;
  grip.castShadow = true;
  greatsword.add(grip);

  const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), silverBladeMat);
  pommel.position.y = 4.72;
  pommel.castShadow = true;
  greatsword.add(pommel);

  monument.add(greatsword);

  // Soft cool moonlight illuminating Artorias's gravestone & greatsword
  const graveMoonLight = new THREE.PointLight(0x9be2ff, 20, 22, 1.25);
  graveMoonLight.position.set(0, 5.8, 3.4);
  monument.add(graveMoonLight);

  root.add(monument);

  return {
    root,
    bounds: {
      minX: -16.5,
      maxX: 16.5,
      minZ: -16.5,
      maxZ: 16.5,
      circularRadius: 16.5,
    },
    pillars: [],
    torches: [],
    torchLights: [],
    lighting,
  };
}
