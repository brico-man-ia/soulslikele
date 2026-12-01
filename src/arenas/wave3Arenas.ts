import * as THREE from 'three';
import type { ArenaPillar } from '../types';
import type { ArenaTorchLight, ArenaTorchVisual, BuiltArena } from './types';

function createCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 4,
  repeatY = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function createDestructibleColumn(
  id: number,
  x: number,
  z: number,
  radius: number,
  height: number,
  colMat: THREE.Material,
  baseMat: THREE.Material
): { pillar: ArenaPillar; container: THREE.Group } {
  const container = new THREE.Group();
  container.position.set(x, 0, z);

  const mesh = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.15, radius * 1.25, 0.7, 7),
    baseMat
  );
  base.position.y = 0.35;
  base.castShadow = true;
  base.receiveShadow = true;
  mesh.add(base);

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.88, radius * 1.02, height, 7),
    colMat
  );
  shaft.position.y = 0.7 + height * 0.5;
  shaft.castShadow = true;
  shaft.receiveShadow = true;
  mesh.add(shaft);

  const rubbleMesh = new THREE.Group();
  rubbleMesh.visible = false;
  const stump = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.95, radius * 1.2, 0.9, 7),
    baseMat
  );
  stump.position.y = 0.45;
  stump.castShadow = true;
  stump.receiveShadow = true;
  rubbleMesh.add(stump);

  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + id * 0.5;
    const chunk = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.28 + (i % 3) * 0.1, 0),
      colMat
    );
    chunk.position.set(
      Math.cos(angle) * (radius + 0.35),
      0.22,
      Math.sin(angle) * (radius + 0.35)
    );
    chunk.rotation.set(i * 0.7, i * 1.1, i * 0.4);
    chunk.castShadow = true;
    rubbleMesh.add(chunk);
  }

  container.add(mesh, rubbleMesh);
  return {
    container,
    pillar: {
      id,
      position: new THREE.Vector3(x, 0, z),
      radius,
      intact: true,
      mesh,
      rubbleMesh,
    },
  };
}

