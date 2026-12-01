import * as THREE from 'three';
import type { ArenaPillar } from '../types';
import type { ArenaTorchLight, ArenaTorchVisual, BuiltArena } from './types';

function createCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 5,
  repeatY = 5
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
  trimMat: THREE.Material,
  sides = 10
): { pillar: ArenaPillar; container: THREE.Group } {
  const container = new THREE.Group();
  container.position.set(x, 0, z);

  const mesh = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.18, radius * 1.28, 0.75, sides),
    trimMat
  );
  base.position.y = 0.375;
  base.castShadow = true;
  base.receiveShadow = true;
  mesh.add(base);

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.9, radius * 1.0, height, sides),
    colMat
  );
  shaft.position.y = 0.75 + height * 0.5;
  shaft.castShadow = true;
  shaft.receiveShadow = true;
  mesh.add(shaft);

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.28, radius * 1.02, 0.65, sides),
    trimMat
  );
  cap.position.y = 0.75 + height + 0.32;
  cap.castShadow = true;
  mesh.add(cap);

  const rubbleMesh = new THREE.Group();
  rubbleMesh.visible = false;
  const stump = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.96, radius * 1.22, 0.95, sides),
    trimMat
  );
  stump.position.y = 0.48;
  stump.castShadow = true;
  stump.receiveShadow = true;
  rubbleMesh.add(stump);

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + id * 0.4;
    const chunk = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.28 + (i % 3) * 0.1, 0),
      colMat
    );
    chunk.position.set(Math.cos(a) * (radius + 0.35), 0.24, Math.sin(a) * (radius + 0.35));
    chunk.rotation.set(i * 0.6, i * 1.2, i * 0.5);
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
  scale = 1
): { group: THREE.Group; torch: ArenaTorchVisual } {
  const group = new THREE.Group();
  group.position.set(x, y, z);

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x252229,
    roughness: 0.55,
    metalness: 0.78,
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
      color: 0xff6b1a,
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
      color: 0xffe485,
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
      phase: x * 0.6 + z * 0.5,
      baseScaleY: 1,
    },
  };
}

/**
 * 1. Chaos Witch Quelaag — Volcanic Spider Cavern
 */
export function buildChaosArena(): BuiltArena {
  const root = new THREE.Group();
  const pillars: ArenaPillar[] = [];
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const basaltTex = createCanvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#241513';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 240; i++) {
        const x = (i * 71) % s;
        const y = (i * 127) % s;
        ctx.fillStyle = i % 3 === 0 ? '#331c18' : '#180d0c';
        ctx.fillRect(x, y, 16, 12);
      }
      ctx.strokeStyle = 'rgba(255, 84, 24, 0.22)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo((i * 53) % s, 0);
        ctx.lineTo((i * 97 + 30) % s, s);
        ctx.stroke();
      }
    },
    6,
    6
  );

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(17.2, 48),
    new THREE.MeshStandardMaterial({
      map: basaltTex,
      roughness: 0.9,
      metalness: 0.08,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Glowing molten lava moat around the outer cavern perimeter
  const lavaMat = new THREE.MeshBasicMaterial({
    color: 0xff4810,
    side: THREE.DoubleSide,
  });
  const lavaRing = new THREE.Mesh(new THREE.RingGeometry(16.6, 22.0, 48), lavaMat);
  lavaRing.rotation.x = -Math.PI / 2;
  lavaRing.position.y = -0.15;
  root.add(lavaRing);

  const cavernRockMat = new THREE.MeshStandardMaterial({
    color: 0x2d1816,
    roughness: 0.94,
    metalness: 0.08,
  });
  const magmaRockMat = new THREE.MeshStandardMaterial({
    color: 0x3b1c17,
    emissive: 0x6e1805,
    emissiveIntensity: 0.55,
    roughness: 0.88,
  });

  // Pale translucent spiderweb drapes hanging from cavern arches
  const webMat = new THREE.MeshBasicMaterial({
    color: 0xe6ddd5,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const segments = 16;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const rx = Math.cos(a) * 18.8;
    const rz = Math.sin(a) * 18.8;

    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(3.5 + (i % 3) * 0.9, 0),
      i % 3 === 0 ? magmaRockMat : cavernRockMat
    );
    rock.position.set(rx, 3.6 + (i % 2) * 1.6, rz);
    rock.scale.set(1.1, 2.0, 1.1);
    rock.rotation.set(i * 0.2, a, 0);
    root.add(rock);

    if (i % 2 === 0) {
      const web = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 4.8), webMat);
      web.position.set(Math.cos(a) * 16.5, 5.4, Math.sin(a) * 16.5);
      web.rotation.y = -a + Math.PI / 2;
      web.rotation.z = 0.15;
      root.add(web);
    }
  }

  // 4 destructible volcanic stalagmite pillars
  const coords: Array<[number, number]> = [
    [-9.5, -6.5],
    [9.5, -6.5],
    [-9.5, 6.5],
    [9.5, 6.5],
  ];
  coords.forEach(([x, z], idx) => {
    const { container, pillar } = createDestructibleColumn(
      idx,
      x,
      z,
      1.15,
      6.8,
      cavernRockMat,
      magmaRockMat,
      7
    );
    root.add(container);
    pillars.push(pillar);
  });

  // 4 warm glowing magma lights around the rim
  const lightCoords: Array<[number, number, number]> = [
    [-13.5, 3.8, -9],
    [13.5, 3.8, -9],
    [-13.5, 3.8, 9],
    [13.5, 3.8, 9],
  ];
  lightCoords.forEach(([x, y, z], i) => {
    const light = new THREE.PointLight(0xff5a1f, 30, 28, 1.35);
    light.position.set(x, y, z);
    root.add(light);
    torchLights.push({ light, baseIntensity: 30, phase: i * 1.4 });
  });

  return {
    root,
    bounds: { minX: -16, maxX: 16, minZ: -16, maxZ: 16, circularRadius: 16.0 },
    pillars,
    torches,
    torchLights,
    lighting: {
      bgColor: 0x1c0b09,
      fogColor: 0x1c0b09,
      fogDensity: 0.016,
      hemiSky: 0xd97a54,
      hemiGround: 0x3d140b,
      hemiIntensity: 1.25,
      ambientColor: 0x4a1d14,
      ambientIntensity: 0.72,
      moonColor: 0xffb380,
      moonIntensity: 2.15,
      moonPos: [10, 24, 14],
      rimColor: 0xff4411,
      rimIntensity: 1.25,
      emberColor: 0xff5a22,
    },
    updateExtra: (_dt, elapsed) => {
      const pulse = 0.85 + Math.sin(elapsed * 2.5) * 0.15;
      lavaMat.color.setRGB(1.0 * pulse, 0.28 * pulse, 0.06 * pulse);
    },
  };
}

