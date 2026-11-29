import * as THREE from 'three';
import { ArenaPillar, ArenaTheme } from './types';

interface TorchVisual {
  outerFlame: THREE.Mesh;
  innerFlame: THREE.Mesh;
  phase: number;
  baseScaleY: number;
}

interface TorchLightEntry {
  light: THREE.PointLight;
  baseIntensity: number;
  phase: number;
}

interface BurstParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  gravity: number;
}

/**
 * Undead Asylum boss hall: stone floor, gothic perimeter walls with arches,
 * north high balcony, south fog gate, 6 destructible pillars, 8 wall torches,
 * ambient drifting embers, and a pooled particle burst system.
 */
export class AsylumArena {
  readonly bounds = { minX: -14.5, maxX: 14.5, minZ: -17.5, maxZ: 17.5 };
  pillars: ArenaPillar[] = [];

  private readonly scene: THREE.Scene;
  private hemiLight!: THREE.HemisphereLight;
  private moonLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private readonly torches: TorchVisual[] = [];
  private readonly torchLights: TorchLightEntry[] = [];
  private readonly fogLayers: Array<{
    mesh: THREE.Mesh;
    texture: THREE.CanvasTexture;
    speedX: number;
    speedY: number;
    baseOpacity: number;
    phase: number;
  }> = [];

  // Ambient floating ash / embers
  private readonly emberCount = 180;
  private readonly emberPositions: Float32Array;
  private readonly emberSpeeds: Float32Array;
  private readonly emberPhases: Float32Array;
  private readonly emberGeometry: THREE.BufferGeometry;

  // Pooled burst particles
  private readonly poolSize = 320;
  private readonly burstPool: BurstParticle[] = [];
  private readonly burstMesh: THREE.InstancedMesh;
  private readonly dummyObj = new THREE.Object3D();
  private readonly tempColor = new THREE.Color();
  private poolCursor = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Moody dark gothic fog and backdrop
    const bgColor = new THREE.Color(0x111017);
    this.scene.background = bgColor;
    this.scene.fog = new THREE.FogExp2(0x111017, 0.017);

    // Textures & shared materials
    const floorTex = this.createFloorTexture();
    floorTex.repeat.set(6, 7);
    const wallTex = this.createWallTexture();
    wallTex.repeat.set(4, 2);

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

    const trimStoneMat = new THREE.MeshStandardMaterial({
      color: 0x3b3840,
      roughness: 0.85,
      metalness: 0.1,
    });

    const darkIronMat = new THREE.MeshStandardMaterial({
      color: 0x201e24,
      roughness: 0.55,
      metalness: 0.72,
    });

    this.setupLighting();
    this.buildFloor(floorMat);
    this.buildWallsAndBalcony(wallMat, trimStoneMat);
    this.buildFogGate(trimStoneMat);
    this.buildPillars(wallMat, trimStoneMat);
    this.buildTorches(darkIronMat);

    // Ambient ash/ember points
    this.emberPositions = new Float32Array(this.emberCount * 3);
    this.emberSpeeds = new Float32Array(this.emberCount);
    this.emberPhases = new Float32Array(this.emberCount);
    this.emberGeometry = new THREE.BufferGeometry();
    this.buildAmbientEmbers();