function createBrazier(
  x: number,
  y: number,
  z: number,
  flameColorOuter: number,
  flameColorInner: number,
  scale = 1
): { group: THREE.Group; torch: ArenaTorchVisual } {
  const group = new THREE.Group();
  group.position.set(x, y, z);

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x222026,
    roughness: 0.55,
    metalness: 0.75,
  });
  const bowl = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62 * scale, 0.34 * scale, 0.55 * scale, 8),
    ironMat
  );
  bowl.position.y = 0.75 * scale;
  bowl.castShadow = true;
  group.add(bowl);

  const stand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16 * scale, 0.28 * scale, 0.65 * scale, 6),
    ironMat
  );
  stand.position.y = 0.32 * scale;
  group.add(stand);

  const outerFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.42 * scale, 1.25 * scale, 7),
    new THREE.MeshBasicMaterial({
      color: flameColorOuter,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  outerFlame.position.y = 1.45 * scale;
  group.add(outerFlame);

  const innerFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.22 * scale, 0.78 * scale, 6),
    new THREE.MeshBasicMaterial({
      color: flameColorInner,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  innerFlame.position.y = 1.32 * scale;
  group.add(innerFlame);

  return {
    group,
    torch: {
      outerFlame,
      innerFlame,
      phase: x * 0.7 + z * 0.4,
      baseScaleY: 1,
    },
  };
}

/**
 * 1. Gravelord Nito — Tomb of the Giants subterranean crypt
 */
export function buildTombArena(): BuiltArena {
  const root = new THREE.Group();
  const pillars: ArenaPillar[] = [];
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const floorTex = createCanvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#181c1a';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 240; i++) {
        const x = (i * 73) % s;
        const y = (i * 139) % s;
        ctx.fillStyle = i % 3 === 0 ? '#242c28' : '#111513';
        ctx.fillRect(x, y, 16, 12);
      }
      ctx.strokeStyle = '#0c0f0e';
      ctx.lineWidth = 2;
      for (let g = 0; g < s; g += 64) {
        ctx.beginPath();
        ctx.moveTo(g, 0);
        ctx.lineTo(g, s);
        ctx.moveTo(0, g);
        ctx.lineTo(s, g);
        ctx.stroke();
      }
    },
    6,
    6
  );

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(21, 48),
    new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.92,
      metalness: 0.05,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x222926,
    roughness: 0.94,
    metalness: 0.06,
  });
  const boneMat = new THREE.MeshStandardMaterial({
    color: 0xbcb29d,
    roughness: 0.78,
    metalness: 0.06,
  });
  const sarcophagusMat = new THREE.MeshStandardMaterial({
    color: 0x323936,
    roughness: 0.88,
    metalness: 0.1,
  });

  // Perimeter rough cavern rocks, stone sarcophagi & giant skeletal rib arches
  const segments = 18;
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const rx = Math.cos(angle) * 18.2;
    const rz = Math.sin(angle) * 18.2;

    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(3.4 + (i % 3) * 0.9, 0),
      rockMat
    );
    rock.position.set(rx, 3.2 + (i % 2) * 1.4, rz);
    rock.scale.set(1.1, 1.9, 1.1);
    rock.rotation.set(i * 0.2, angle, 0);
    rock.receiveShadow = true;
    root.add(rock);

    if (i % 2 === 0) {
      // Stone sarcophagus along crypt perimeter
      const tomb = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 1.15, 1.2),
        sarcophagusMat
      );
      tomb.position.set(Math.cos(angle) * 16.5, 0.58, Math.sin(angle) * 16.5);
      tomb.rotation.y = -angle + Math.PI / 2;
      tomb.castShadow = true;
      tomb.receiveShadow = true;
      root.add(tomb);
    } else {
      // Giant curved bone rib protruding from cavern wall
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(4.2, 0.24, 6, 12, Math.PI * 0.65),
        boneMat
      );
      rib.position.set(Math.cos(angle) * 16.8, 1.5, Math.sin(angle) * 16.8);
      rib.rotation.y = -angle + Math.PI;
      rib.rotation.z = 0.35;
      root.add(rib);
    }
  }

  // 4 destructible cavern rock columns
  const colCoords: Array<[number, number]> = [
    [-8.5, -6.5],
    [8.5, -6.5],
    [-8.5, 6.5],
    [8.5, 6.5],
  ];
  colCoords.forEach(([x, z], idx) => {
    const { container, pillar } = createDestructibleColumn(
      idx,
      x,
      z,
      1.15,
      7.2,
      rockMat,
      sarcophagusMat
    );
    root.add(container);
    pillars.push(pillar);
  });

  // 4 eerie necrotic teal-green crypt lights
  const lightCoords: Array<[number, number, number]> = [
    [-12.5, 4.0, -10],
    [12.5, 4.0, -10],
    [-12.5, 4.0, 10],
    [12.5, 4.0, 10],
  ];
  lightCoords.forEach(([x, y, z], i) => {
    const light = new THREE.PointLight(0x4dffaa, 22, 26, 1.4);
    light.position.set(x, y, z);
    root.add(light);
    torchLights.push({ light, baseIntensity: 22, phase: i * 1.6 });
  });

  return {
    root,
    bounds: { minX: -16, maxX: 16, minZ: -16, maxZ: 16, circularRadius: 16.0 },
    pillars,
    torches,
    torchLights,
    lighting: {
      bgColor: 0x090e0d,
      fogColor: 0x090e0d,
      fogDensity: 0.02,
      hemiSky: 0x76a897,
      hemiGround: 0x16211d,
      hemiIntensity: 1.2,
      ambientColor: 0x243832,
      ambientIntensity: 0.7,
      moonColor: 0xa6dec8,
      moonIntensity: 2.0,
      moonPos: [10, 24, 14],
      rimColor: 0x4dffaa,
      rimIntensity: 0.9,
      emberColor: 0x6bffb8,
    },
  };
}

/**
 * 2. The Four Kings — The Pitch-Black Abyss (ZERO walls, pillars, or torches!)
 */