/**
 * 2. Iron Golem — Sen's Fortress High Circular Platform
 */
export function buildSenArena(): BuiltArena {
  const root = new THREE.Group();
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const stoneTex = createCanvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#484c54';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#2d3036';
      ctx.lineWidth = 3;
      for (let g = 0; g < s; g += 64) {
        ctx.beginPath();
        ctx.moveTo(g, 0);
        ctx.lineTo(g, s);
        ctx.moveTo(0, g);
        ctx.lineTo(s, g);
        ctx.stroke();
      }
      for (let i = 0; i < 180; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect((i * 79) % s, (i * 113) % s, 14, 14);
      }
    },
    6,
    6
  );

  // High circular stone platform with heavy stone tower skirt below
  const platform = new THREE.Mesh(
    new THREE.CylinderGeometry(15.2, 15.6, 6.0, 40),
    new THREE.MeshStandardMaterial({
      map: stoneTex,
      roughness: 0.88,
      metalness: 0.12,
    })
  );
  platform.position.y = -3.0;
  platform.receiveShadow = true;
  root.add(platform);

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x3b3f47,
    roughness: 0.85,
    metalness: 0.16,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x24272d,
    roughness: 0.5,
    metalness: 0.8,
  });

  // Broken battlements around the high circular edge with open abyss gaps
  const merlons = 20;
  for (let i = 0; i < merlons; i++) {
    if (i % 5 === 2) continue; // Broken gaps overlooking the fortress drop-off
    const a = (i / merlons) * Math.PI * 2;
    const h = i % 2 === 0 ? 1.55 : 0.85;
    const block = new THREE.Mesh(new THREE.BoxGeometry(2.2, h, 0.95), trimMat);
    block.position.set(Math.cos(a) * 14.9, h * 0.5, Math.sin(a) * 14.9);
    block.rotation.y = -a + Math.PI / 2;
    block.castShadow = true;
    block.receiveShadow = true;
    root.add(block);
  }

  // Towering distant fortress keep & giant iron chains beyond the north edge
  const distantTower = new THREE.Mesh(
    new THREE.BoxGeometry(11, 28, 9),
    new THREE.MeshStandardMaterial({ color: 0x262a33, roughness: 0.92 })
  );
  distantTower.position.set(0, 7, -27);
  root.add(distantTower);

  for (const side of [-1, 1]) {
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 22, 6), ironMat);
    chain.position.set(side * 6.5, 9, -20);
    chain.rotation.z = side * 0.22;
    chain.rotation.x = 0.25;
    root.add(chain);
  }

  // 4 iron braziers around the fortress platform
  const bAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  bAngles.forEach((a, i) => {
    const bx = Math.cos(a) * 13.8;
    const bz = Math.sin(a) * 13.8;
    const { group, torch } = createBrazier(bx, 0, bz, 1.0);
    root.add(group);
    torches.push(torch);

    const l = new THREE.PointLight(0xff8e3c, 22, 24, 1.4);
    l.position.set(bx, 2.8, bz);
    root.add(l);
    torchLights.push({ light: l, baseIntensity: 22, phase: i * 1.5 });
  });

  return {
    root,
    bounds: { minX: -14.5, maxX: 14.5, minZ: -14.5, maxZ: 14.5, circularRadius: 14.5 },
    pillars: [],
    torches,
    torchLights,
    lighting: {
      bgColor: 0x16191f,
      fogColor: 0x16191f,
      fogDensity: 0.013,
      hemiSky: 0xb0bdd0,
      hemiGround: 0x2b2d33,
      hemiIntensity: 1.35,
      ambientColor: 0x424854,
      ambientIntensity: 0.75,
      moonColor: 0xe3ebf7,
      moonIntensity: 2.35,
      moonPos: [12, 26, 15],
      rimColor: 0x9fb8d4,
      rimIntensity: 0.85,
      emberColor: 0xd0dce8,
    },
  };
}