    // Pooled burst system
    const burstGeo = new THREE.OctahedronGeometry(0.11, 0);
    const burstMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.burstMesh = new THREE.InstancedMesh(burstGeo, burstMat, this.poolSize);
    this.burstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.burstMesh.frustumCulled = false;

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    const defaultCol = new THREE.Color(0xffffff);
    for (let i = 0; i < this.poolSize; i++) {
      this.burstPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        baseScale: 1,
        gravity: 12,
      });
      this.burstMesh.setMatrixAt(i, zeroMatrix);
      this.burstMesh.setColorAt(i, defaultCol);
    }
    this.burstMesh.instanceMatrix.needsUpdate = true;
    if (this.burstMesh.instanceColor) {
      this.burstMesh.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.burstMesh);
  }

  private setupLighting(): void {
    // Cool ambient / hemisphere fill so silhouettes & armor details stay readable
    this.hemiLight = new THREE.HemisphereLight(0x7c93bd, 0x2c242b, 1.25);
    this.scene.add(this.hemiLight);

    const ambient = new THREE.AmbientLight(0x3a3d52, 0.72);
    this.scene.add(ambient);

    // Directional moonlight from front-right casting crisp shadows across the arena
    this.moonLight = new THREE.DirectionalLight(0xc8daf7, 2.1);
    this.moonLight.position.set(12, 24, 15);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(2048, 2048);
    this.moonLight.shadow.camera.left = -21;
    this.moonLight.shadow.camera.right = 21;
    this.moonLight.shadow.camera.top = 24;
    this.moonLight.shadow.camera.bottom = -24;
    this.moonLight.shadow.camera.near = 2;
    this.moonLight.shadow.camera.far = 68;
    this.moonLight.shadow.bias = -0.0005;
    this.moonLight.shadow.normalBias = 0.025;
    this.scene.add(this.moonLight);

    // Subtle warm back-rim light to separate boss & knight silhouettes from the dark walls
    this.rimLight = new THREE.DirectionalLight(0xffa45b, 0.75);
    this.rimLight.position.set(-10, 12, -18);
    this.scene.add(this.rimLight);

    // 4 warm point lights placed between pairs of wall torches (8 torches total)
    const torchLightPositions: Array<[number, number, number]> = [
      [-13.2, 4.3, -8],
      [13.2, 4.3, -8],
      [-13.2, 4.3, 8],
      [13.2, 4.3, 8],
    ];

    for (let i = 0; i < torchLightPositions.length; i++) {
      const [x, y, z] = torchLightPositions[i];
      const light = new THREE.PointLight(0xff8433, 28, 28, 1.35);
      light.position.set(x, y, z);
      this.scene.add(light);
      this.torchLights.push({
        light,
        baseIntensity: 28,
        phase: i * 1.7 + 0.4,
      });
    }

    // Cool accent light from the north high balcony
    const balconyLight = new THREE.PointLight(0x88a9e0, 14, 26, 1.4);
    balconyLight.position.set(0, 9.2, -16.2);
    this.scene.add(balconyLight);

    // Eerie glow from the south fog gate
    const fogLight = new THREE.PointLight(0xb8cde3, 12, 18, 1.4);
    fogLight.position.set(0, 3.2, 16.8);
    this.scene.add(fogLight);
  }

  public setTheme(theme: ArenaTheme): void {
    if (theme === 'rampart') {
      // Undead Burg fiery dusk rampart
      this.scene.background = new THREE.Color(0x1a1110);
      this.scene.fog = new THREE.FogExp2(0x1a1110, 0.016);
      this.hemiLight.color.setHex(0xc48b6e);
      this.hemiLight.groundColor.setHex(0x2a1c19);
      this.moonLight.color.setHex(0xffcca3);
      this.moonLight.intensity = 2.25;
      this.rimLight.color.setHex(0xff6b2b);
      this.rimLight.intensity = 1.05;
    } else if (theme === 'rooftop') {
      // Undead Parish stormy twilight belltower
      this.scene.background = new THREE.Color(0x101320);
      this.scene.fog = new THREE.FogExp2(0x101320, 0.015);
      this.hemiLight.color.setHex(0x889ed1);
      this.hemiLight.groundColor.setHex(0x1e202b);
      this.moonLight.color.setHex(0xd4e2ff);
      this.moonLight.intensity = 2.2;
      this.rimLight.color.setHex(0xff8c3a);
      this.rimLight.intensity = 0.85;
    } else if (theme === 'darkroot') {
      // Darkroot Garden silvery moonlit forest mist
      this.scene.background = new THREE.Color(0x0b1417);
      this.scene.fog = new THREE.FogExp2(0x0b1417, 0.018);
      this.hemiLight.color.setHex(0x8bc2cc);
      this.hemiLight.groundColor.setHex(0x142420);
      this.moonLight.color.setHex(0xc9f0ff);
      this.moonLight.intensity = 2.35;
      this.rimLight.color.setHex(0x6bd4ff);
      this.rimLight.intensity = 0.95;
    } else if (theme === 'chaos') {
      // Quelaag's Domain volcanic red-orange cavern
      this.scene.background = new THREE.Color(0x1b0b09);
      this.scene.fog = new THREE.FogExp2(0x1b0b09, 0.017);
      this.hemiLight.color.setHex(0xd47652);
      this.hemiLight.groundColor.setHex(0x3a120a);
      this.moonLight.color.setHex(0xffb07c);
      this.moonLight.intensity = 2.15;
      this.rimLight.color.setHex(0xff4411);
      this.rimLight.intensity = 1.25;
    } else if (theme === 'sen') {
      // Sen's Fortress overcast iron & weathered stone
      this.scene.background = new THREE.Color(0x15171a);
      this.scene.fog = new THREE.FogExp2(0x15171a, 0.015);
      this.hemiLight.color.setHex(0xa8b4c4);
      this.hemiLight.groundColor.setHex(0x28292e);
      this.moonLight.color.setHex(0xdfe6f0);
      this.moonLight.intensity = 2.3;
      this.rimLight.color.setHex(0x9fb8d4);
      this.rimLight.intensity = 0.85;
    } else if (theme === 'anor_londo') {
      // Anor Londo radiant golden sunset cathedral
      this.scene.background = new THREE.Color(0x1f1712);
      this.scene.fog = new THREE.FogExp2(0x1f1712, 0.013);
      this.hemiLight.color.setHex(0xffdf9e);
      this.hemiLight.groundColor.setHex(0x3b2c20);
      this.moonLight.color.setHex(0xffe7b3);
      this.moonLight.intensity = 2.55;
      this.rimLight.color.setHex(0xffb84d);
      this.rimLight.intensity = 1.15;
    } else if (theme === 'painted_world') {
      // Painted World of Ariamis pale snowy blizzard
      this.scene.background = new THREE.Color(0x171d24);
      this.scene.fog = new THREE.FogExp2(0x171d24, 0.02);
      this.hemiLight.color.setHex(0xcce4f5);
      this.hemiLight.groundColor.setHex(0x2b3642);
      this.moonLight.color.setHex(0xebf6ff);
      this.moonLight.intensity = 2.45;
      this.rimLight.color.setHex(0x9cd6ff);
      this.rimLight.intensity = 0.9;
    } else if (theme === 'tomb') {
      // Tomb of the Giants eerie necrotic teal-black crypt
      this.scene.background = new THREE.Color(0x090d0c);
      this.scene.fog = new THREE.FogExp2(0x090d0c, 0.022);
      this.hemiLight.color.setHex(0x6e9c8c);
      this.hemiLight.groundColor.setHex(0x131c18);
      this.moonLight.color.setHex(0x9ed4be);
      this.moonLight.intensity = 1.95;
      this.rimLight.color.setHex(0x4dffaa);
      this.rimLight.intensity = 0.85;
    } else if (theme === 'abyss') {
      // The Abyss pitch-black void with ghostly spectral rim
      this.scene.background = new THREE.Color(0x030306);
      this.scene.fog = new THREE.FogExp2(0x030306, 0.026);
      this.hemiLight.color.setHex(0x526e8a);
      this.hemiLight.groundColor.setHex(0x090814);
      this.moonLight.color.setHex(0xa8c8ff);
      this.moonLight.intensity = 1.9;
      this.rimLight.color.setHex(0xb45eff);
      this.rimLight.intensity = 1.1;
    } else if (theme === 'kiln') {
      // Kiln of the First Flame ashy gold & blazing cinder
      this.scene.background = new THREE.Color(0x1c1410);
      this.scene.fog = new THREE.FogExp2(0x1c1410, 0.015);
      this.hemiLight.color.setHex(0xe8c499);
      this.hemiLight.groundColor.setHex(0x362218);
      this.moonLight.color.setHex(0xffd8a8);
      this.moonLight.intensity = 2.45;
      this.rimLight.color.setHex(0xff6a1a);
      this.rimLight.intensity = 1.3;
    } else if (theme === 'oolacile') {
      // Oolacile Colosseum dark twilight violet & Abyss mist
      this.scene.background = new THREE.Color(0x110e1c);
      this.scene.fog = new THREE.FogExp2(0x110e1c, 0.016);
      this.hemiLight.color.setHex(0x9a8fd4);
      this.hemiLight.groundColor.setHex(0x211930);
      this.moonLight.color.setHex(0xd4ccff);
      this.moonLight.intensity = 2.3;
      this.rimLight.color.setHex(0x8844ff);
      this.rimLight.intensity = 1.15;
    } else {
      // Undead Asylum default
      this.scene.background = new THREE.Color(0x111017);
      this.scene.fog = new THREE.FogExp2(0x111017, 0.017);
      this.hemiLight.color.setHex(0x7c93bd);
      this.hemiLight.groundColor.setHex(0x2c242b);
      this.moonLight.color.setHex(0xc8daf7);
      this.moonLight.intensity = 2.1;
      this.rimLight.color.setHex(0xffa45b);
      this.rimLight.intensity = 0.75;
    }
  }

  private buildFloor(floorMat: THREE.MeshStandardMaterial): void {
    const floorGeo = new THREE.PlaneGeometry(32, 38);
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  private buildWallsAndBalcony(
    wallMat: THREE.MeshStandardMaterial,
    trimMat: THREE.MeshStandardMaterial
  ): void {
    const wallGroup = new THREE.Group();
    const wallHeight = 14;

    // East & West perimeter walls
    const sideWallGeo = new THREE.BoxGeometry(1.2, wallHeight, 39.2);
    const westWall = new THREE.Mesh(sideWallGeo, wallMat);
    westWall.position.set(-16.1, wallHeight / 2, 0);
    westWall.receiveShadow = true;
    wallGroup.add(westWall);

    const eastWall = new THREE.Mesh(sideWallGeo, wallMat);
    eastWall.position.set(16.1, wallHeight / 2, 0);
    eastWall.receiveShadow = true;
    wallGroup.add(eastWall);

    // North & South perimeter walls
    const endWallGeo = new THREE.BoxGeometry(33.4, wallHeight, 1.2);
    const northWall = new THREE.Mesh(endWallGeo, wallMat);
    northWall.position.set(0, wallHeight / 2, -19.1);
    northWall.receiveShadow = true;
    wallGroup.add(northWall);

    const southWall = new THREE.Mesh(endWallGeo, wallMat);
    southWall.position.set(0, wallHeight / 2, 19.1);
    southWall.receiveShadow = true;
    wallGroup.add(southWall);

    // Horizontal stone cornice ledge along all walls
    const sideCorniceGeo = new THREE.BoxGeometry(0.65, 0.55, 38.4);
    for (const side of [-1, 1]) {
      const cornice = new THREE.Mesh(sideCorniceGeo, trimMat);
      cornice.position.set(side * 15.35, 9.2, 0);
      cornice.castShadow = true;
      cornice.receiveShadow = true;
      wallGroup.add(cornice);
    }

    // Vertical gothic buttresses & arched headers along East and West walls
    const buttressGeo = new THREE.BoxGeometry(1.1, 13.5, 1.3);
    const archHeaderGeo = new THREE.BoxGeometry(0.75, 1.2, 7.6);
    const buttressZs = [-16, -8, 0, 8, 16];

    for (const side of [-1, 1]) {
      for (let i = 0; i < buttressZs.length; i++) {
        const z = buttressZs[i];
        const buttress = new THREE.Mesh(buttressGeo, trimMat);
        buttress.position.set(side * 15.1, 6.75, z);
        buttress.castShadow = true;
        buttress.receiveShadow = true;
        wallGroup.add(buttress);

        // Connect adjacent buttresses with gothic upper arch beams
        if (i < buttressZs.length - 1) {
          const midZ = (z + buttressZs[i + 1]) * 0.5;
          const header = new THREE.Mesh(archHeaderGeo, trimMat);
          header.position.set(side * 15.2, 11.4, midZ);
          wallGroup.add(header);

          // Angled gothic arch ribs
          for (const dir of [-1, 1]) {
            const rib = new THREE.Mesh(
              new THREE.BoxGeometry(0.55, 0.5, 3.6),
              trimMat
            );
            rib.position.set(side * 15.05, 10.2, midZ + dir * 1.9);
            rib.rotation.x = dir * 0.52;
            wallGroup.add(rib);
          }
        }
      }
    }

    // North wall: High Gothic Balcony & Archway
    const balconyFloor = new THREE.Mesh(
      new THREE.BoxGeometry(14.0, 0.7, 3.0),
      trimMat
    );
    balconyFloor.position.set(0, 7.2, -17.3);
    balconyFloor.castShadow = true;
    balconyFloor.receiveShadow = true;
    wallGroup.add(balconyFloor);

    // Balcony stone railing & balusters
    const railTop = new THREE.Mesh(
      new THREE.BoxGeometry(14.0, 0.28, 0.36),
      trimMat
    );
    railTop.position.set(0, 8.45, -15.95);
    wallGroup.add(railTop);

    const balusterGeo = new THREE.BoxGeometry(0.24, 0.95, 0.24);
    for (let bx = -6.2; bx <= 6.21; bx += 1.24) {
      const baluster = new THREE.Mesh(balusterGeo, trimMat);
      baluster.position.set(bx, 7.9, -15.95);
      wallGroup.add(baluster);
    }

    // Flanking tall gothic piers + arch over the balcony
    const pierGeo = new THREE.BoxGeometry(1.5, 13.8, 2.2);
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(pierGeo, trimMat);
      pier.position.set(side * 7.2, 6.9, -17.7);
      pier.castShadow = true;
      pier.receiveShadow = true;
      wallGroup.add(pier);
    }

    // Dark recessed gothic alcove behind the balcony
    const alcoveMat = new THREE.MeshBasicMaterial({ color: 0x05060a });
    const alcove = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 5.2), alcoveMat);
    alcove.position.set(0, 10.3, -18.42);
    wallGroup.add(alcove);

    // Pointed arch crown over north balcony
    for (const side of [-1, 1]) {
      const archLeg = new THREE.Mesh(
        new THREE.BoxGeometry(5.6, 0.9, 1.4),
        trimMat
      );
      archLeg.position.set(side * 2.2, 12.6, -17.8);
      archLeg.rotation.z = -side * 0.42;
      wallGroup.add(archLeg);
    }

    // North wall flanking buttresses
    for (const bx of [-12.5, 12.5]) {
      const nButtress = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 13.5, 1.3),
        trimMat
      );
      nButtress.position.set(bx, 6.75, -18.1);
      nButtress.castShadow = true;
      nButtress.receiveShadow = true;
      wallGroup.add(nButtress);
    }

    this.scene.add(wallGroup);
  }

  private buildFogGate(trimMat: THREE.MeshStandardMaterial): void {
    const gateGroup = new THREE.Group();

    // Stone archway framing the fog gate at z = 18.0
    const pillarGeo = new THREE.BoxGeometry(1.3, 7.6, 1.6);
    for (const side of [-1, 1]) {
      const jamb = new THREE.Mesh(pillarGeo, trimMat);
      jamb.position.set(side * 3.1, 3.8, 18.2);
      jamb.castShadow = true;
      jamb.receiveShadow = true;
      gateGroup.add(jamb);
    }

    const lintel = new THREE.Mesh(
      new THREE.BoxGeometry(7.8, 1.2, 1.8),
      trimMat
    );
    lintel.position.set(0, 7.8, 18.2);
    gateGroup.add(lintel);

    for (const side of [-1, 1]) {
      const archSlope = new THREE.Mesh(
        new THREE.BoxGeometry(4.1, 0.85, 1.6),
        trimMat
      );
      archSlope.position.set(side * 1.65, 8.95, 18.2);
      archSlope.rotation.z = -side * 0.36;
      gateGroup.add(archSlope);
    }

    // Eerie swirling translucent fog planes at z = 18.0
    const fogGeo = new THREE.PlaneGeometry(5.4, 7.2);
    const layerConfigs = [
      { z: 18.02, speedX: 0.055, speedY: 0.08, opacity: 0.44, tint: 0xd8e2ee, phase: 0 },
      { z: 17.94, speedX: -0.042, speedY: 0.11, opacity: 0.32, tint: 0x9eb4cc, phase: 2.1 },
    ];

    for (const cfg of layerConfigs) {
      const tex = this.createFogGateTexture();
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;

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

      this.fogLayers.push({
        mesh,
        texture: tex,
        speedX: cfg.speedX,
        speedY: cfg.speedY,
        baseOpacity: cfg.opacity,
        phase: cfg.phase,
      });
    }

    this.scene.add(gateGroup);
  }

  private buildPillars(
    wallMat: THREE.MeshStandardMaterial,
    trimMat: THREE.MeshStandardMaterial
  ): void {
    const coords: Array<[number, number, number]> = [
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

    for (let i = 0; i < coords.length; i++) {
      const [x, y, z] = coords[i];
      const pos = new THREE.Vector3(x, y, z);

      // Intact column group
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

      this.scene.add(intactGroup);

      // Shattered rubble base group (initially hidden)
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

      this.scene.add(rubbleGroup);

      this.pillars.push({
        id: i,
        position: pos,
        radius: 1.1,
        intact: true,
        mesh: intactGroup,
        rubbleMesh: rubbleGroup,
      });
    }
  }

  private buildTorches(ironMat: THREE.MeshStandardMaterial): void {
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
        const group = new THREE.Group();
        group.position.set(side * 15.25, 3.6, z);

        const bracket = new THREE.Mesh(bracketGeo, ironMat);
        bracket.position.set(side * 0.12, 0, 0);
        group.add(bracket);

        const stem = new THREE.Mesh(stemGeo, ironMat);
        stem.position.set(-side * 0.18, 0.22, 0);
        stem.rotation.z = side * 0.32;
        group.add(stem);

        const cup = new THREE.Mesh(cupGeo, ironMat);
        cup.position.set(-side * 0.32, 0.58, 0);
        group.add(cup);

        const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);
        outerFlame.position.set(-side * 0.32, 0.92, 0);
        group.add(outerFlame);

        const innerFlame = new THREE.Mesh(innerFlameGeo, innerFlameMat);
        innerFlame.position.set(-side * 0.32, 0.84, 0);
        group.add(innerFlame);

        this.scene.add(group);
        this.torches.push({
          outerFlame,
          innerFlame,
          phase: idx * 1.37,
          baseScaleY: 1,
        });
        idx++;
      }
    }
  }

  private buildAmbientEmbers(): void {
    const colors = new Float32Array(this.emberCount * 3);
    const colA = new THREE.Color(0x9a8f88);
    const colB = new THREE.Color(0xff8438);
    const mixed = new THREE.Color();

    for (let i = 0; i < this.emberCount; i++) {
      const i3 = i * 3;
      this.emberPositions[i3] = (Math.random() * 2 - 1) * 14.5;
      this.emberPositions[i3 + 1] = 0.2 + Math.random() * 11.0;
      this.emberPositions[i3 + 2] = (Math.random() * 2 - 1) * 17.5;

      this.emberSpeeds[i] = 0.25 + Math.random() * 0.55;
      this.emberPhases[i] = Math.random() * Math.PI * 2;

      const isEmber = Math.random() < 0.35;
      mixed.copy(isEmber ? colB : colA);
      colors[i3] = mixed.r;
      colors[i3 + 1] = mixed.g;
      colors[i3 + 2] = mixed.b;
    }

    this.emberGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.emberPositions, 3)
    );
    this.emberGeometry.setAttribute(
      'color',
      new THREE.BufferAttribute(colors, 3)
    );

    const emberMat = new THREE.PointsMaterial({
      size: 0.095,
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(this.emberGeometry, emberMat);
    points.frustumCulled = false;
    this.scene.add(points);
  }

  /**
   * Spawns a burst of pooled particles (sparks, embers, Estus gold, or stone debris).
   */
  spawnBurst(
    position: THREE.Vector3,
    color: number,
    count = 20,
    speed = 6
  ): void {
    const baseColor = new THREE.Color(color);
    let colorUpdated = false;

    for (let i = 0; i < count; i++) {
      const slot = this.findFreePoolSlot();
      const p = this.burstPool[slot];

      p.active = true;
      p.pos.set(
        position.x + (Math.random() - 0.5) * 0.35,
        position.y + (Math.random() - 0.5) * 0.35,
        position.z + (Math.random() - 0.5) * 0.35
      );

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.65;
      const spd = speed * (0.45 + Math.random() * 0.75);

      p.vel.set(
        Math.cos(theta) * Math.sin(phi) * spd,
        (Math.cos(phi) * 0.75 + 0.35) * spd,
        Math.sin(theta) * Math.sin(phi) * spd
      );

      p.rot.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );

      p.maxLife = 0.38 + Math.random() * 0.45;
      p.life = p.maxLife;
      p.baseScale = 0.55 + Math.random() * 0.95;
      p.gravity = 11 + Math.random() * 5;

      const shade = 0.8 + Math.random() * 0.4;
      this.tempColor.copy(baseColor).multiplyScalar(shade);
      this.burstMesh.setColorAt(slot, this.tempColor);
      colorUpdated = true;
    }

    if (colorUpdated && this.burstMesh.instanceColor) {
      this.burstMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Animates torch flames, point light flicker, fog gate shimmer, floating embers,
   * and pooled particle bursts.
   */
  update(dt: number, elapsed: number): void {
    const safeDt = Math.min(dt, 0.1);

    // Torch flame animation
    for (let i = 0; i < this.torches.length; i++) {
      const t = this.torches[i];
      const wobble =
        Math.sin(elapsed * 11.5 + t.phase) * 0.14 +
        Math.sin(elapsed * 23.0 + t.phase * 1.7) * 0.08;
      const scaleY = t.baseScaleY + wobble;
      const scaleXZ = 1.0 - wobble * 0.35;

      t.outerFlame.scale.set(scaleXZ, Math.max(0.65, scaleY), scaleXZ);
      t.outerFlame.rotation.z = Math.sin(elapsed * 8.2 + t.phase) * 0.12;
      t.innerFlame.scale.set(scaleXZ, Math.max(0.65, scaleY * 1.05), scaleXZ);
    }

    // Torch point light flicker
    for (let i = 0; i < this.torchLights.length; i++) {
      const tl = this.torchLights[i];
      const flicker =
        Math.sin(elapsed * 9.3 + tl.phase) * 0.55 +
        Math.sin(elapsed * 19.7 + tl.phase * 2.1) * 0.3;
      tl.light.intensity = tl.baseIntensity + flicker;
    }

    // Fog gate shimmer
    for (let i = 0; i < this.fogLayers.length; i++) {
      const fl = this.fogLayers[i];
      fl.texture.offset.x = (elapsed * fl.speedX) % 1;
      fl.texture.offset.y = (elapsed * fl.speedY) % 1;
      const mat = fl.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity =
        fl.baseOpacity + Math.sin(elapsed * 1.4 + fl.phase) * 0.06;
    }

    // Floating ambient embers/ash
    for (let i = 0; i < this.emberCount; i++) {
      const i3 = i * 3;
      const phase = this.emberPhases[i];
      this.emberPositions[i3 + 1] += this.emberSpeeds[i] * safeDt;
      this.emberPositions[i3] += Math.sin(elapsed * 0.9 + phase) * 0.18 * safeDt;
      this.emberPositions[i3 + 2] +=
        Math.cos(elapsed * 0.75 + phase) * 0.18 * safeDt;

      if (this.emberPositions[i3 + 1] > 11.4) {
        this.emberPositions[i3 + 1] = 0.15;
        this.emberPositions[i3] = (Math.random() * 2 - 1) * 14.5;
        this.emberPositions[i3 + 2] = (Math.random() * 2 - 1) * 17.5;
      }
    }
    const posAttr = this.emberGeometry.getAttribute(
      'position'
    ) as THREE.BufferAttribute;
    posAttr.needsUpdate = true;

    // Update pooled burst particles
    let matrixDirty = false;
    for (let i = 0; i < this.poolSize; i++) {
      const p = this.burstPool[i];
      if (!p.active) continue;

      matrixDirty = true;
      p.life -= safeDt;
      if (p.life <= 0) {
        p.active = false;
        this.dummyObj.scale.set(0, 0, 0);
        this.dummyObj.updateMatrix();
        this.burstMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }

      p.vel.y -= p.gravity * safeDt;
      p.pos.addScaledVector(p.vel, safeDt);

      // Gentle bounce off stone floor
      if (p.pos.y < 0.05) {
        p.pos.y = 0.05;
        p.vel.y = Math.abs(p.vel.y) * 0.35;
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
      }

      p.rot.x += p.rotVel.x * safeDt;
      p.rot.y += p.rotVel.y * safeDt;
      p.rot.z += p.rotVel.z * safeDt;

      const t = p.life / p.maxLife;
      const s = p.baseScale * t;

      this.dummyObj.position.copy(p.pos);
      this.dummyObj.rotation.copy(p.rot);
      this.dummyObj.scale.set(s, s, s);
      this.dummyObj.updateMatrix();
      this.burstMesh.setMatrixAt(i, this.dummyObj.matrix);
    }

    if (matrixDirty) {
      this.burstMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Shatters a pillar by id, switching its intact mesh to rubble and spawning debris.
   */
  breakPillar(pillarId: number): void {
    const pillar = this.pillars.find((p) => p.id === pillarId);
    if (!pillar || !pillar.intact) return;

    pillar.intact = false;
    pillar.mesh.visible = false;
    pillar.rubbleMesh.visible = true;

    const lowerBurst = pillar.position.clone().setY(1.2);
    const midBurst = pillar.position.clone().setY(3.4);
    this.spawnBurst(lowerBurst, 0x706b63, 28, 7.5);
    this.spawnBurst(midBurst, 0x4d4944, 22, 8.5);
  }

  /**
   * Clamps a circular actor inside arena bounds and resolves collisions against intact pillars.
   */
  resolveCircleCollision(pos: THREE.Vector3, radius: number): void {
    pos.x = Math.max(
      this.bounds.minX + radius,
      Math.min(this.bounds.maxX - radius, pos.x)
    );
    pos.z = Math.max(
      this.bounds.minZ + radius,
      Math.min(this.bounds.maxZ - radius, pos.z)
    );

    for (let i = 0; i < this.pillars.length; i++) {
      const pillar = this.pillars[i];
      if (!pillar.intact) continue;

      const dx = pos.x - pillar.position.x;
      const dz = pos.z - pillar.position.z;
      const minDist = pillar.radius + radius;
      const distSq = dx * dx + dz * dz;

      if (distSq < minDist * minDist) {
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) / dist;
          pos.x += dx * push;
          pos.z += dz * push;
        } else {
          pos.x += minDist;
        }
      }
    }

    pos.x = Math.max(
      this.bounds.minX + radius,
      Math.min(this.bounds.maxX - radius, pos.x)
    );
    pos.z = Math.max(
      this.bounds.minZ + radius,
      Math.min(this.bounds.maxZ - radius, pos.z)
    );
  }

  /**
   * Restores all destructible pillars to intact state.
   */
  reset(): void {
    for (let i = 0; i < this.pillars.length; i++) {
      const p = this.pillars[i];
      p.intact = true;
      p.mesh.visible = true;
      p.rubbleMesh.visible = false;
    }
  }

  private findFreePoolSlot(): number {
    for (let i = 0; i < this.poolSize; i++) {
      const idx = (this.poolCursor + i) % this.poolSize;
      if (!this.burstPool[idx].active) {
        this.poolCursor = (idx + 1) % this.poolSize;
        return idx;
      }
    }
    const overwrite = this.poolCursor;
    this.poolCursor = (this.poolCursor + 1) % this.poolSize;
    return overwrite;
  }

  private createFloorTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.fillStyle = '#242228';
      ctx.fillRect(0, 0, size, size);

      const rows = 4;
      const cols = 4;
      const tileW = size / cols;
      const tileH = size / rows;

      // Stone slabs with slight shade variance
      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (tileW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * tileW + offset;
          const y = r * tileH;
          const shade = 34 + Math.floor(Math.random() * 16);
          ctx.fillStyle = `rgb(${shade}, ${shade - 1}, ${shade + 4})`;
          ctx.fillRect(x + 3, y + 3, tileW - 6, tileH - 6);

          // Subtle bevel highlight
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
          ctx.lineWidth = 2;
          ctx.strokeRect(x + 4, y + 4, tileW - 8, tileH - 8);
        }
      }

      // Mottled weathering & stone grain noise
      for (let i = 0; i < 4500; i++) {
        const nx = Math.random() * size;
        const ny = Math.random() * size;
        const r = 1 + Math.random() * 3.5;
        const dark = Math.random() < 0.55;
        ctx.fillStyle = dark
          ? 'rgba(8, 8, 12, 0.16)'
          : 'rgba(130, 125, 138, 0.06)';
        ctx.fillRect(nx, ny, r, r);
      }

      // Faint stone cracks
      ctx.strokeStyle = 'rgba(10, 10, 14, 0.45)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 14; i++) {
        let cx = Math.random() * size;
        let cy = Math.random() * size;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        for (let s = 0; s < 4; s++) {
          cx += (Math.random() - 0.5) * 44;
          cy += (Math.random() - 0.5) * 44;
          ctx.lineTo(cx, cy);
        }
        ctx.stroke();
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createWallTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.fillStyle = '#211f26';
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
          const v = 38 + Math.floor(Math.random() * 14);
          ctx.fillStyle = `rgb(${v}, ${v - 2}, ${v + 4})`;
          ctx.fillRect(x + 2, y + 2, blockW - 4, blockH - 4);
        }
      }

      for (let i = 0; i < 3200; i++) {
        const nx = Math.random() * size;
        const ny = Math.random() * size;
        ctx.fillStyle =
          Math.random() < 0.5
            ? 'rgba(5, 5, 8, 0.18)'
            : 'rgba(110, 108, 120, 0.05)';
        ctx.fillRect(nx, ny, 2 + Math.random() * 3, 2 + Math.random() * 3);
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createFogGateTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.clearRect(0, 0, size, size);

      // Soft swirling mist wisps
      for (let i = 0; i < 36; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const radius = 32 + Math.random() * 56;
        const grad = ctx.createRadialGradient(x, y, 4, x, y, radius);
        grad.addColorStop(0, 'rgba(220, 232, 245, 0.22)');
        grad.addColorStop(0.5, 'rgba(165, 185, 210, 0.1)');
        grad.addColorStop(1, 'rgba(120, 140, 170, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }
}
