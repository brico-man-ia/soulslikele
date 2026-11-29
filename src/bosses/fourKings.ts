import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossHealthBar, BossTarget, IBoss } from '../types';

type KingState =
  | 'dormant'
  | 'materialize'
  | 'chase'
  | 'circle'
  | 'spectral_combo'
  | 'homing_orb'
  | 'abyss_aoe'
  | 'recover'
  | 'dead';

type KingAttack = 'spectral_combo' | 'homing_orb' | 'abyss_aoe';

interface TrackedMaterial {
  mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  baseOpacity: number;
  isSkin?: boolean;
  isEye?: boolean;
  isWeapon?: boolean;
}

interface KingRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  swordPivot: THREE.Group;
  swordTipAnchor: THREE.Object3D;
  leftHandAnchor: THREE.Object3D;
  robeStrips: THREE.Mesh[];
  swordGlintMesh: THREE.Mesh;
  swordGlintMat: THREE.MeshBasicMaterial;
  orbChargeMesh: THREE.Mesh;
  orbChargeMat: THREE.MeshBasicMaterial;
  aoeCoreMesh: THREE.Mesh;
  aoeCoreMat: THREE.MeshBasicMaterial;
  trackedMaterials: TrackedMaterial[];
  allMaterials: THREE.Material[];
  allGeometries: THREE.BufferGeometry[];
}

interface KingUnit {
  slotIndex: number;
  id: string;
  maxHp: number;
  hp: number;
  radius: number;
  spawned: boolean;
  isAlive: boolean;
  dissolveDone: boolean;
  state: KingState;
  stateTimer: number;
  recoverDuration: number;
  chaseMinTimer: number;
  attackCooldown: number;
  rotationY: number;
  floatPhase: number;
  orbitDir: number;
  hitFlashTimer: number;
  opacity: number;
  lastAttack: KingAttack | null;
  event1Fired: boolean;
  event2Fired: boolean;
  event3Fired: boolean;
  particleTimer: number;
  activeHitbox: AttackHitbox;
  rig: KingRig;
}

interface AbyssOrbFX {
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  haloMat: THREE.MeshBasicMaterial;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  active: boolean;
  timer: number;
  maxLifetime: number;
  yaw: number;
  speed: number;
  trailTimer: number;
  hitbox: AttackHitbox;
}

interface ShockwaveFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  timer: number;
  duration: number;
  maxRadius: number;
}

const TOTAL_MAX_HP = 1280;
const KING_MAX_HP = 380;
const KING_COUNT = 4;
const SPAWN_INTERVAL = 24.0;
const ARENA_CLAMP_X = 13.5;
const ARENA_CLAMP_Z = 15.5;

const ORB_SPEED = 7.5;
const ORB_MAX_LIFETIME = 3.2;
const ORB_TURN_RATE = 1.4;
const ORB_RADIUS = 1.1;
const ORB_DAMAGE = 28;
const ORB_STAMINA_DAMAGE = 28;

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function rotateToward(current: number, target: number, maxDelta: number): number {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return target;
  return normalizeAngle(current + Math.sign(diff) * maxDelta);
}

/**
 * The Four Kings (Los Cuatro Reyes): Abyss DPS-race multi-king encounter
 * sharing a single 1280 HP Abyss bar across up to 4 spectral Kings.
 */
export class FourKings implements IBoss {
  public readonly id = 'four_kings' as const;
  public readonly name = 'Los Cuatro Reyes';
  public readonly arenaTheme = 'abyss' as const;
  public readonly group: THREE.Group;
  public readonly maxHp = TOTAL_MAX_HP;

  public hp = TOTAL_MAX_HP;
  public phase: 1 | 2 = 1;
  public isDead = false;

  private kings: KingUnit[] = [];
  private orbs: AbyssOrbFX[] = [];
  private shockwaveMesh: ShockwaveFX;
  private spawnTimer = 0;
  private elapsed = 0;
  private hitIdCounter = 1;
  private totalSpawned = 0;

  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpHandPos = new THREE.Vector3();
  private readonly tmpParticlePos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();

    for (let i = 0; i < KING_COUNT; i++) {
      const rig = this.buildKingRig(i);
      const unit = this.createKingUnit(i, rig);
      this.kings.push(unit);
      this.group.add(rig.root);
    }

    for (let i = 0; i < 2; i++) {
      this.orbs.push(this.buildOrbFX(scene));
    }

    this.shockwaveMesh = this.buildShockwaveFX(scene);

