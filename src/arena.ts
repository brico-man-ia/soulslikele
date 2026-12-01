import * as THREE from 'three';
import type { ArenaBounds, BuiltArena } from './arenas/types';
import {
  buildAsylumArena,
  buildDarkrootArena,
  buildRampartArena,
  buildRooftopArena,
} from './arenas/wave1Arenas';
import {
  buildAnorLondoArena,
  buildChaosArena,
  buildPaintedWorldArena,
  buildSenArena,
} from './arenas/wave2Arenas';
import {
  buildAbyssArena,
  buildKilnArena,
  buildOolacileArena,
  buildTombArena,
} from './arenas/wave3Arenas';
import type { ArenaPillar, ArenaTheme } from './types';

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

function buildArenaForTheme(theme: ArenaTheme): BuiltArena {
  switch (theme) {
    case 'rampart':
      return buildRampartArena();
    case 'rooftop':
      return buildRooftopArena();
    case 'darkroot':
      return buildDarkrootArena();
    case 'chaos':
      return buildChaosArena();
    case 'sen':
      return buildSenArena();
    case 'anor_londo':
      return buildAnorLondoArena();
    case 'painted_world':
      return buildPaintedWorldArena();
    case 'tomb':
      return buildTombArena();
    case 'abyss':
      return buildAbyssArena();
    case 'kiln':
      return buildKilnArena();
    case 'oolacile':
      return buildOolacileArena();
    case 'asylum':
    default:
      return buildAsylumArena();
  }
}

function disposeGroupResources(group: THREE.Object3D): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        disposeMaterial(m);
      }
    } else if (mat) {
      disposeMaterial(mat);
    }
  });
}

function disposeMaterial(mat: THREE.Material): void {
  const std = mat as THREE.MeshStandardMaterial;
  std.map?.dispose();
  std.bumpMap?.dispose();
  std.normalMap?.dispose();
  std.roughnessMap?.dispose();
  mat.dispose();
}

/**
 * Dynamic boss arena host: builds custom geometry, props, bounds, and lighting
 * tailored to each Dark Souls boss theme, plus shared ambient embers/snow and
 * pooled impact/debris burst particles.
 */
export class AsylumArena {
  public bounds: ArenaBounds = {
    minX: -14.5,
    maxX: 14.5,
    minZ: -17.5,
    maxZ: 17.5,
  };
  public pillars: ArenaPillar[] = [];

  private readonly scene: THREE.Scene;
  private currentTheme: ArenaTheme | null = null;
  private activeArena: BuiltArena | null = null;

  private hemiLight!: THREE.HemisphereLight;
  private ambientLight!: THREE.AmbientLight;
  private moonLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;

  // Ambient floating ash / embers / snowfall
  private readonly emberCount = 190;
  private readonly emberPositions: Float32Array;
  private readonly emberSpeeds: Float32Array;
  private readonly emberPhases: Float32Array;
  private readonly emberGeometry: THREE.BufferGeometry;
  private readonly emberMaterial: THREE.PointsMaterial;
  private emberFalling = false;

  // Pooled burst particles
  private readonly poolSize = 320;
  private readonly burstPool: BurstParticle[] = [];
  private readonly burstMesh: THREE.InstancedMesh;
  private readonly dummyObj = new THREE.Object3D();
  private readonly tempColor = new THREE.Color();
  private poolCursor = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.setupBaseLighting();