export function buildAbyssArena(): BuiltArena {
  const root = new THREE.Group();

  // Subtle dark radial void floor so players sense movement without breaking Abyss illusion
  const voidTex = createCanvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = '#030307';
      ctx.fillRect(0, 0, s, s);
      const cx = s / 2;
      const cy = s / 2;
      for (let r = 24; r < s / 2; r += 36) {
        ctx.strokeStyle = 'rgba(110, 82, 185, 0.14)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    },
    1,
    1
  );

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(34, 48),
    new THREE.MeshStandardMaterial({
      map: voidTex,
      color: 0x070712,
      roughness: 0.32,
      metalness: 0.65,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Faint pulsing ghostly Abyss rings on the floor
  const rings: THREE.Mesh[] = [];
  const ringRadii = [6, 12, 18.5];
  for (let i = 0; i < ringRadii.length; i++) {
    const r = ringRadii[i];
    const mat = new THREE.MeshBasicMaterial({
      color: i === 2 ? 0x6b3fa0 : 0x465899,
      transparent: true,
      opacity: i === 2 ? 0.24 : 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.08, r + 0.08, 64), mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    root.add(ring);
    rings.push(ring);
  }

  return {
    root,
    bounds: { minX: -19, maxX: 19, minZ: -19, maxZ: 19, circularRadius: 19.0 },
    pillars: [],
    torches: [],
    torchLights: [],
    lighting: {
      bgColor: 0x020205,
      fogColor: 0x020205,
      fogDensity: 0.022,
      hemiSky: 0x6b8eb8,
      hemiGround: 0x0e0c1f,
      hemiIntensity: 1.3,
      ambientColor: 0x2d3554,
      ambientIntensity: 0.75,
      moonColor: 0xbad6ff,
      moonIntensity: 2.1,
      moonPos: [10, 24, 14],
      rimColor: 0xb45eff,
      rimIntensity: 1.2,
      emberColor: 0x9b6bff,
    },
    updateExtra: (_dt, elapsed) => {
      for (let i = 0; i < rings.length; i++) {
        const mat = rings[i].material as THREE.MeshBasicMaterial;
        mat.opacity = (i === 2 ? 0.22 : 0.12) + Math.sin(elapsed * 1.8 + i * 1.4) * 0.06;
      }
    },
  };
}

/**
 * 3. Gwyn, Lord of Cinder — Kiln of the First Flame
 */
export function buildKilnArena(): BuiltArena {
  const root = new THREE.Group();
  const pillars: ArenaPillar[] = [];
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  // Pale grey-white ash floor with faint glowing ember fissures
  const ashTex = createCanvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#474340';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 320; i++) {
        const x = (i * 67) % s;
        const y = (i * 113) % s;
        ctx.fillStyle = i % 4 === 0 ? '#5e5852' : '#35312e';
        ctx.fillRect(x, y, 12, 10);
      }
      ctx.strokeStyle = 'rgba(255, 115, 30, 0.28)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo((i * 47) % s, 0);
        ctx.lineTo((i * 89 + 40) % s, s);
        ctx.stroke();
      }
    },
    6,
    6
  );

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(21, 48),
    new THREE.MeshStandardMaterial({
      map: ashTex,
      roughness: 0.95,
      metalness: 0.04,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  const charredMat = new THREE.MeshStandardMaterial({
    color: 0x262220,
    roughness: 0.9,
    metalness: 0.14,
  });
  const ashMoundMat = new THREE.MeshStandardMaterial({
    color: 0x5c5650,
    roughness: 0.96,
    metalness: 0.02,
  });

  // Ring of charred melted gothic columns & ash dunes around the Kiln
  const ruinsCount = 16;
  for (let i = 0; i < ruinsCount; i++) {
    const angle = (i / ruinsCount) * Math.PI * 2;
    const rx = Math.cos(angle) * 18.0;
    const rz = Math.sin(angle) * 18.0;
    const h = 5.5 + (i % 4) * 2.6;

    const ruinedCol = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.35, h, 7),
      charredMat
    );
    ruinedCol.position.set(rx, h * 0.5, rz);
    ruinedCol.rotation.z = ((i % 3) - 1) * 0.12;
    ruinedCol.castShadow = true;
    ruinedCol.receiveShadow = true;
    root.add(ruinedCol);

    const dune = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), ashMoundMat);
    dune.position.set(Math.cos(angle) * 17.0, 0.4, Math.sin(angle) * 17.0);
    dune.scale.set(1.4, 0.45, 1.2);
    root.add(dune);
  }

  // 4 destructible charred pillars inside the Kiln
  const colCoords: Array<[number, number]> = [
    [-8.5, -6],
    [8.5, -6],
    [-8.5, 6],
    [8.5, 6],
  ];
  colCoords.forEach(([x, z], idx) => {
    const { container, pillar } = createDestructibleColumn(
      idx,
      x,
      z,
      1.1,
      6.4,
      charredMat,
      ashMoundMat
    );
    root.add(container);
    pillars.push(pillar);
  });

  // The First Flame Bonfire on the north side (0, 0, -14.8)
  const bonfireGroup = new THREE.Group();
  bonfireGroup.position.set(0, 0, -14.8);

  const emberMound = new THREE.Mesh(
    new THREE.ConeGeometry(1.85, 0.9, 10),
    new THREE.MeshStandardMaterial({
      color: 0x3b2a22,
      emissive: 0xff5511,
      emissiveIntensity: 0.7,
      roughness: 0.9,
    })
  );
  emberMound.position.y = 0.45;
  bonfireGroup.add(emberMound);

  const swordMat = new THREE.MeshStandardMaterial({
    color: 0x3d3a3c,
    roughness: 0.4,
    metalness: 0.85,
  });
  const coiledBlade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.1, 3.0, 6),
    swordMat
  );
  coiledBlade.position.y = 1.9;
  coiledBlade.rotation.z = 0.12;
  bonfireGroup.add(coiledBlade);

  const coiledGuard = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.12, 0.16), swordMat);
  coiledGuard.position.set(0.14, 2.75, 0);
  coiledGuard.rotation.z = 0.12;
  bonfireGroup.add(coiledGuard);

  const outerFlame = new THREE.Mesh(
    new THREE.ConeGeometry(1.15, 3.6, 8),
    new THREE.MeshBasicMaterial({
      color: 0xff6e1a,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  outerFlame.position.y = 2.1;
  bonfireGroup.add(outerFlame);

  const innerFlame = new THREE.Mesh(
    new THREE.ConeGeometry(0.62, 2.3, 7),
    new THREE.MeshBasicMaterial({
      color: 0xffe482,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  innerFlame.position.y = 1.7;
  bonfireGroup.add(innerFlame);

  torches.push({ outerFlame, innerFlame, phase: 0, baseScaleY: 1 });
  root.add(bonfireGroup);

  const firstFlameLight = new THREE.PointLight(0xff842b, 42, 32, 1.3);
  firstFlameLight.position.set(0, 3.5, -14.5);
  root.add(firstFlameLight);
  torchLights.push({ light: firstFlameLight, baseIntensity: 42, phase: 0 });

  // 3 warm cinder rim lights
  const rimLights: Array<[number, number, number]> = [
    [-13, 4.2, 4],
    [13, 4.2, 4],
    [0, 4.0, 14],
  ];
  rimLights.forEach(([x, y, z], i) => {
    const l = new THREE.PointLight(0xff6b22, 20, 26, 1.4);
    l.position.set(x, y, z);
    root.add(l);
    torchLights.push({ light: l, baseIntensity: 20, phase: i * 1.9 + 1 });
  });

  return {
    root,
    bounds: { minX: -16, maxX: 16, minZ: -16, maxZ: 16, circularRadius: 16.0 },
    pillars,
    torches,
    torchLights,
    lighting: {
      bgColor: 0x1e1511,
      fogColor: 0x1e1511,
      fogDensity: 0.015,
      hemiSky: 0xf0cca0,
      hemiGround: 0x3b251a,
      hemiIntensity: 1.4,
      ambientColor: 0x543929,
      ambientIntensity: 0.78,
      moonColor: 0xffdca8,
      moonIntensity: 2.5,
      moonPos: [12, 24, 14],
      rimColor: 0xff6a1a,
      rimIntensity: 1.3,
      emberColor: 0xff8c2b,
    },
  };
}

/**
 * 4. Knight Artorias — Circular Ruined Oolacile Colosseum
 */
export function buildOolacileArena(): BuiltArena {
  const root = new THREE.Group();
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const sandTex = createCanvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#473e3c';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 260; i++) {
        const x = (i * 83) % s;
        const y = (i * 131) % s;
        ctx.fillStyle = i % 3 === 0 ? '#594e4a' : '#383033';
        ctx.fillRect(x, y, 14, 12);
      }
      ctx.strokeStyle = '#292228';
      ctx.lineWidth = 2;
      for (let g = 0; g < s; g += 64) {
        ctx.beginPath();
        ctx.moveTo(g, 0);
        ctx.lineTo(g, s);
        ctx.moveTo(0, g);
        ctx.lineTo(s, g);
        ctx.stroke();
      }
    },
    6,
    6
  );

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(17.8, 48),
    new THREE.MeshStandardMaterial({
      map: sandTex,
      roughness: 0.9,
      metalness: 0.06,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Faint circular stone duel ring in the center of the colosseum
  const duelRing = new THREE.Mesh(
    new THREE.RingGeometry(8.2, 8.6, 48),
    new THREE.MeshStandardMaterial({
      color: 0x615568,
      roughness: 0.85,
      side: THREE.DoubleSide,
    })
  );
  duelRing.rotation.x = -Math.PI / 2;
  duelRing.position.y = 0.02;
  duelRing.receiveShadow = true;
  root.add(duelRing);

  const colosseumStoneMat = new THREE.MeshStandardMaterial({
    color: 0x3b3545,
    roughness: 0.88,
    metalness: 0.08,
  });
  const colosseumTrimMat = new THREE.MeshStandardMaterial({
    color: 0x4f475e,
    roughness: 0.82,
    metalness: 0.1,
  });

  // Tiered circular amphitheater seating & ruined colonnade around perimeter
  const tiers = [
    { r: 17.5, h: 1.8, thick: 1.4 },
    { r: 19.2, h: 3.6, thick: 1.6 },
    { r: 21.0, h: 5.4, thick: 1.8 },
  ];
  for (const tier of tiers) {
    const ringWall = new THREE.Mesh(
      new THREE.CylinderGeometry(tier.r + tier.thick, tier.r + tier.thick, tier.h, 28, 1, true),
      colosseumStoneMat
    );
    ringWall.position.y = tier.h * 0.5;
    ringWall.material.side = THREE.DoubleSide;
    root.add(ringWall);

    const ledge = new THREE.Mesh(
      new THREE.RingGeometry(tier.r, tier.r + tier.thick, 28),
      colosseumTrimMat
    );
    ledge.rotation.x = -Math.PI / 2;
    ledge.position.y = tier.h;
    root.add(ledge);
  }

  // Ruined outer colonnade pillars with twilight gaps
  const arches = 16;
  for (let i = 0; i < arches; i++) {
    if (i === 3 || i === 11) continue; // Ruined gaps showing violet sky
    const angle = (i / arches) * Math.PI * 2;
    const px = Math.cos(angle) * 20.2;
    const pz = Math.sin(angle) * 20.2;
    const h = i % 3 === 0 ? 7.2 : 10.5;
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.65, 0.78, h, 8),
      colosseumTrimMat
    );
    pillar.position.set(px, h * 0.5 + 3.0, pz);
    pillar.castShadow = true;
    root.add(pillar);
  }

  // 4 violet-tinted twilight colosseum braziers around the rim
  const brazierAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  brazierAngles.forEach((a, i) => {
    const bx = Math.cos(a) * 16.4;
    const bz = Math.sin(a) * 16.4;
    const { group, torch } = createBrazier(bx, 0, bz, 0x9b55ff, 0xe8ccff, 1.05);
    root.add(group);
    torches.push(torch);

    const light = new THREE.PointLight(0x9a62ff, 26, 26, 1.35);
    light.position.set(bx, 3.0, bz);
    root.add(light);
    torchLights.push({ light, baseIntensity: 26, phase: i * 1.5 });
  });

  return {
    root,
    bounds: { minX: -16, maxX: 16, minZ: -16, maxZ: 16, circularRadius: 16.0 },
    pillars: [],
    torches,
    torchLights,
    lighting: {
      bgColor: 0x120f1f,
      fogColor: 0x120f1f,
      fogDensity: 0.015,
      hemiSky: 0xa499de,
      hemiGround: 0x251c36,
      hemiIntensity: 1.35,
      ambientColor: 0x3f3459,
      ambientIntensity: 0.75,
      moonColor: 0xdad4ff,
      moonIntensity: 2.35,
      moonPos: [12, 24, 14],
      rimColor: 0x8844ff,
      rimIntensity: 1.15,
      emberColor: 0xb68cff,
    },
  };
}