    scene.add(this.group);
    this.reset();
  }

  private createEmptyHitbox(): AttackHitbox {
    return {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.5,
      damage: 28,
      staminaDamage: 30,
      knockback: 6.5,
      isShockwave: false,
      hitId: 0,
    };
  }

  private createKingUnit(slotIndex: number, rig: KingRig): KingUnit {
    return {
      slotIndex,
      id: `king_${slotIndex + 1}`,
      maxHp: KING_MAX_HP,
      hp: KING_MAX_HP,
      radius: 1.3,
      spawned: false,
      isAlive: false,
      dissolveDone: true,
      state: 'dormant',
      stateTimer: 0,
      recoverDuration: 0.82,
      chaseMinTimer: 0.4,
      attackCooldown: 0,
      rotationY: 0,
      floatPhase: slotIndex * 1.57,
      orbitDir: slotIndex % 2 === 0 ? 1 : -1,
      hitFlashTimer: 0,
      opacity: 0,
      lastAttack: null,
      event1Fired: false,
      event2Fired: false,
      event3Fired: false,
      particleTimer: 0,
      activeHitbox: this.createEmptyHitbox(),
      rig,
    };
  }

  private buildKingRig(slotIndex: number): KingRig {
    const allGeometries: THREE.BufferGeometry[] = [];
    const allMaterials: THREE.Material[] = [];
    const trackedMaterials: TrackedMaterial[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      allGeometries.push(g);
      return g;
    };

    const trackStdMat = (
      params: THREE.MeshStandardMaterialParameters,
      flags?: { isSkin?: boolean; isEye?: boolean; isWeapon?: boolean }
    ): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial({
        ...params,
        transparent: true,
      });
      allMaterials.push(mat);
      trackedMaterials.push({
        mat,
        baseOpacity: params.opacity ?? 1,
        ...flags,
      });
      return mat;
    };

    const boneCrownMat = trackStdMat(
      {
        color: 0xcfd6de,
        emissive: 0x203540,
        emissiveIntensity: 0.35,
        roughness: 0.58,
        metalness: 0.35,
        opacity: 0.96,
      },
      { isSkin: true }
    );

    const robeDarkMat = trackStdMat(
      {
        color: 0x1a1f2b,
        emissive: 0x0b1620,
        emissiveIntensity: 0.3,
        roughness: 0.85,
        metalness: 0.15,
        side: THREE.DoubleSide,
        opacity: 0.92,
      },
      { isSkin: true }
    );

    const robeTealMat = trackStdMat(
      {
        color: 0x244f58,
        emissive: 0x123842,
        emissiveIntensity: 0.45,
        roughness: 0.72,
        metalness: 0.25,
        side: THREE.DoubleSide,
        opacity: 0.86,
      },
      { isSkin: true }
    );

    const armorTrimMat = trackStdMat(
      {
        color: 0x62707d,
        emissive: 0x1c2c38,
        emissiveIntensity: 0.3,
        roughness: 0.44,
        metalness: 0.65,
        opacity: 0.95,
      },
      { isSkin: true }
    );

    const eyeMat = trackStdMat(
      {
        color: 0xb8ffff,
        emissive: 0x66f5ff,
        emissiveIntensity: 2.5,
        roughness: 0.15,
        opacity: 0.98,
      },
      { isEye: true }
    );

    const swordBladeMat = trackStdMat(
      {
        color: 0x455a6e,
        emissive: 0x4b2f88,
        emissiveIntensity: 0.55,
        roughness: 0.28,
        metalness: 0.82,
        opacity: 0.94,
      },
      { isWeapon: true }
    );

    const swordHiltMat = trackStdMat({
      color: 0x2a2f3a,
      roughness: 0.55,
      metalness: 0.65,
      opacity: 0.95,
    });

    const root = new THREE.Group();
    root.name = `four_kings_unit_${slotIndex}`;

    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 1.85, 0);
    bodyPivot.add(torsoGroup);

    // Lower flowing wraith robe skirt (from waist down toward y ~ 0.05)
    const innerRobe = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.95, 2.05, 8, 1, true)),
      robeDarkMat
    );
    innerRobe.position.set(0, -0.82, 0);
    torsoGroup.add(innerRobe);

    // 6 tattered flowing cloak strips hanging around the lower body
    const robeStrips: THREE.Mesh[] = [];
    const stripGeo = trackGeo(new THREE.BoxGeometry(0.32, 1.65, 0.06));
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const strip = new THREE.Mesh(stripGeo, i % 2 === 0 ? robeTealMat : robeDarkMat);
      strip.position.set(Math.sin(ang) * 0.62, -0.85, Math.cos(ang) * 0.62);
      strip.rotation.y = ang;
      strip.rotation.x = 0.14;
      torsoGroup.add(strip);
      robeStrips.push(strip);
    }

    // Tall gaunt torso & ribbed bone-silver chest armor
    const abdomen = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.36, 0.48, 0.85, 7)),
      robeDarkMat
    );
    abdomen.position.set(0, 0.2, 0);
    abdomen.castShadow = true;
    torsoGroup.add(abdomen);

    const ribcage = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.56, 0)),
      armorTrimMat
    );
    ribcage.position.set(0, 0.72, 0.03);
    ribcage.scale.set(1.08, 1.15, 0.78);
    ribcage.castShadow = true;
    torsoGroup.add(ribcage);

    // Spectral-teal sternum spine & shoulder mantle
    const sternum = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.24, 0.9, 0.22)),
      boneCrownMat
    );
    sternum.position.set(0, 0.72, 0.36);
    torsoGroup.add(sternum);

    const mantle = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.95, 1.15, 7, 1, true)),
      robeTealMat
    );
    mantle.position.set(0, 0.62, -0.1);
    mantle.rotation.x = 0.18;
    torsoGroup.add(mantle);

    // Jagged twisted pauldrons
    for (const side of [-1, 1]) {
      const pauldron = new THREE.Mesh(
        trackGeo(new THREE.DodecahedronGeometry(0.34, 0)),
        armorTrimMat
      );
      pauldron.position.set(side * 0.68, 1.08, 0);
      pauldron.scale.set(1.15, 0.85, 0.95);
      pauldron.castShadow = true;
      torsoGroup.add(pauldron);

      const spike1 = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.11, 0.62, 5)),
        boneCrownMat
      );
      spike1.position.set(side * 0.84, 1.42, -0.04);
      spike1.rotation.z = -side * 0.45;
      torsoGroup.add(spike1);

      const spike2 = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.08, 0.44, 5)),
        robeTealMat
      );
      spike2.position.set(side * 0.66, 1.38, 0.14);
      spike2.rotation.z = -side * 0.25;
      spike2.rotation.x = 0.22;
      torsoGroup.add(spike2);
    }

    // Pale bone-silver twisted crown head (reaches ~4.3 total height)
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.45, 0.08);
    torsoGroup.add(headGroup);

    const skull = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.32, 0)),
      boneCrownMat
    );
    skull.position.set(0, 0.22, 0);
    skull.scale.set(0.84, 1.24, 0.96);
    skull.castShadow = true;
    headGroup.add(skull);

    const maskJaw = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.18, 0.42, 5)),
      boneCrownMat
    );
    maskJaw.position.set(0, -0.1, 0.12);
    maskJaw.rotation.x = Math.PI - 0.25;
    headGroup.add(maskJaw);

    // Ghostly pale-cyan glowing eyes
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.055, 6, 6)), eyeMat);
      eye.position.set(side * 0.11, 0.24, 0.26);
      eye.scale.set(1.2, 0.75, 0.8);
      headGroup.add(eye);
    }

    // Twisted bone-silver crown spires reaching up to y ~ 4.3
    const crownSpires: Array<[number, number, number, number, number, number]> = [
      [0, 0.68, -0.02, 0.85, 0, 0],
      [-0.18, 0.6, 0.05, 0.68, 0.22, 0.18],
      [0.18, 0.6, 0.05, 0.68, -0.22, 0.18],
      [-0.26, 0.48, -0.08, 0.56, 0.42, -0.15],
      [0.26, 0.48, -0.08, 0.56, -0.42, -0.15],
      [0, 0.54, -0.18, 0.62, 0, -0.35],
    ];
    for (const [cx, cy, cz, height, rz, rx] of crownSpires) {
      const spire = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.07, height, 5)),
        boneCrownMat
      );
      spire.position.set(cx, cy, cz);
      spire.rotation.set(rx, 0, rz);
      headGroup.add(spire);
    }

    // Left Arm (magic / Abyss orb casting hand)
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.74, 1.0, 0.04);
    torsoGroup.add(leftArmPivot);

    const lUpper = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.11, 0.09, 0.78, 6)),
      robeDarkMat
    );
    lUpper.position.set(0, -0.38, 0);
    leftArmPivot.add(lUpper);

    const lForearm = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.09, 0.07, 0.76, 6)),
      armorTrimMat
    );
    lForearm.position.set(0, -1.08, 0.12);
    lForearm.rotation.x = -0.3;
    leftArmPivot.add(lForearm);

    const lHand = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.13, 0)),
      boneCrownMat
    );
    lHand.position.set(0, -1.48, 0.24);
    leftArmPivot.add(lHand);

    const leftHandAnchor = new THREE.Object3D();
    leftHandAnchor.position.set(0, -1.56, 0.34);
    leftArmPivot.add(leftHandAnchor);

    // Magenta orb charge glow at left hand
    const orbChargeMat = new THREE.MeshBasicMaterial({
      color: 0xe040ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    allMaterials.push(orbChargeMat);
    const orbChargeMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.45, 10, 10)),
      orbChargeMat
    );
    orbChargeMesh.position.copy(leftHandAnchor.position);
    orbChargeMesh.visible = false;
    leftArmPivot.add(orbChargeMesh);

    // Right Arm & Jagged Spectral Abyss Greatsword
    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.74, 1.0, 0.04);
    torsoGroup.add(rightArmPivot);

    const rUpper = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.12, 0.1, 0.78, 6)),
      robeDarkMat
    );
    rUpper.position.set(0, -0.38, 0);
    rightArmPivot.add(rUpper);

    const rForearm = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.1, 0.08, 0.76, 6)),
      armorTrimMat
    );
    rForearm.position.set(0, -1.08, 0.12);
    rForearm.rotation.x = -0.3;
    rightArmPivot.add(rForearm);

    const rHand = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.14, 0)),
      boneCrownMat
    );
    rHand.position.set(0, -1.46, 0.24);
    rightArmPivot.add(rHand);

    const swordPivot = new THREE.Group();
    swordPivot.position.set(0, -1.46, 0.26);
    rightArmPivot.add(swordPivot);

    // Hilt & twisted crossguard
    const hilt = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.055, 0.065, 0.65, 6)),
      swordHiltMat
    );
    hilt.position.set(0, -0.05, 0);
    swordPivot.add(hilt);

    const crossguard = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.74, 0.11, 0.14)),
      armorTrimMat
    );
    crossguard.position.set(0, 0.28, 0);
    swordPivot.add(crossguard);

    for (const side of [-1, 1]) {
      const guardSpike = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.055, 0.34, 4)),
        boneCrownMat
      );
      guardSpike.position.set(side * 0.38, 0.36, 0);
      guardSpike.rotation.z = -side * 0.55;
      swordPivot.add(guardSpike);
    }

    // Long jagged Spectral Abyss Greatsword blade
    const mainBlade = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.24, 2.55, 0.07)),
      swordBladeMat
    );
    mainBlade.position.set(0, 1.58, 0);
    mainBlade.castShadow = true;
    swordPivot.add(mainBlade);

    // Jagged notches / teeth along the blade edge
    for (let j = 0; j < 4; j++) {
      const side = j % 2 === 0 ? 1 : -1;
      const tooth = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.08, 0.28, 4)),
        swordBladeMat
      );
      tooth.position.set(side * 0.14, 0.85 + j * 0.52, 0);
      tooth.rotation.z = -side * 0.95;
      swordPivot.add(tooth);
    }

    const bladeTip = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.14, 0.58, 4)),
      swordBladeMat
    );
    bladeTip.position.set(0, 3.12, 0);
    swordPivot.add(bladeTip);

    // Purple-cyan sword glint overlay
    const swordGlintMat = new THREE.MeshBasicMaterial({
      color: 0x9966ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    allMaterials.push(swordGlintMat);
    const swordGlintMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.36, 2.85, 0.18)),
      swordGlintMat
    );
    swordGlintMesh.position.set(0, 1.72, 0);
    swordGlintMesh.visible = false;
    swordPivot.add(swordGlintMesh);

    const swordTipAnchor = new THREE.Object3D();
    swordTipAnchor.position.set(0, 2.85, 0);
    swordPivot.add(swordTipAnchor);

    // Violet AoE inward spiral core glow
    const aoeCoreMat = new THREE.MeshBasicMaterial({
      color: 0xa844ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    allMaterials.push(aoeCoreMat);
    const aoeCoreMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.95, 12, 12)),
      aoeCoreMat
    );
    aoeCoreMesh.position.set(0, 0.45, 0);
    aoeCoreMesh.visible = false;
    torsoGroup.add(aoeCoreMesh);

    return {
      root,
      bodyPivot,
      torsoGroup,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      swordPivot,
      swordTipAnchor,
      leftHandAnchor,
      robeStrips,
      swordGlintMesh,
      swordGlintMat,
      orbChargeMesh,
      orbChargeMat,
      aoeCoreMesh,
      aoeCoreMat,
      trackedMaterials,
      allMaterials,
      allGeometries,
    };
  }

  private buildOrbFX(scene: THREE.Scene): AbyssOrbFX {
    const group = new THREE.Group();
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    const coreGeo = new THREE.SphereGeometry(0.42, 12, 12);
    const haloGeo = new THREE.SphereGeometry(0.82, 12, 12);
    geometries.push(coreGeo, haloGeo);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xd933ff,
      transparent: true,
      opacity: 0.95,
    });
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x7b1fa2,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    materials.push(coreMat, haloMat);

    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    group.add(coreMesh, haloMesh);
    group.visible = false;
    scene.add(group);

    return {
      group,
      coreMat,
      haloMat,
      geometries,
      materials,
      active: false,
      timer: 0,
      maxLifetime: ORB_MAX_LIFETIME,
      yaw: 0,
      speed: ORB_SPEED,
      trailTimer: 0,
      hitbox: {
        active: false,
        origin: new THREE.Vector3(),
        radius: ORB_RADIUS,
        damage: ORB_DAMAGE,
        staminaDamage: ORB_STAMINA_DAMAGE,
        knockback: 5.5,
        isShockwave: false,
        hitId: 0,
      },
    };
  }

  private buildShockwaveFX(scene: THREE.Scene): ShockwaveFX {
    const geo = new THREE.RingGeometry(0.55, 1.0, 36);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xb45eff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    scene.add(mesh);

    return {
      mesh,
      mat,
      active: false,
      timer: 0,
      duration: 0.55,
      maxRadius: 4.2,
    };
  }

  public reset(): void {
    this.hp = TOTAL_MAX_HP;
    this.phase = 1;
    this.isDead = false;
    this.spawnTimer = 0;
    this.elapsed = 0;
    this.hitIdCounter = 1;
    this.totalSpawned = 1;

    for (let i = 0; i < this.kings.length; i++) {
      const k = this.kings[i];
      if (i === 0) {
        this.activateKing(k, new THREE.Vector3(0, 0.25, -10), 0, true);
      } else {
        this.deactivateKing(k);
      }
    }

    for (const orb of this.orbs) {
      orb.active = false;
      orb.group.visible = false;
      orb.hitbox.active = false;
      orb.timer = 0;
    }

    this.shockwaveMesh.active = false;
    this.shockwaveMesh.mesh.visible = false;
    this.shockwaveMesh.mat.opacity = 0;

    this.group.updateMatrixWorld(true);
  }

  private activateKing(
    k: KingUnit,
    pos: THREE.Vector3,
    rotY: number,
    immediate: boolean
  ): void {
    k.hp = KING_MAX_HP;
    k.spawned = true;
    k.isAlive = true;
    k.dissolveDone = false;
    k.state = immediate ? 'chase' : 'materialize';
    k.stateTimer = 0;
    k.recoverDuration = 0.82;
    k.chaseMinTimer = immediate ? 0.45 : 0.35;
    k.attackCooldown = immediate ? 0.25 : 0.6;
    k.rotationY = rotY;
    k.hitFlashTimer = 0;
    k.opacity = immediate ? 1 : 0;
    k.lastAttack = null;
    k.event1Fired = false;
    k.event2Fired = false;
    k.event3Fired = false;
    k.particleTimer = 0;

    k.activeHitbox.active = false;
    k.activeHitbox.hitId = 0;
    k.activeHitbox.isShockwave = false;

    k.rig.root.visible = true;
    k.rig.root.position.copy(pos);
    k.rig.root.rotation.set(0, rotY, 0);
    k.rig.bodyPivot.position.set(0, 0, 0);
    k.rig.bodyPivot.rotation.set(0, 0, 0);
    k.rig.torsoGroup.rotation.set(0, 0, 0);
    k.rig.headGroup.rotation.set(0, 0, 0);
    k.rig.leftArmPivot.rotation.set(0.1, 0, 0.15);
    k.rig.rightArmPivot.rotation.set(-0.35, 0, -0.25);
    k.rig.swordPivot.rotation.set(0.55, 0, 0);

    k.rig.swordGlintMesh.visible = false;
    k.rig.swordGlintMat.opacity = 0;
    k.rig.orbChargeMesh.visible = false;
    k.rig.orbChargeMat.opacity = 0;
    k.rig.aoeCoreMesh.visible = false;
    k.rig.aoeCoreMat.opacity = 0;

    this.applyKingMaterialState(k);
  }

  private deactivateKing(k: KingUnit): void {
    k.hp = 0;
    k.spawned = false;
    k.isAlive = false;
    k.dissolveDone = true;
    k.state = 'dormant';
    k.stateTimer = 0;
    k.opacity = 0;
    k.activeHitbox.active = false;
    k.rig.root.visible = false;
    k.rig.swordGlintMesh.visible = false;
    k.rig.orbChargeMesh.visible = false;
    k.rig.aoeCoreMesh.visible = false;
  }

  public getTargets(): BossTarget[] {
    const targets: BossTarget[] = [];
    for (const k of this.kings) {
      if (k.spawned && k.isAlive) {
        const pos = k.rig.root.position;
        targets.push({
          id: k.id,
          position: pos.clone(),
          radius: k.radius,
          lockOnPoint: new THREE.Vector3(pos.x, pos.y + 2.4, pos.z),
          isAlive: true,
        });
      }
    }
    return targets;
  }

  public getHealthBars(): BossHealthBar[] {
    let activeAlive = 0;
    for (const k of this.kings) {
      if (k.spawned && k.isAlive) activeAlive++;
    }
    const displayName =
      activeAlive > 1 ? `Los Cuatro Reyes (${activeAlive} activos)` : this.name;

    return [
      {
        id: this.id,
        name: displayName,
        hp: this.hp,
        maxHp: this.maxHp,
        enraged: this.phase === 2,
      },
    ];
  }

  public getActiveHitboxes(): AttackHitbox[] {
    const hitboxes: AttackHitbox[] = [];
    for (const k of this.kings) {
      if (k.spawned && k.isAlive && k.activeHitbox.active) {
        hitboxes.push(k.activeHitbox);
      }
    }
    for (const orb of this.orbs) {
      if (orb.active && orb.hitbox.active) {
        hitboxes.push(orb.hitbox);
      }
    }
    return hitboxes;
  }

  public resolveArenaCollision(resolveCircle: (pos: THREE.Vector3, radius: number) => void): void {
    const alive: KingUnit[] = [];
    for (const k of this.kings) {
      if (k.spawned && k.isAlive) alive.push(k);
    }

    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const p1 = alive[i].rig.root.position;
        const p2 = alive[j].rig.root.position;
        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        const dist = Math.hypot(dx, dz);
        const minDist = alive[i].radius + alive[j].radius + 0.45;
        if (dist < minDist) {
          const nx = dist > 0.001 ? dx / dist : 1;
          const nz = dist > 0.001 ? dz / dist : 0;
          const push = (minDist - dist) * 0.5;
          p1.x -= nx * push;
          p1.z -= nz * push;
          p2.x += nx * push;
          p2.z += nz * push;
        }
      }
    }

    for (const k of alive) {
      resolveCircle(k.rig.root.position, k.radius);
    }
  }

  public takeDamage(amount: number, isHeavy: boolean, targetId?: string): boolean {
    if (this.isDead) return true;

    let target: KingUnit | null = null;
    if (targetId) {
      target = this.kings.find((k) => k.id === targetId && k.spawned && k.isAlive) ?? null;
    }
    if (!target) {
      target = this.kings.find((k) => k.spawned && k.isAlive) ?? null;
    }
    if (!target) return false;

    const appliedDamage = Math.min(target.hp, Math.max(0, amount));
    target.hp = Math.max(0, target.hp - appliedDamage);
    target.hitFlashTimer = isHeavy ? 0.18 : 0.11;

    this.hp = Math.max(0, this.hp - appliedDamage);
    if (this.hp <= this.maxHp * 0.5) {
      this.phase = 2;
    }

    if (this.hp <= 0) {
      this.hp = 0;
      this.isDead = true;
      for (const k of this.kings) {
        if (k.spawned && k.isAlive) {
          this.killKingUnit(k);
        }
      }
      for (const orb of this.orbs) {
        orb.active = false;
        orb.group.visible = false;
        orb.hitbox.active = false;
      }
      return true;
    }

    if (target.hp <= 0) {
      this.killKingUnit(target);
    }

    return false;
  }

  private killKingUnit(k: KingUnit): void {
    k.hp = 0;
    k.isAlive = false;
    k.dissolveDone = false;
    k.state = 'dead';
    k.stateTimer = 0;
    k.activeHitbox.active = false;
    k.rig.swordGlintMesh.visible = false;
    k.rig.orbChargeMesh.visible = false;
    k.rig.aoeCoreMesh.visible = false;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsed += clampedDt;

    this.updateShockwaveVisual(clampedDt);
    this.updateOrbs(clampedDt, playerPos, onParticle);

    if (!this.isDead && this.hp > 0) {
      this.spawnTimer += clampedDt;
      const aliveCount = this.kings.reduce(
        (acc, k) => acc + (k.spawned && k.isAlive ? 1 : 0),
        0
      );

      if (aliveCount === 0 || (this.spawnTimer >= SPAWN_INTERVAL && aliveCount < KING_COUNT)) {
        this.spawnNextKing(playerPos, sound, onParticle);
      }
    }

    const activeAttackerSlot = this.resolveAttackerSlot(playerPos);

    for (const k of this.kings) {
      this.updateKing(
        k,
        clampedDt,
        playerPos,
        sound,
        k.slotIndex === activeAttackerSlot,
        onShockwave,
        onParticle
      );
    }

    this.group.updateMatrixWorld(true);
  }

  private spawnNextKing(
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    // Prefer never-spawned rig first; otherwise reuse a fully dissolved dead slot
    let slot = this.kings.find((k) => !k.spawned);
    if (!slot) {
      slot = this.kings.find((k) => !k.isAlive && k.dissolveDone);
    }
    if (!slot) {
      slot = this.kings.find((k) => !k.isAlive);
    }
    if (!slot) return;

    // Pick a flanking position ~9 units from player, angled away from existing alive kings
    const baseAngle = this.chooseFlankAngle(playerPos);
    const spawnDist = 9.0;
    const x = THREE.MathUtils.clamp(
      playerPos.x + Math.sin(baseAngle) * spawnDist,
      -ARENA_CLAMP_X,
      ARENA_CLAMP_X
    );
    const z = THREE.MathUtils.clamp(
      playerPos.z + Math.cos(baseAngle) * spawnDist,
      -ARENA_CLAMP_Z,
      ARENA_CLAMP_Z
    );

    const rotY = Math.atan2(playerPos.x - x, playerPos.z - z);
    const spawnPos = new THREE.Vector3(x, 0.25, z);

    this.totalSpawned++;
    this.spawnTimer = 0;
    this.activateKing(slot, spawnPos, rotY, false);

    sound.playBossRoar();
    onParticle?.(new THREE.Vector3(x, 1.5, z), 0xb45eff, 26, 5);
  }

  private chooseFlankAngle(playerPos: THREE.Vector3): number {
    const alive = this.kings.filter((k) => k.spawned && k.isAlive);
    if (alive.length === 0) {
      return Math.atan2(-playerPos.x, -playerPos.z) + (Math.random() - 0.5) * 1.1;
    }

    // Evaluate 8 candidate angles around the player and choose the one farthest from other Kings
    let bestAngle = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + this.totalSpawned * 0.4;
      const cx = THREE.MathUtils.clamp(
        playerPos.x + Math.sin(ang) * 9.0,
        -ARENA_CLAMP_X,
        ARENA_CLAMP_X
      );
      const cz = THREE.MathUtils.clamp(
        playerPos.z + Math.cos(ang) * 9.0,
        -ARENA_CLAMP_Z,
        ARENA_CLAMP_Z
      );
      let minDist = Infinity;
      for (const other of alive) {
        const d = Math.hypot(cx - other.rig.root.position.x, cz - other.rig.root.position.z);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestScore) {
        bestScore = minDist;
        bestAngle = ang;
      }
    }
    return bestAngle;
  }

  private isKingAttacking(k: KingUnit): boolean {
    return (
      k.spawned &&
      k.isAlive &&
      (k.state === 'spectral_combo' || k.state === 'homing_orb' || k.state === 'abyss_aoe')
    );
  }

  private resolveAttackerSlot(playerPos: THREE.Vector3): number | null {
    // If any King is mid-attack, keep it as sole active attacker
    for (const k of this.kings) {
      if (this.isKingAttacking(k)) {
        return k.slotIndex;
      }
    }

    // Otherwise let the closest ready alive King take the aggressive turn
    let bestSlot: number | null = null;
    let bestDist = Infinity;
    for (const k of this.kings) {
      if (!k.spawned || !k.isAlive || k.state === 'materialize') continue;
      const d = Math.hypot(
        playerPos.x - k.rig.root.position.x,
        playerPos.z - k.rig.root.position.z
      );
      const penalty = k.state === 'recover' ? 4.5 : 0;
      if (d + penalty < bestDist) {
        bestDist = d + penalty;
        bestSlot = k.slotIndex;
      }
    }
    return bestSlot;
  }

  private updateKing(
    k: KingUnit,
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    isDesignatedAttacker: boolean,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    if (!k.spawned) return;

    if (k.hitFlashTimer > 0) {
      k.hitFlashTimer = Math.max(0, k.hitFlashTimer - dt);
    }

    if (!k.isAlive || k.state === 'dead') {
      k.activeHitbox.active = false;
      k.stateTimer += dt;
      const p = Math.min(1, k.stateTimer / 1.05);
      k.opacity = 1 - p;
      k.rig.root.position.y = THREE.MathUtils.lerp(k.rig.root.position.y, -0.35, dt * 2.5);
      k.rig.bodyPivot.rotation.x = p * 0.28;
      this.applyKingMaterialState(k);

      if (p >= 1) {
        k.dissolveDone = true;
        k.rig.root.visible = false;
      }
      return;
    }

    if (k.attackCooldown > 0) {
      k.attackCooldown = Math.max(0, k.attackCooldown - dt);
    }

    const pos = k.rig.root.position;
    const dx = playerPos.x - pos.x;
    const dz = playerPos.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);

    // Eerie Abyss hover: y = 0.25 + sin(t) * 0.15
    pos.y = 0.25 + Math.sin(this.elapsed * 2.1 + k.floatPhase) * 0.15;

    switch (k.state) {
      case 'dormant':
        return;

      case 'materialize': {
        k.activeHitbox.active = false;
        k.stateTimer += dt;
        const p = Math.min(1, k.stateTimer / 0.85);
        k.opacity = p;
        k.rotationY = rotateToward(k.rotationY, angleToPlayer, 4.0 * dt);
        if (p >= 1) {
          k.opacity = 1;
          k.state = isDesignatedAttacker ? 'chase' : 'circle';
          k.stateTimer = 0;
        }
        break;
      }

      case 'chase': {
        k.activeHitbox.active = false;
        k.opacity = 1;
        k.stateTimer += dt;
        k.chaseMinTimer = Math.max(0, k.chaseMinTimer - dt);
        k.rotationY = rotateToward(k.rotationY, angleToPlayer, 3.6 * dt);

        if (!isDesignatedAttacker) {
          k.state = 'circle';
          k.stateTimer = 0;
          break;
        }

        if (dist > 3.2) {
          const speed = this.phase === 2 ? 4.65 : 4.15;
          pos.x += Math.sin(k.rotationY) * speed * dt;
          pos.z += Math.cos(k.rotationY) * speed * dt;
        }

        if (k.chaseMinTimer <= 0 && k.attackCooldown <= 0) {
          this.selectAttack(k, dist);
        }
        break;
      }

      case 'circle': {
        k.activeHitbox.active = false;
        k.opacity = 1;
        k.stateTimer += dt;
        k.rotationY = rotateToward(k.rotationY, angleToPlayer, 3.2 * dt);

        if (isDesignatedAttacker) {
          k.state = 'chase';
          k.stateTimer = 0;
          k.chaseMinTimer = 0.22;
          break;
        }

        // Circle menacingly at ~7-10 units while another King attacks
        const toPlayerX = dist > 0.01 ? dx / dist : 0;
        const toPlayerZ = dist > 0.01 ? dz / dist : 1;
        const tangentX = -toPlayerZ * k.orbitDir;
        const tangentZ = toPlayerX * k.orbitDir;

        let radialSpeed = 0;
        if (dist < 7.0) radialSpeed = -3.1;
        else if (dist > 9.8) radialSpeed = 3.3;

        const strafeSpeed = 2.5;
        pos.x += (toPlayerX * radialSpeed + tangentX * strafeSpeed) * dt;
        pos.z += (toPlayerZ * radialSpeed + tangentZ * strafeSpeed) * dt;
        break;
      }

      case 'spectral_combo': {
        k.stateTimer += dt;
        const t = k.stateTimer;

        // Windup 0.00..0.60s (NO hitbox)
        if (t < 0.48) {
          k.rotationY = rotateToward(k.rotationY, angleToPlayer, 3.8 * dt);
        }

        // Slash 1: 0.60..0.88s
        if (t >= 0.60 && t < 0.88) {
          if (!k.event1Fired) {
            k.event1Fired = true;
            sound.playSwordSwing(true);
          }
          const lunge = 4.2 * dt;
          pos.x += Math.sin(k.rotationY) * lunge;
          pos.z += Math.cos(k.rotationY) * lunge;
        }

        // Brief coil 0.88..1.16s (NO hitbox, new hitId)
        if (t >= 0.88 && t < 1.16) {
          if (!k.event2Fired) {
            k.event2Fired = true;
            k.activeHitbox.hitId = ++this.hitIdCounter;
          }
          if (t < 1.08) {
            k.rotationY = rotateToward(k.rotationY, angleToPlayer, 4.2 * dt);
          }
        }

        // Slash 2: 1.16..1.44s
        if (t >= 1.16 && t <= 1.44) {
          if (!k.event3Fired) {
            k.event3Fired = true;
            sound.playSwordSwing(true);
          }
          const lunge = 4.8 * dt;
          pos.x += Math.sin(k.rotationY) * lunge;
          pos.z += Math.cos(k.rotationY) * lunge;
        }

        k.rig.root.rotation.y = k.rotationY;
        this.applyKingVisuals(k, dt);

        const slash1Active = t >= 0.64 && t <= 0.86;
        const slash2Active = t >= 1.20 && t <= 1.42;
        const active = slash1Active || slash2Active;
        k.activeHitbox.active = active;

        if (active) {
          k.rig.root.updateMatrixWorld(true);
          k.rig.swordTipAnchor.getWorldPosition(this.tmpWorldPos);
          k.activeHitbox.origin.set(
            this.tmpWorldPos.x,
            THREE.MathUtils.clamp(this.tmpWorldPos.y, 0.8, 1.5),
            this.tmpWorldPos.z
          );
          k.activeHitbox.radius = slash2Active ? 1.65 : 1.6;
          k.activeHitbox.damage = slash2Active ? 32 : 28;
          k.activeHitbox.staminaDamage = slash2Active ? 34 : 30;
          k.activeHitbox.knockback = slash2Active ? 7.8 : 6.8;
          k.activeHitbox.isShockwave = false;
        }

        if (t >= 1.44) {
          this.enterRecover(k, 0.82);
        }
        return;
      }

      case 'homing_orb': {
        k.activeHitbox.active = false;
        k.stateTimer += dt;
        const t = k.stateTimer;

        if (t < 0.68) {
          k.rotationY = rotateToward(k.rotationY, angleToPlayer, 3.8 * dt);
        }

        k.rig.root.rotation.y = k.rotationY;
        this.applyKingVisuals(k, dt);

        if (!k.event1Fired && t >= 0.72) {
          k.event1Fired = true;
          sound.playSwordSwing(false);
          k.rig.root.updateMatrixWorld(true);
          k.rig.leftHandAnchor.getWorldPosition(this.tmpHandPos);
          this.spawnAbyssOrb(this.tmpHandPos, playerPos, onParticle);
        }

        if (t >= 0.92) {
          this.enterRecover(k, 0.85);
        }
        return;
      }

      case 'abyss_aoe': {
        k.stateTimer += dt;
        const t = k.stateTimer;

        // Telegraph 0.00..1.05s (NO hitbox)
        if (t < 1.05) {
          k.particleTimer += dt;
          if (k.particleTimer >= 0.14) {
            k.particleTimer = 0;
            this.tmpParticlePos.set(
              pos.x + (Math.random() - 0.5) * 3.2,
              0.7 + Math.random() * 1.6,
              pos.z + (Math.random() - 0.5) * 3.2
            );
            onParticle?.(this.tmpParticlePos.clone(), 0x9b30ff, 3, 1.8);
          }
        }

        // Explosion at 1.05s
        if (!k.event1Fired && t >= 1.05) {
          k.event1Fired = true;
          sound.playBossSlam();
          const burstCenter = new THREE.Vector3(pos.x, 0.12, pos.z);
          this.spawnShockwave(burstCenter, 4.2, 0.55);
          onShockwave?.(burstCenter.clone(), 4.2, 1.0);
          onParticle?.(new THREE.Vector3(pos.x, 1.1, pos.z), 0xa844ff, 28, 6.5);
        }

        const active = t >= 1.05 && t <= 1.22;
        k.activeHitbox.active = active;
        if (active) {
          k.activeHitbox.origin.set(pos.x, 0.9, pos.z);
          k.activeHitbox.radius = 4.1;
          k.activeHitbox.damage = 40;
          k.activeHitbox.staminaDamage = 48;
          k.activeHitbox.knockback = 10.0;
          k.activeHitbox.isShockwave = true;
        }

        if (t >= 1.24) {
          this.enterRecover(k, 1.0);
        }
        break;
      }

      case 'recover': {
        k.activeHitbox.active = false;
        k.stateTimer += dt;
        k.rotationY = rotateToward(k.rotationY, angleToPlayer, 2.2 * dt);
        if (k.stateTimer >= k.recoverDuration) {
          k.state = isDesignatedAttacker ? 'chase' : 'circle';
          k.stateTimer = 0;
          k.chaseMinTimer = this.phase === 2 ? 0.25 : 0.38;
        }
        break;
      }
    }

    k.rig.root.rotation.y = k.rotationY;
    this.applyKingVisuals(k, dt);
  }

  private selectAttack(k: KingUnit, dist: number): void {
    let chosen: KingAttack = 'spectral_combo';

    if (dist > 6.5) {
      if (k.lastAttack === 'homing_orb' && dist < 8.5) {
        return; // Keep closing gap instead of spamming orbs
      }
      chosen = 'homing_orb';
    } else if (dist < 4.5) {
      const aoeWeight = this.phase === 2 ? 0.36 : 0.28;
      if (k.lastAttack !== 'abyss_aoe' && Math.random() < aoeWeight) {
        chosen = 'abyss_aoe';
      } else {
        chosen = 'spectral_combo';
      }
    } else {
      // 4.5..6.5: close in a bit more for melee unless occasional orb
      if (dist > 5.6 && k.lastAttack !== 'homing_orb' && Math.random() < 0.22) {
        chosen = 'homing_orb';
      } else if (dist > 4.4) {
        return; // Continue chasing to melee distance
      } else {
        chosen = 'spectral_combo';
      }
    }

    k.state = chosen;
    k.stateTimer = 0;
    k.event1Fired = false;
    k.event2Fired = false;
    k.event3Fired = false;
    k.particleTimer = 0;
    k.lastAttack = chosen;
    k.activeHitbox.active = false;
    k.activeHitbox.hitId = ++this.hitIdCounter;
    k.activeHitbox.isShockwave = chosen === 'abyss_aoe';
  }

  private enterRecover(k: KingUnit, duration: number): void {
    k.activeHitbox.active = false;
    k.activeHitbox.isShockwave = false;
    k.state = 'recover';
    k.stateTimer = 0;
    k.recoverDuration = this.phase === 2 ? duration * 0.88 : duration;
    k.attackCooldown = this.phase === 2 ? 0.35 : 0.5;
    k.rig.swordGlintMesh.visible = false;
    k.rig.orbChargeMesh.visible = false;
    k.rig.aoeCoreMesh.visible = false;
  }

  private spawnAbyssOrb(
    startPos: THREE.Vector3,
    playerPos: THREE.Vector3,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const orb = this.orbs.find((o) => !o.active) ?? this.orbs[0];
    const yaw = Math.atan2(playerPos.x - startPos.x, playerPos.z - startPos.z);

    orb.active = true;
    orb.timer = 0;
    orb.trailTimer = 0;
    orb.yaw = yaw;
    orb.group.position.set(startPos.x, 1.25, startPos.z);
    orb.group.visible = true;

    orb.hitbox.active = true;
    orb.hitbox.origin.copy(orb.group.position);
    orb.hitbox.radius = ORB_RADIUS;
    orb.hitbox.damage = ORB_DAMAGE;
    orb.hitbox.staminaDamage = ORB_STAMINA_DAMAGE;
    orb.hitbox.knockback = 5.5;
    orb.hitbox.isShockwave = false;
    orb.hitbox.hitId = ++this.hitIdCounter;

    onParticle?.(orb.group.position.clone(), 0xd933ff, 12, 3.8);
  }

  private updateOrbs(
    dt: number,
    playerPos: THREE.Vector3,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    for (const orb of this.orbs) {
      if (!orb.active) continue;

      orb.timer += dt;
      const targetYaw = Math.atan2(
        playerPos.x - orb.group.position.x,
        playerPos.z - orb.group.position.z
      );
      orb.yaw = rotateToward(orb.yaw, targetYaw, ORB_TURN_RATE * dt);

      orb.group.position.x += Math.sin(orb.yaw) * orb.speed * dt;
      orb.group.position.z += Math.cos(orb.yaw) * orb.speed * dt;
      orb.group.position.y = 1.2 + Math.sin(this.elapsed * 9) * 0.1;
      orb.group.rotation.y += dt * 4.5;
      const pulse = 1 + Math.sin(this.elapsed * 16) * 0.14;
      orb.group.scale.setScalar(pulse);

      orb.hitbox.origin.copy(orb.group.position);

      orb.trailTimer += dt;
      if (orb.trailTimer >= 0.08) {
        orb.trailTimer = 0;
        onParticle?.(orb.group.position.clone(), 0xb438ff, 2, 1.8);
      }

      if (orb.timer >= orb.maxLifetime || this.isDead) {
        onParticle?.(orb.group.position.clone(), 0x9933ff, 10, 3.2);
        orb.active = false;
        orb.group.visible = false;
        orb.hitbox.active = false;
      }
    }
  }

  private spawnShockwave(pos: THREE.Vector3, maxRadius: number, duration: number): void {
    this.shockwaveMesh.active = true;
    this.shockwaveMesh.timer = 0;
    this.shockwaveMesh.maxRadius = maxRadius;
    this.shockwaveMesh.duration = duration;
    this.shockwaveMesh.mesh.position.set(pos.x, 0.08, pos.z);
    this.shockwaveMesh.mesh.scale.set(0.45, 0.45, 1);
    this.shockwaveMesh.mesh.visible = true;
    this.shockwaveMesh.mat.opacity = 0.92;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveMesh.active) return;
    this.shockwaveMesh.timer += dt;
    const p = Math.min(1, this.shockwaveMesh.timer / this.shockwaveMesh.duration);
    const eased = 1 - Math.pow(1 - p, 2);
    const scale = 0.45 + eased * (this.shockwaveMesh.maxRadius - 0.45);
    this.shockwaveMesh.mesh.scale.set(scale, scale, 1);
    this.shockwaveMesh.mat.opacity = (1 - p) * 0.92;
    if (p >= 1) {
      this.shockwaveMesh.active = false;
      this.shockwaveMesh.mesh.visible = false;
    }
  }

  private applyKingMaterialState(k: KingUnit): void {
    const flash = k.hitFlashTimer > 0;
    for (const entry of k.rig.trackedMaterials) {
      entry.mat.opacity = entry.baseOpacity * k.opacity;
      if (entry.mat instanceof THREE.MeshStandardMaterial) {
        if (entry.isSkin) {
          if (flash) {
            entry.mat.emissive.setHex(0xffffff);
            entry.mat.emissiveIntensity = 0.75;
          } else {
            entry.mat.emissive.setHex(0x162b36);
            entry.mat.emissiveIntensity = 0.35;
          }
        } else if (entry.isEye) {
          entry.mat.emissiveIntensity = k.isAlive ? 2.5 * k.opacity : 0;
        } else if (entry.isWeapon) {
          entry.mat.emissiveIntensity = flash ? 1.1 : 0.55;
        }
      }
    }
  }

  private applyKingVisuals(k: KingUnit, dt: number): void {
    const rig = k.rig;
    const t = k.stateTimer;

    this.applyKingMaterialState(k);

    let torsoRotX = 0.08;
    let torsoRotY = 0;
    let headRotX = 0.04;
    let leftArmX = 0.1;
    let leftArmY = 0;
    let leftArmZ = 0.22;
    let rightArmX = -0.35;
    let rightArmY = 0;
    let rightArmZ = -0.25;
    let swordX = 0.55;
    let swordZ = 0;

    let swordGlintOpacity = 0;
    let orbChargeOpacity = 0;
    let orbChargeScale = 0.6;
    let aoeCoreOpacity = 0;
    let aoeCoreScale = 0.4;

    if (k.state === 'materialize') {
      const p = Math.min(1, t / 0.85);
      torsoRotX = THREE.MathUtils.lerp(-0.35, 0.08, p);
      leftArmX = THREE.MathUtils.lerp(-1.2, 0.1, p);
      rightArmX = THREE.MathUtils.lerp(-1.2, -0.35, p);
    } else if (k.state === 'chase' || k.state === 'circle') {
      const sway = Math.sin(this.elapsed * 2.4 + k.floatPhase);
      torsoRotX = 0.14 + sway * 0.04;
      leftArmZ = 0.24 + sway * 0.06;
      rightArmX = -0.38 + sway * 0.06;
    } else if (k.state === 'spectral_combo') {
      if (t < 0.60) {
        // Windup 1: sweep greatsword back to right
        const p = t / 0.60;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(0.1, -0.18, ease);
        torsoRotY = THREE.MathUtils.lerp(0, -0.58, ease);
        rightArmX = THREE.MathUtils.lerp(-0.35, -0.55, ease);
        rightArmY = THREE.MathUtils.lerp(0, -0.95, ease);
        rightArmZ = THREE.MathUtils.lerp(-0.25, -0.9, ease);
        swordX = THREE.MathUtils.lerp(0.55, 0.35, ease);
        swordGlintOpacity = p * 0.55;
      } else if (t < 0.88) {
        // Slash 1: wide horizontal cleave right-to-left
        const p = (t - 0.60) / 0.28;
        const swing = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(-0.18, 0.28, swing);
        torsoRotY = THREE.MathUtils.lerp(-0.58, 0.68, swing);
        rightArmX = -1.28;
        rightArmY = THREE.MathUtils.lerp(-0.95, 1.05, swing);
        rightArmZ = -1.05;
        swordX = 1.05;
        swordZ = 0.35;
        swordGlintOpacity = 0.85;
      } else if (t < 1.16) {
        // Brief coil on left side
        const p = (t - 0.88) / 0.28;
        torsoRotX = THREE.MathUtils.lerp(0.28, -0.12, p);
        torsoRotY = THREE.MathUtils.lerp(0.68, 0.82, p);
        rightArmX = -0.85;
        rightArmY = 1.12;
        rightArmZ = THREE.MathUtils.lerp(-1.05, 0.85, p);
        swordX = 0.65;
        swordGlintOpacity = 0.5;
      } else {
        // Slash 2: heavy reverse cleave left-to-right
        const p = Math.min(1, (t - 1.16) / 0.28);
        const swing = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(-0.12, 0.32, swing);
        torsoRotY = THREE.MathUtils.lerp(0.82, -0.75, swing);
        rightArmX = -1.32;
        rightArmY = THREE.MathUtils.lerp(1.12, -1.02, swing);
        rightArmZ = 0.92;
        swordX = 1.1;
        swordZ = -0.32;
        swordGlintOpacity = 0.92;
      }
    } else if (k.state === 'homing_orb') {
      if (t < 0.72) {
        const p = t / 0.72;
        torsoRotX = THREE.MathUtils.lerp(0.08, -0.14, p);
        torsoRotY = THREE.MathUtils.lerp(0, 0.3, p);
        leftArmX = THREE.MathUtils.lerp(0.1, -1.55, p);
        leftArmZ = THREE.MathUtils.lerp(0.22, 0.1, p);
        orbChargeOpacity = 0.35 + p * 0.6;
        orbChargeScale = 0.55 + p * 0.75 + Math.sin(t * 28) * 0.1;
      } else {
        const p = Math.min(1, (t - 0.72) / 0.2);
        torsoRotX = 0.16;
        leftArmX = THREE.MathUtils.lerp(-1.55, -0.9, p);
        orbChargeOpacity = Math.max(0, 0.65 * (1 - p));
        orbChargeScale = 1.3;
      }
    } else if (k.state === 'abyss_aoe') {
      if (t < 1.05) {
        // Spiraling inward bright violet charge
        const p = t / 1.05;
        torsoRotX = THREE.MathUtils.lerp(0.1, 0.34, p);
        torsoRotY = Math.sin(t * 14) * 0.15;
        headRotX = 0.3;
        leftArmX = -0.9;
        leftArmY = 0.7;
        leftArmZ = -0.4;
        rightArmX = -0.9;
        rightArmY = -0.7;
        rightArmZ = 0.4;
        aoeCoreOpacity = 0.25 + p * 0.75;
        aoeCoreScale = 1.4 - p * 0.75 + Math.sin(t * 32) * 0.12;
      } else {
        // Burst outward
        const p = Math.min(1, (t - 1.05) / 0.19);
        torsoRotX = THREE.MathUtils.lerp(0.34, -0.28, p);
        leftArmX = -0.6;
        leftArmZ = 1.25;
        rightArmX = -0.6;
        rightArmZ = -1.25;
        aoeCoreOpacity = Math.max(0, 0.9 * (1 - p));
        aoeCoreScale = 1.0 + p * 2.8;
      }
    } else if (k.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, k.recoverDuration));
      torsoRotX = THREE.MathUtils.lerp(0.24, 0.08, p);
      rightArmX = THREE.MathUtils.lerp(-0.8, -0.35, p);
    }

    const isAttacking =
      k.state === 'spectral_combo' || k.state === 'homing_orb' || k.state === 'abyss_aoe';
    const blend = isAttacking ? Math.min(1, dt * 28) : Math.min(1, dt * 10);

    rig.torsoGroup.rotation.x = THREE.MathUtils.lerp(rig.torsoGroup.rotation.x, torsoRotX, blend);
    rig.torsoGroup.rotation.y = THREE.MathUtils.lerp(rig.torsoGroup.rotation.y, torsoRotY, blend);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, headRotX, blend);

    rig.leftArmPivot.rotation.set(
      THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, leftArmX, blend),
      THREE.MathUtils.lerp(rig.leftArmPivot.rotation.y, leftArmY, blend),
      THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, leftArmZ, blend)
    );
    rig.rightArmPivot.rotation.set(
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.x, rightArmX, blend),
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.y, rightArmY, blend),
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.z, rightArmZ, blend)
    );
    rig.swordPivot.rotation.set(
      THREE.MathUtils.lerp(rig.swordPivot.rotation.x, swordX, blend),
      0,
      THREE.MathUtils.lerp(rig.swordPivot.rotation.z, swordZ, blend)
    );

    // Subtle wraith sway on tattered robe strips
    for (let i = 0; i < rig.robeStrips.length; i++) {
      rig.robeStrips[i].rotation.x =
        0.16 + Math.sin(this.elapsed * 2.8 + k.floatPhase + i * 1.1) * 0.1;
    }

    rig.swordGlintMesh.visible = swordGlintOpacity > 0.02;
    rig.swordGlintMat.opacity = swordGlintOpacity * k.opacity;

    rig.orbChargeMesh.visible = orbChargeOpacity > 0.02;
    rig.orbChargeMat.opacity = orbChargeOpacity * k.opacity;
    rig.orbChargeMesh.scale.setScalar(orbChargeScale);

    rig.aoeCoreMesh.visible = aoeCoreOpacity > 0.02;
    rig.aoeCoreMat.opacity = aoeCoreOpacity * k.opacity;
    rig.aoeCoreMesh.scale.setScalar(aoeCoreScale);
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.shockwaveMesh.mesh);
    this.shockwaveMesh.mesh.geometry.dispose();
    this.shockwaveMesh.mat.dispose();

    for (const orb of this.orbs) {
      scene.remove(orb.group);
      for (const geo of orb.geometries) {
        geo.dispose();
      }
      for (const mat of orb.materials) {
        mat.dispose();
      }
    }

    for (const k of this.kings) {
      for (const geo of k.rig.allGeometries) {
        geo.dispose();
      }
      for (const mat of k.rig.allMaterials) {
        mat.dispose();
      }
    }
  }
}