    // Ambient ash / ember / snow points
    this.emberPositions = new Float32Array(this.emberCount * 3);
    this.emberSpeeds = new Float32Array(this.emberCount);
    this.emberPhases = new Float32Array(this.emberCount);
    this.emberGeometry = new THREE.BufferGeometry();
    this.emberMaterial = new THREE.PointsMaterial({
      color: 0xffa857,
      size: 0.14,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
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

  private setupBaseLighting(): void {
    this.hemiLight = new THREE.HemisphereLight(0x7c93bd, 0x2c242b, 1.25);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0x3a3d52, 0.72);
    this.scene.add(this.ambientLight);

    this.moonLight = new THREE.DirectionalLight(0xc8daf7, 2.1);
    this.moonLight.position.set(12, 24, 15);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(2048, 2048);
    this.moonLight.shadow.camera.left = -22;
    this.moonLight.shadow.camera.right = 22;
    this.moonLight.shadow.camera.top = 24;
    this.moonLight.shadow.camera.bottom = -24;
    this.moonLight.shadow.camera.near = 2;
    this.moonLight.shadow.camera.far = 70;
    this.moonLight.shadow.bias = -0.0005;
    this.moonLight.shadow.normalBias = 0.025;
    this.scene.add(this.moonLight);

    this.rimLight = new THREE.DirectionalLight(0xffa45b, 0.75);
    this.rimLight.position.set(-10, 12, -18);
    this.scene.add(this.rimLight);
  }

  public setTheme(theme: ArenaTheme): void {
    if (this.currentTheme === theme && this.activeArena) {
      return;
    }

    if (this.activeArena) {
      this.scene.remove(this.activeArena.root);
      disposeGroupResources(this.activeArena.root);
      this.activeArena = null;
    }

    const built = buildArenaForTheme(theme);
    this.currentTheme = theme;
    this.activeArena = built;
    this.bounds = built.bounds;
    this.pillars = built.pillars;
    this.scene.add(built.root);

    // Apply lighting & fog preset
    const l = built.lighting;
    this.scene.background = new THREE.Color(l.bgColor);
    this.scene.fog = new THREE.FogExp2(l.fogColor, l.fogDensity);
    this.hemiLight.color.setHex(l.hemiSky);
    this.hemiLight.groundColor.setHex(l.hemiGround);
    this.hemiLight.intensity = l.hemiIntensity;
    this.ambientLight.color.setHex(l.ambientColor);
    this.ambientLight.intensity = l.ambientIntensity;
    this.moonLight.color.setHex(l.moonColor);
    this.moonLight.intensity = l.moonIntensity;
    this.moonLight.position.set(l.moonPos[0], l.moonPos[1], l.moonPos[2]);
    this.rimLight.color.setHex(l.rimColor);
    this.rimLight.intensity = l.rimIntensity;

    this.emberMaterial.color.setHex(l.emberColor);
    this.emberFalling = Boolean(l.emberFalling);
    this.emberMaterial.size = this.emberFalling ? 0.17 : 0.14;
  }

  private buildAmbientEmbers(): void {
    for (let i = 0; i < this.emberCount; i++) {
      this.emberPositions[i * 3] = (Math.random() - 0.5) * 34;
      this.emberPositions[i * 3 + 1] = Math.random() * 14 + 0.4;
      this.emberPositions[i * 3 + 2] = (Math.random() - 0.5) * 38;
      this.emberSpeeds[i] = 0.45 + Math.random() * 0.9;
      this.emberPhases[i] = Math.random() * Math.PI * 2;
    }

    this.emberGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.emberPositions, 3)
    );
    const points = new THREE.Points(this.emberGeometry, this.emberMaterial);
    points.frustumCulled = false;
    this.scene.add(points);
  }

  public update(dt: number, elapsed: number): void {
    if (this.activeArena) {
      // Flicker torches & braziers
      for (const torch of this.activeArena.torches) {
        const flicker =
          1 +
          Math.sin(elapsed * 11.5 + torch.phase) * 0.12 +
          Math.sin(elapsed * 19.3 + torch.phase * 1.7) * 0.08;
        torch.outerFlame.scale.set(
          0.95 + (flicker - 1) * 0.5,
          torch.baseScaleY * flicker,
          0.95 + (flicker - 1) * 0.5
        );
        torch.innerFlame.scale.set(1, 0.92 + (flicker - 1) * 0.8, 1);
      }

      for (const entry of this.activeArena.torchLights) {
        const wave =
          Math.sin(elapsed * 8.4 + entry.phase) * 0.14 +
          Math.sin(elapsed * 15.1 + entry.phase * 2.1) * 0.08;
        entry.light.intensity = entry.baseIntensity * (1 + wave);
      }

      this.activeArena.updateExtra?.(dt, elapsed);
    }

    // Update ambient embers / falling snow
    const posAttr = this.emberGeometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < this.emberCount; i++) {
      const idx = i * 3;
      const speed = this.emberSpeeds[i];
      const phase = this.emberPhases[i];

      if (this.emberFalling) {
        arr[idx + 1] -= speed * 1.45 * dt;
        arr[idx] += Math.sin(elapsed * 1.1 + phase) * 0.6 * dt;
        arr[idx + 2] += Math.cos(elapsed * 0.9 + phase) * 0.45 * dt;
        if (arr[idx + 1] < 0.2) {
          arr[idx + 1] = 14 + Math.random() * 2;
          arr[idx] = (Math.random() - 0.5) * 34;
          arr[idx + 2] = (Math.random() - 0.5) * 34;
        }
      } else {
        arr[idx + 1] += speed * dt;
        arr[idx] += Math.sin(elapsed * 0.8 + phase) * 0.35 * dt;
        arr[idx + 2] += Math.cos(elapsed * 0.7 + phase) * 0.25 * dt;
        if (arr[idx + 1] > 14.5) {
          arr[idx + 1] = 0.3 + Math.random() * 1.5;
          arr[idx] = (Math.random() - 0.5) * 34;
          arr[idx + 2] = (Math.random() - 0.5) * 36;
        }
      }
    }
    posAttr.needsUpdate = true;

    // Update active burst particles
    let matrixDirty = false;
    for (let i = 0; i < this.poolSize; i++) {
      const p = this.burstPool[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummyObj.scale.set(0, 0, 0);
        this.dummyObj.updateMatrix();
        this.burstMesh.setMatrixAt(i, this.dummyObj.matrix);
        matrixDirty = true;
        continue;
      }

      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.08) {
        p.pos.y = 0.08;
        p.vel.y *= -0.35;
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
      }

      p.rot.x += p.rotVel.x * dt;
      p.rot.y += p.rotVel.y * dt;
      p.rot.z += p.rotVel.z * dt;

      const t = Math.max(0, p.life / p.maxLife);
      const s = p.baseScale * t;
      this.dummyObj.position.copy(p.pos);
      this.dummyObj.rotation.copy(p.rot);
      this.dummyObj.scale.setScalar(s);
      this.dummyObj.updateMatrix();
      this.burstMesh.setMatrixAt(i, this.dummyObj.matrix);
      matrixDirty = true;
    }

    if (matrixDirty) {
      this.burstMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public breakPillar(pillarId: number): void {
    const pillar = this.pillars.find((p) => p.id === pillarId);
    if (!pillar || !pillar.intact) return;

    pillar.intact = false;
    pillar.mesh.visible = false;
    pillar.rubbleMesh.visible = true;

    const burstCenter = new THREE.Vector3(pillar.position.x, 2.2, pillar.position.z);
    this.spawnBurst(burstCenter, 0x767068, 28, 7.5);
    this.spawnBurst(
      new THREE.Vector3(pillar.position.x, 0.9, pillar.position.z),
      0x4e4842,
      18,
      5.2
    );
  }

  public spawnBurst(
    position: THREE.Vector3,
    color: number,
    count = 16,
    speed = 5.0
  ): void {
    this.tempColor.setHex(color);
    for (let n = 0; n < count; n++) {
      const idx = this.poolCursor;
      this.poolCursor = (this.poolCursor + 1) % this.poolSize;
      const p = this.burstPool[idx];

      p.active = true;
      p.pos.set(
        position.x + (Math.random() - 0.5) * 0.45,
        Math.max(0.12, position.y + (Math.random() - 0.5) * 0.45),
        position.z + (Math.random() - 0.5) * 0.45
      );

      const theta = Math.random() * Math.PI * 2;
      const elev = 0.25 + Math.random() * 0.85;
      const spd = speed * (0.45 + Math.random() * 0.75);
      p.vel.set(
        Math.cos(theta) * spd * 0.85,
        elev * spd,
        Math.sin(theta) * spd * 0.85
      );
      p.rot.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      p.rotVel.set(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );
      p.maxLife = 0.45 + Math.random() * 0.55;
      p.life = p.maxLife;
      p.baseScale = 0.7 + Math.random() * 1.1;
      p.gravity = 11.5;

      this.burstMesh.setColorAt(idx, this.tempColor);
    }
    if (this.burstMesh.instanceColor) {
      this.burstMesh.instanceColor.needsUpdate = true;
    }
  }

  public resolveCircleCollision(pos: THREE.Vector3, radius: number): void {
    if (this.bounds.circularRadius !== undefined) {
      const maxR = Math.max(1, this.bounds.circularRadius - radius);
      const dist = Math.hypot(pos.x, pos.z);
      if (dist > maxR && dist > 0.0001) {
        const scale = maxR / dist;
        pos.x *= scale;
        pos.z *= scale;
      }
    } else {
      pos.x = THREE.MathUtils.clamp(
        pos.x,
        this.bounds.minX + radius,
        this.bounds.maxX - radius
      );
      pos.z = THREE.MathUtils.clamp(
        pos.z,
        this.bounds.minZ + radius,
        this.bounds.maxZ - radius
      );
    }

    for (const pillar of this.pillars) {
      if (!pillar.intact) continue;
      const dx = pos.x - pillar.position.x;
      const dz = pos.z - pillar.position.z;
      const dist = Math.hypot(dx, dz);
      const minDist = radius + pillar.radius;
      if (dist < minDist && dist > 0.0001) {
        const push = minDist - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      }
    }
  }

  public reset(): void {
    for (const pillar of this.pillars) {
      pillar.intact = true;
      pillar.mesh.visible = true;
      pillar.rubbleMesh.visible = false;
    }
  }
}