/**
 * 3. Ornstein & Smough — Grand Golden Cathedral of Anor Londo
 */
export function buildAnorLondoArena(): BuiltArena {
  const root = new THREE.Group();
  const pillars: ArenaPillar[] = [];
  const torches: ArenaTorchVisual[] = [];
  const torchLights: ArenaTorchLight[] = [];

  const marbleTex = createCanvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#c8b490';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#b49e78';
      ctx.fillRect(0, 0, s / 2, s / 2);
      ctx.fillRect(s / 2, s / 2, s / 2, s / 2);
      ctx.strokeStyle = '#8f7752';
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 0, s, s);
      ctx.beginPath();
      ctx.moveTo(s / 2, 0);
      ctx.lineTo(s / 2, s);
      ctx.moveTo(0, s / 2);
      ctx.lineTo(s, s / 2);
      ctx.stroke();
    },
    7,
    8
  );

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(32, 39),
    new THREE.MeshStandardMaterial({
      map: marbleTex,
      roughness: 0.42,
      metalness: 0.14,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Royal crimson carpet runner down the cathedral nave
  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 36),
    new THREE.MeshStandardMaterial({
      color: 0x7a161c,
      roughness: 0.85,
      metalness: 0.05,
    })
  );
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.y = 0.02;
  carpet.receiveShadow = true;
  root.add(carpet);

  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: 0xcfa558,
    roughness: 0.35,
    metalness: 0.55,
  });
  const marbleWallMat = new THREE.MeshStandardMaterial({
    color: 0x9c8768,
    roughness: 0.65,
    metalness: 0.1,
  });
  const marbleColMat = new THREE.MeshStandardMaterial({
    color: 0xd6c3a1,
    roughness: 0.48,
    metalness: 0.12,
  });
  const sunlitWindowMat = new THREE.MeshBasicMaterial({
    color: 0xffe4a1,
    transparent: true,
    opacity: 0.82,
  });

  // Soaring cathedral side walls with sunlit golden arched windows
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 16, 39), marbleWallMat);
    wall.position.set(side * 15.6, 8, 0);
    wall.receiveShadow = true;
    root.add(wall);

    for (const wz of [-11, -3.5, 4, 11.5]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 8.5), sunlitWindowMat);
      win.position.set(side * 14.85, 8.2, wz);
      win.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
      root.add(win);
    }
  }

  // North & South grand cathedral walls + elevated royal altar
  const northWall = new THREE.Mesh(new THREE.BoxGeometry(32, 16, 1.5), marbleWallMat);
  northWall.position.set(0, 8, -19.2);
  root.add(northWall);

  const northAltar = new THREE.Mesh(new THREE.BoxGeometry(14, 2.2, 3.2), goldTrimMat);
  northAltar.position.set(0, 1.1, -17.4);
  root.add(northAltar);

  const southWall = new THREE.Mesh(new THREE.BoxGeometry(32, 16, 1.5), marbleWallMat);
  southWall.position.set(0, 8, 19.2);
  root.add(southWall);

  // 6 iconic thick ornate marble columns (classic tactical cover for Ornstein & Smough!)
  const colCoords: Array<[number, number]> = [
    [-7.2, -8],
    [7.2, -8],
    [-7.2, 0],
    [7.2, 0],
    [-7.2, 8],
    [7.2, 8],
  ];
  colCoords.forEach(([x, z], idx) => {
    const { container, pillar } = createDestructibleColumn(
      idx,
      x,
      z,
      1.25,
      11.5,
      marbleColMat,
      goldTrimMat,
      12
    );
    root.add(container);
    pillars.push(pillar);
  });

  // 4 warm golden cathedral sunlight pools
  const lightCoords: Array<[number, number, number]> = [
    [-12, 6.5, -8],
    [12, 6.5, -8],
    [-12, 6.5, 8],
    [12, 6.5, 8],
  ];
  lightCoords.forEach(([x, y, z], i) => {
    const l = new THREE.PointLight(0xffd480, 32, 30, 1.3);
    l.position.set(x, y, z);
    root.add(l);
    torchLights.push({ light: l, baseIntensity: 32, phase: i * 1.3 });
  });

  return {
    root,
    bounds: { minX: -14.5, maxX: 14.5, minZ: -18.0, maxZ: 18.0 },
    pillars,
    torches,
    torchLights,
    lighting: {
      bgColor: 0x241a13,
      fogColor: 0x241a13,
      fogDensity: 0.012,
      hemiSky: 0xffe4aa,
      hemiGround: 0x423123,
      hemiIntensity: 1.45,
      ambientColor: 0x5c4630,
      ambientIntensity: 0.8,
      moonColor: 0xffe9ba,
      moonIntensity: 2.6,
      moonPos: [14, 24, 14],
      rimColor: 0xffb84d,
      rimIntensity: 1.15,
      emberColor: 0xffe08a,
    },
  };
}

/**
 * 4. Crossbreed Priscilla — Painted World of Ariamis Snowy Plaza
 */
export function buildPaintedWorldArena(): BuiltArena {
  const root = new THREE.Group();

  const snowTex = createCanvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#dce8f2';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 220; i++) {
        const x = (i * 89) % s;
        const y = (i * 137) % s;
        ctx.fillStyle = i % 3 === 0 ? '#eef6fc' : '#bfd0df';
        ctx.fillRect(x, y, 18, 14);
      }
      ctx.strokeStyle = 'rgba(120, 142, 165, 0.25)';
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
    new THREE.CircleGeometry(17.5, 48),
    new THREE.MeshStandardMaterial({
      map: snowTex,
      roughness: 0.85,
      metalness: 0.05,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  const icyStoneMat = new THREE.MeshStandardMaterial({
    color: 0x5e6d7d,
    roughness: 0.85,
    metalness: 0.08,
  });
  const snowCapMat = new THREE.MeshStandardMaterial({
    color: 0xe6f2fa,
    roughness: 0.9,
    metalness: 0.02,
  });

  // Circular ruined snow-capped parapet wall around the tower plaza
  const wallSegs = 22;
  for (let i = 0; i < wallSegs; i++) {
    if (i === 5 || i === 6) continue; // Open north vista archway
    const a = (i / wallSegs) * Math.PI * 2;
    const h = i % 3 === 0 ? 3.2 : 1.9;
    const seg = new THREE.Mesh(new THREE.BoxGeometry(3.4, h, 1.1), icyStoneMat);
    seg.position.set(Math.cos(a) * 16.4, h * 0.5, Math.sin(a) * 16.4);
    seg.rotation.y = -a + Math.PI / 2;
    seg.castShadow = true;
    seg.receiveShadow = true;
    root.add(seg);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.35, 1.2), snowCapMat);
    cap.position.set(Math.cos(a) * 16.4, h + 0.15, Math.sin(a) * 16.4);
    cap.rotation.y = -a + Math.PI / 2;
    root.add(cap);
  }

  // Tall gothic stone archway on the north side overlooking the snowy abyss
  for (const side of [-1, 1]) {
    const archCol = new THREE.Mesh(new THREE.BoxGeometry(1.8, 10.5, 1.8), icyStoneMat);
    archCol.position.set(side * 4.5, 5.25, -16.4);
    archCol.castShadow = true;
    root.add(archCol);
  }
  const archTop = new THREE.Mesh(new THREE.BoxGeometry(11.4, 1.8, 2.0), icyStoneMat);
  archTop.position.set(0, 10.8, -16.4);
  root.add(archTop);

  return {
    root,
    bounds: { minX: -15.5, maxX: 15.5, minZ: -15.5, maxZ: 15.5, circularRadius: 15.5 },
    pillars: [],
    torches: [],
    torchLights: [],
    lighting: {
      bgColor: 0x19212a,
      fogColor: 0x19212a,
      fogDensity: 0.018,
      hemiSky: 0xd4ebfa,
      hemiGround: 0x354352,
      hemiIntensity: 1.45,
      ambientColor: 0x4c5f73,
      ambientIntensity: 0.8,
      moonColor: 0xf0f8ff,
      moonIntensity: 2.45,
      moonPos: [10, 26, 14],
      rimColor: 0x9cd6ff,
      rimIntensity: 0.9,
      emberColor: 0xeef8ff,
      emberFalling: true,
    },
  };
}
