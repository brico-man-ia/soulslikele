import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossHealthBar, BossTarget, IBoss } from '../types';

type UnitId = 'ornstein' | 'smough';

type OrnsteinAttack =
  | 'lightning_dash'
  | 'spear_combo'
  | 'lightning_bolt'
  | 'lightning_butt_slam';

type SmoughAttack = 'overhead_smash' | 'hammer_charge' | 'butt_slam';

type UnitState =
  | 'chase'
  | OrnsteinAttack
  | SmoughAttack
  | 'recover'
  | 'dead';

interface OrnsteinRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  plumeSegments: THREE.Group[];
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  spearPivot: THREE.Group;
  spearTipAnchor: THREE.Object3D;
  glintMesh: THREE.Mesh;
  glintMat: THREE.MeshBasicMaterial;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  eyeMat: THREE.MeshStandardMaterial;
  armorMaterials: THREE.MeshStandardMaterial[];
  allMaterials: THREE.Material[];
  allGeometries: THREE.BufferGeometry[];
}

interface SmoughRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  hammerPivot: THREE.Group;
  hammerHeadAnchor: THREE.Object3D;
  glintMesh: THREE.Mesh;
  glintMat: THREE.MeshBasicMaterial;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  eyeMat: THREE.MeshStandardMaterial;
  armorMaterials: THREE.MeshStandardMaterial[];
  allMaterials: THREE.Material[];
  allGeometries: THREE.BufferGeometry[];
}

interface BossUnitBase {
  id: UnitId;
  maxHp: number;
  hp: number;
  baseRadius: number;
  radius: number;
  scale: number;
  lockOnHeight: number;
  isAlive: boolean;
  isSuper: boolean;
  state: UnitState;
  stateTimer: number;
  recoverDuration: number;
  chaseMinTimer: number;
  rotationY: number;
  walkCycle: number;
  hitFlashTimer: number;
  superSparkTimer: number;
  event1Fired: boolean;
  event2Fired: boolean;
  event3Fired: boolean;
  leapStartPos: THREE.Vector3;
  leapTargetPos: THREE.Vector3;
  activeHitbox: AttackHitbox;
}

interface OrnsteinUnit extends BossUnitBase {
  id: 'ornstein';
  rig: OrnsteinRig;
  lastAttack: OrnsteinAttack | null;
  boltCooldown: number;
  slamCooldown: number;
}

interface SmoughUnit extends BossUnitBase {
  id: 'smough';
  rig: SmoughRig;
  lastAttack: SmoughAttack | null;
  buttSlamCooldown: number;
  chargeSparkTimer: number;
}

interface ShockwaveFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  timer: number;
  duration: number;
  maxRadius: number;
}

interface LightningBoltFX {
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  active: boolean;
  timer: number;
  maxLifetime: number;
  velocity: THREE.Vector3;
  hitbox: AttackHitbox;
}

const ORNSTEIN_MAX_HP = 480;
const SMOUGH_MAX_HP = 560;
const SUPER_ORNSTEIN_MAX_HP = 920;
const SUPER_SMOUGH_MAX_HP = 1050;
const SUPER_SCALE = 1.25;
const DUO_RECOVERY_BONUS = 0.35;

const ORNSTEIN_SPAWN = new THREE.Vector3(-4.5, 0, -9);
const SMOUGH_SPAWN = new THREE.Vector3(4.5, 0, -10.5);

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

export class OrnsteinAndSmough implements IBoss {
  public readonly id = 'ornstein_smough' as const;
  public readonly name = 'Ornstein y Smough';
  public readonly arenaTheme = 'anor_londo' as const;
  public readonly group: THREE.Group;
  public readonly maxHp = ORNSTEIN_MAX_HP + SMOUGH_MAX_HP;

  public hp = ORNSTEIN_MAX_HP + SMOUGH_MAX_HP;
  public phase: 1 | 2 = 1;
  public isDead = false;

  private hitIdCounter = 1;
  private absorptionFxPending: UnitId | null = null;
  private elapsed = 0;

  private ornstein: OrnsteinUnit;
  private smough: SmoughUnit;
  private shockwaveMesh: ShockwaveFX;
  private lightningBolt: LightningBoltFX;

  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpSparkPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();

    const ornsteinRig = this.buildOrnsteinRig();
    const smoughRig = this.buildSmoughRig();

    this.ornstein = {
      id: 'ornstein',
      maxHp: ORNSTEIN_MAX_HP,
      hp: ORNSTEIN_MAX_HP,
      baseRadius: 0.95,
      radius: 0.95,
      scale: 1,
      lockOnHeight: 2.1,
      isAlive: true,
      isSuper: false,
      state: 'chase',
      stateTimer: 0,
      recoverDuration: 0.85,
      chaseMinTimer: 0.35,
      rotationY: 0,
      walkCycle: 0,
      hitFlashTimer: 0,
      superSparkTimer: 0,
      event1Fired: false,
      event2Fired: false,
      event3Fired: false,
      leapStartPos: new THREE.Vector3(),
      leapTargetPos: new THREE.Vector3(),
      activeHitbox: this.createEmptyHitbox(),
      rig: ornsteinRig,
      lastAttack: null,
      boltCooldown: 2.2,
      slamCooldown: 4.0,
    };

    this.smough = {
      id: 'smough',
      maxHp: SMOUGH_MAX_HP,
      hp: SMOUGH_MAX_HP,
      baseRadius: 1.35,
      radius: 1.35,
      scale: 1,
      lockOnHeight: 2.6,
      isAlive: true,
      isSuper: false,
      state: 'chase',
      stateTimer: 0,
      recoverDuration: 1.05,
      chaseMinTimer: 0.9,
      rotationY: 0,
      walkCycle: 0,
      hitFlashTimer: 0,
      superSparkTimer: 0,
      event1Fired: false,
      event2Fired: false,
      event3Fired: false,
      leapStartPos: new THREE.Vector3(),
      leapTargetPos: new THREE.Vector3(),
      activeHitbox: this.createEmptyHitbox(),
      rig: smoughRig,
      lastAttack: null,
      buttSlamCooldown: 4.5,
      chargeSparkTimer: 0,
    };

    this.group.add(this.ornstein.rig.root);
    this.group.add(this.smough.rig.root);

    // World-space golden lightning shockwave ring mesh
    const shockGeo = new THREE.RingGeometry(0.55, 1.0, 32);
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const shockMesh = new THREE.Mesh(shockGeo, shockMat);
    shockMesh.rotation.x = -Math.PI / 2;
    shockMesh.visible = false;
    scene.add(shockMesh);

    this.shockwaveMesh = {
      mesh: shockMesh,
      mat: shockMat,
      active: false,
      timer: 0,
      duration: 0.48,
      maxRadius: 4.2,
    };

    // World-space Lightning Spear projectile for Ornstein's ranged attack
    this.lightningBolt = this.buildLightningBoltFX(scene);

    scene.add(this.group);
    this.reset();
  }

  private createEmptyHitbox(): AttackHitbox {
    return {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.0,
      damage: 0,
      staminaDamage: 0,
      knockback: 0,
      isShockwave: false,
      hitId: 0,
    };
  }

  private buildLightningBoltFX(scene: THREE.Scene): LightningBoltFX {
    const group = new THREE.Group();
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfff4b0,
      transparent: true,
      opacity: 0.96,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    materials.push(coreMat, glowMat);

    // Core spear shaft oriented along +Z
    const shaftGeo = new THREE.CylinderGeometry(0.055, 0.08, 2.2, 6);
    shaftGeo.rotateX(Math.PI / 2);
    geometries.push(shaftGeo);
    const shaft = new THREE.Mesh(shaftGeo, coreMat);
    group.add(shaft);

    const tipGeo = new THREE.ConeGeometry(0.16, 0.65, 6);
    tipGeo.rotateX(Math.PI / 2);
    geometries.push(tipGeo);
    const tip = new THREE.Mesh(tipGeo, coreMat);
    tip.position.z = 1.35;
    group.add(tip);

    // Jagged lightning aura around bolt
    const auraGeo = new THREE.CylinderGeometry(0.18, 0.24, 2.5, 6);
    auraGeo.rotateX(Math.PI / 2);
    geometries.push(auraGeo);
    const aura = new THREE.Mesh(auraGeo, glowMat);
    group.add(aura);

    const finGeo = new THREE.BoxGeometry(0.55, 0.05, 0.55);
    geometries.push(finGeo);
    const finA = new THREE.Mesh(finGeo, glowMat);
    finA.position.z = 0.7;
    finA.rotation.z = Math.PI / 4;
    group.add(finA);

    const finB = new THREE.Mesh(finGeo, glowMat);
    finB.position.z = -0.3;
    finB.rotation.z = -Math.PI / 4;
    group.add(finB);

    group.visible = false;
    scene.add(group);

    return {
      group,
      geometries,
      materials,
      active: false,
      timer: 0,
      maxLifetime: 1.8,
      velocity: new THREE.Vector3(),
      hitbox: this.createEmptyHitbox(),
    };
  }

  private buildOrnsteinRig(): OrnsteinRig {
    const allMaterials: THREE.Material[] = [];
    const allGeometries: THREE.BufferGeometry[] = [];
    const armorMaterials: THREE.MeshStandardMaterial[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      allGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T, isArmor = false): T => {
      allMaterials.push(m);
      if (isArmor && m instanceof THREE.MeshStandardMaterial) {
        armorMaterials.push(m);
      }
      return m;
    };

    const goldArmorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd4a843,
        roughness: 0.34,
        metalness: 0.72,
      }),
      true
    );
    const darkGoldMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x997024,
        roughness: 0.44,
        metalness: 0.65,
      }),
      true
    );
    const underMailMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x26201a,
        roughness: 0.75,
        metalness: 0.3,
      }),
      true
    );
    const crimsonPlumeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb81d24,
        roughness: 0.65,
        metalness: 0.08,
      }),
      true
    );
    const ivoryMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dac0,
        roughness: 0.45,
        metalness: 0.25,
      }),
      true
    );
    const eyeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe680,
        emissive: 0xffc830,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      })
    );
    const spearShaftMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c4218,
        roughness: 0.5,
        metalness: 0.55,
      }),
      true
    );

    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    // Torso & sleek lion-knight armor (~3.2 units tall overall)
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 1.5, 0);
    bodyPivot.add(torsoGroup);

    const waist = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.27, 0.32, 0.42, 7)),
      underMailMat
    );
    waist.position.y = 0.04;
    waist.castShadow = true;
    torsoGroup.add(waist);

    // Golden waist tassets
    const tassetGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.48, 0.12));
    const frontTasset = new THREE.Mesh(tassetGeo, darkGoldMat);
    frontTasset.position.set(0, -0.14, 0.24);
    frontTasset.rotation.x = -0.15;
    frontTasset.castShadow = true;
    torsoGroup.add(frontTasset);

    const sideTassetGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.5, 0.36));
    for (const side of [-1, 1]) {
      const sideTasset = new THREE.Mesh(sideTassetGeo, goldArmorMat);
      sideTasset.position.set(side * 0.33, -0.14, 0);
      sideTasset.rotation.z = side * -0.18;
      sideTasset.castShadow = true;
      torsoGroup.add(sideTasset);
    }

    const chest = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.42, 0.28, 0.72, 7)),
      goldArmorMat
    );
    chest.position.y = 0.52;
    chest.castShadow = true;
    torsoGroup.add(chest);

    const breastplate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.56, 0.5, 0.34)),
      goldArmorMat
    );
    breastplate.position.set(0, 0.56, 0.14);
    breastplate.rotation.x = -0.08;
    breastplate.castShadow = true;
    torsoGroup.add(breastplate);

    // Chest lion emblem ridge
    const chestCrest = new THREE.Mesh(
      trackGeo(new THREE.OctahedronGeometry(0.16, 0)),
      ivoryMat
    );
    chestCrest.position.set(0, 0.62, 0.33);
    chestCrest.scale.set(1.0, 1.2, 0.55);
    torsoGroup.add(chestCrest);

    // Sleek shoulder pauldrons
    const pauldronGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.28, 0.46));
    const pauldronFinGeo = trackGeo(new THREE.ConeGeometry(0.14, 0.38, 4));
    for (const side of [-1, 1]) {
      const pauldron = new THREE.Mesh(pauldronGeo, goldArmorMat);
      pauldron.position.set(side * 0.52, 0.84, 0);
      pauldron.rotation.z = side * -0.28;
      pauldron.castShadow = true;
      torsoGroup.add(pauldron);

      const wingFin = new THREE.Mesh(pauldronFinGeo, darkGoldMat);
      wingFin.position.set(side * 0.62, 1.0, -0.06);
      wingFin.rotation.z = side * -0.65;
      wingFin.rotation.x = -0.3;
      wingFin.castShadow = true;
      torsoGroup.add(wingFin);
    }

    // Lion-crested helmet + iconic crimson plume
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.02, 0.04);
    torsoGroup.add(headGroup);

    const neck = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.15, 0.18, 0.2, 6)),
      underMailMat
    );
    neck.position.y = 0.04;
    headGroup.add(neck);

    const helm = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.36, 0.42, 0.44)),
      goldArmorMat
    );
    helm.position.set(0, 0.3, 0.02);
    helm.castShadow = true;
    headGroup.add(helm);

    // Lion snout / visor projection
    const snout = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.2, 0.34, 5)),
      goldArmorMat
    );
    snout.rotation.x = Math.PI / 2;
    snout.position.set(0, 0.25, 0.3);
    snout.castShadow = true;
    headGroup.add(snout);

    // Lion helm ears & mane ridge
    const earGeo = trackGeo(new THREE.ConeGeometry(0.08, 0.24, 4));
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, darkGoldMat);
      ear.position.set(side * 0.17, 0.54, -0.02);
      ear.rotation.z = side * -0.35;
      ear.rotation.x = -0.2;
      headGroup.add(ear);
    }

    const visorSlit = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.24, 0.05, 0.08)),
      eyeMat
    );
    visorSlit.position.set(0, 0.32, 0.23);
    headGroup.add(visorSlit);

    // Articulated flowing crimson plume (3 segments)
    const plumeSegments: THREE.Group[] = [];
    let plumeParent: THREE.Group = headGroup;
    const plumeSegSizes: Array<[number, number, number, number, number]> = [
      [0.14, 0.26, 0.46, 0.56, -0.14],
      [0.12, 0.22, 0.48, -0.08, -0.44],
      [0.09, 0.16, 0.46, -0.1, -0.42],
    ];
    for (let i = 0; i < plumeSegSizes.length; i++) {
      const [w, h, l, py, pz] = plumeSegSizes[i];
      const segPivot = new THREE.Group();
      segPivot.position.set(0, py, pz);
      if (i === 0) segPivot.rotation.x = -0.28;
      else segPivot.rotation.x = -0.35;
      plumeParent.add(segPivot);

      const segMesh = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w, h, l)),
        crimsonPlumeMat
      );
      segMesh.position.set(0, 0, -l * 0.42);
      segMesh.castShadow = true;
      segPivot.add(segMesh);

      plumeSegments.push(segPivot);
      plumeParent = segPivot;
    }

    // Arms & Dragonslayer Spear
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.5, 0.78, 0);
    torsoGroup.add(leftArmPivot);

    const armUpperGeo = trackGeo(new THREE.CylinderGeometry(0.12, 0.1, 0.54, 6));
    const armLowerGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.085, 0.54, 6));

    const lUpper = new THREE.Mesh(armUpperGeo, goldArmorMat);
    lUpper.position.y = -0.26;
    lUpper.castShadow = true;
    leftArmPivot.add(lUpper);

    const lLower = new THREE.Mesh(armLowerGeo, darkGoldMat);
    lLower.position.set(0, -0.68, 0.12);
    lLower.rotation.x = -0.4;
    lLower.castShadow = true;
    leftArmPivot.add(lLower);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.5, 0.78, 0);
    torsoGroup.add(rightArmPivot);

    const rUpper = new THREE.Mesh(armUpperGeo, goldArmorMat);
    rUpper.position.y = -0.26;
    rUpper.castShadow = true;
    rightArmPivot.add(rUpper);

    const rLower = new THREE.Mesh(armLowerGeo, darkGoldMat);
    rLower.position.set(0, -0.68, 0.14);
    rLower.rotation.x = -0.45;
    rLower.castShadow = true;
    rightArmPivot.add(rLower);

    // Dragonslayer Spear held in right hand
    const spearPivot = new THREE.Group();
    spearPivot.position.set(0, -0.88, 0.25);
    rightArmPivot.add(spearPivot);

    const spearShaft = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.045, 0.05, 3.6, 6)),
      spearShaftMat
    );
    spearShaft.rotation.x = Math.PI / 2;
    spearShaft.position.z = 0.75;
    spearShaft.castShadow = true;
    spearPivot.add(spearShaft);

    // Ornate crossguard prongs
    const spearGuard = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.46, 0.08, 0.14)),
      goldArmorMat
    );
    spearGuard.position.z = 2.42;
    spearGuard.castShadow = true;
    spearPivot.add(spearGuard);

    for (const side of [-1, 1]) {
      const prong = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(0.06, 0.34, 4)),
        goldArmorMat
      );
      prong.rotation.x = Math.PI / 2;
      prong.rotation.z = side * -0.45;
      prong.position.set(side * 0.2, 0, 2.55);
      spearPivot.add(prong);
    }

    // Long golden spearhead
    const spearBlade = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.11, 1.05, 4)),
      goldArmorMat
    );
    spearBlade.rotation.x = Math.PI / 2;
    spearBlade.scale.set(0.7, 1.0, 1.45);
    spearBlade.position.z = 2.98;
    spearBlade.castShadow = true;
    spearPivot.add(spearBlade);

    // Tip anchor + lightning glint
    const spearTipAnchor = new THREE.Object3D();
    spearTipAnchor.position.set(0, 0, 3.35);
    spearPivot.add(spearTipAnchor);

    const glintMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffe066,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const glintMesh = new THREE.Mesh(
      trackGeo(new THREE.OctahedronGeometry(0.36, 0)),
      glintMat
    );
    glintMesh.position.set(0, 0, 2.98);
    glintMesh.scale.set(0.8, 0.8, 1.8);
    glintMesh.visible = false;
    spearPivot.add(glintMesh);

    // Sleek armored legs
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.22, 1.38, 0);
    bodyPivot.add(leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.22, 1.38, 0);
    bodyPivot.add(rightLegPivot);

    const thighGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.12, 0.68, 6));
    const shinGeo = trackGeo(new THREE.CylinderGeometry(0.12, 0.095, 0.68, 6));
    const footGeo = trackGeo(new THREE.BoxGeometry(0.2, 0.12, 0.38));

    for (const pivot of [leftLegPivot, rightLegPivot]) {
      const thigh = new THREE.Mesh(thighGeo, underMailMat);
      thigh.position.y = -0.34;
      thigh.castShadow = true;
      pivot.add(thigh);

      const shin = new THREE.Mesh(shinGeo, goldArmorMat);
      shin.position.y = -0.98;
      shin.castShadow = true;
      pivot.add(shin);

      const foot = new THREE.Mesh(footGeo, darkGoldMat);
      foot.position.set(0, -1.32, 0.09);
      foot.castShadow = true;
      pivot.add(foot);
    }

    return {
      root,
      bodyPivot,
      torsoGroup,
      headGroup,
      plumeSegments,
      leftArmPivot,
      rightArmPivot,
      spearPivot,
      spearTipAnchor,
      glintMesh,
      glintMat,
      leftLegPivot,
      rightLegPivot,
      eyeMat,
      armorMaterials,
      allMaterials,
      allGeometries,
    };
  }

  private buildSmoughRig(): SmoughRig {
    const allMaterials: THREE.Material[] = [];
    const allGeometries: THREE.BufferGeometry[] = [];
    const armorMaterials: THREE.MeshStandardMaterial[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      allGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T, isArmor = false): T => {
      allMaterials.push(m);
      if (isArmor && m instanceof THREE.MeshStandardMaterial) {
        armorMaterials.push(m);
      }
      return m;
    };

    const goldMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xcfa349,
        roughness: 0.36,
        metalness: 0.72,
      }),
      true
    );
    const bronzeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8f6722,
        roughness: 0.48,
        metalness: 0.62,
      }),
      true
    );
    const darkJointMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2d241c,
        roughness: 0.78,
        metalness: 0.25,
      }),
      true
    );
    const grinMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x453112,
        roughness: 0.6,
        metalness: 0.4,
      }),
      true
    );
    const eyeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd666,
        emissive: 0xff9911,
        emissiveIntensity: 1.8,
        roughness: 0.25,
      })
    );

    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    // Massive rotund torso (~4.6 units tall overall)
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 1.55, 0);
    bodyPivot.add(torsoGroup);

    // Huge rotund belly / barrel torso
    const belly = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(1.08, 1)),
      goldMat
    );
    belly.position.set(0, 0.72, 0.14);
    belly.scale.set(1.08, 1.05, 0.96);
    belly.castShadow = true;
    torsoGroup.add(belly);

    // Sculpted bronze belt & chest ribs
    const belt = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.05, 1.02, 0.26, 10)),
      bronzeMat
    );
    belt.position.set(0, 0.18, 0.1);
    belt.castShadow = true;
    torsoGroup.add(belt);

    const chestPlate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.75, 0.9, 1.1)),
      goldMat
    );
    chestPlate.position.set(0, 1.45, 0.05);
    chestPlate.castShadow = true;
    torsoGroup.add(chestPlate);

    // Massive pectoral plates (Smough's iconic sculpted armor)
    const pecGeo = trackGeo(new THREE.DodecahedronGeometry(0.46, 0));
    for (const side of [-1, 1]) {
      const pec = new THREE.Mesh(pecGeo, bronzeMat);
      pec.position.set(side * 0.44, 1.48, 0.56);
      pec.scale.set(1.0, 0.85, 0.55);
      pec.castShadow = true;
      torsoGroup.add(pec);
    }

    // Thick neck collar sitting high on his broad shoulders
    const collar = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.68, 0.88, 0.45, 10)),
      bronzeMat
    );
    collar.position.set(0, 2.02, 0.05);
    collar.castShadow = true;
    torsoGroup.add(collar);

    // Huge broad shoulders
    const shoulderGeo = trackGeo(new THREE.DodecahedronGeometry(0.56, 0));
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(shoulderGeo, goldMat);
      shoulder.position.set(side * 1.12, 1.78, 0);
      shoulder.scale.set(1.05, 0.95, 1.0);
      shoulder.castShadow = true;
      torsoGroup.add(shoulder);
    }

    // Broad smiling-mask helmet
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 2.24, 0.1);
    torsoGroup.add(headGroup);

    const maskHead = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.52, 1)),
      goldMat
    );
    maskHead.position.set(0, 0.34, 0);
    maskHead.scale.set(1.08, 1.0, 0.94);
    maskHead.castShadow = true;
    headGroup.add(maskHead);

    // Crowned finial on top of helmet (~4.6 total height)
    const finial = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.18, 0.42, 6)),
      bronzeMat
    );
    finial.position.set(0, 0.94, 0);
    finial.castShadow = true;
    headGroup.add(finial);

    // Broad grinning mask face & cheek puffs
    const cheekGeo = trackGeo(new THREE.SphereGeometry(0.22, 6, 6));
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(cheekGeo, goldMat);
      cheek.position.set(side * 0.28, 0.28, 0.36);
      headGroup.add(cheek);
    }

    // Wide carved smiling mouth bar
    const smileBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.52, 0.12, 0.14)),
      grinMat
    );
    smileBar.position.set(0, 0.18, 0.45);
    headGroup.add(smileBar);

    const smileCornerGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.12, 0.12));
    for (const side of [-1, 1]) {
      const corner = new THREE.Mesh(smileCornerGeo, grinMat);
      corner.position.set(side * 0.27, 0.24, 0.42);
      corner.rotation.z = side * 0.45;
      headGroup.add(corner);
    }

    // Narrow eye slits below Smough's brow (note: real armor sees out the neck!)
    const eyeSlitGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.045, 0.08));
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeSlitGeo, eyeMat);
      eye.position.set(side * 0.18, 0.42, 0.45);
      eye.rotation.z = side * -0.18;
      headGroup.add(eye);
    }

    // Massive arms
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-1.16, 1.72, 0);
    torsoGroup.add(leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(1.16, 1.72, 0);
    torsoGroup.add(rightArmPivot);

    const smoughArmUpperGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.26, 0.85, 7));
    const smoughArmLowerGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.23, 0.82, 7));

    for (const pivot of [leftArmPivot, rightArmPivot]) {
      const upper = new THREE.Mesh(smoughArmUpperGeo, goldMat);
      upper.position.y = -0.42;
      upper.castShadow = true;
      pivot.add(upper);

      const lower = new THREE.Mesh(smoughArmLowerGeo, bronzeMat);
      lower.position.set(0, -1.04, 0.16);
      lower.rotation.x = -0.35;
      lower.castShadow = true;
      pivot.add(lower);
    }

    // Colossal Golden Smough's Hammer
    const hammerPivot = new THREE.Group();
    hammerPivot.position.set(0, -1.35, 0.34);
    rightArmPivot.add(hammerPivot);

    const haft = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 3.2, 7)),
      darkJointMat
    );
    haft.rotation.x = Math.PI / 2;
    haft.position.z = 1.05;
    haft.castShadow = true;
    hammerPivot.add(haft);

    const collarRing = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.22, 0.18, 0.32, 8)),
      bronzeMat
    );
    collarRing.rotation.x = Math.PI / 2;
    collarRing.position.z = 2.22;
    hammerPivot.add(collarRing);

    // Enormous hexagonal maul head
    const hammerHead = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.68, 0.68, 1.48, 8)),
      goldMat
    );
    hammerHead.rotation.z = Math.PI / 2;
    hammerHead.position.z = 2.82;
    hammerHead.castShadow = true;
    hammerPivot.add(hammerHead);

    // Hammer striking face caps & central band
    const capGeo = trackGeo(new THREE.CylinderGeometry(0.74, 0.68, 0.22, 8));
    for (const side of [-1, 1]) {
      const cap = new THREE.Mesh(capGeo, bronzeMat);
      cap.rotation.z = side * (Math.PI / 2);
      cap.position.set(side * 0.72, 0, 2.82);
      cap.castShadow = true;
      hammerPivot.add(cap);
    }

    const hammerHeadAnchor = new THREE.Object3D();
    hammerHeadAnchor.position.set(0, 0, 2.82);
    hammerPivot.add(hammerHeadAnchor);

    const glintMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffe066,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const glintMesh = new THREE.Mesh(
      trackGeo(new THREE.DodecahedronGeometry(0.95, 0)),
      glintMat
    );
    glintMesh.position.set(0, 0, 2.82);
    glintMesh.scale.set(1.55, 1.0, 1.0);
    glintMesh.visible = false;
    hammerPivot.add(glintMesh);

    // Thick pillar-like legs
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.5, 1.5, 0);
    bodyPivot.add(leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.5, 1.5, 0);
    bodyPivot.add(rightLegPivot);

    const thighGeo = trackGeo(new THREE.CylinderGeometry(0.36, 0.3, 0.76, 7));
    const shinGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.26, 0.72, 7));
    const footGeo = trackGeo(new THREE.BoxGeometry(0.48, 0.22, 0.66));

    for (const pivot of [leftLegPivot, rightLegPivot]) {
      const thigh = new THREE.Mesh(thighGeo, goldMat);
      thigh.position.y = -0.38;
      thigh.castShadow = true;
      pivot.add(thigh);

      const shin = new THREE.Mesh(shinGeo, bronzeMat);
      shin.position.y = -1.04;
      shin.castShadow = true;
      pivot.add(shin);

      const foot = new THREE.Mesh(footGeo, darkJointMat);
      foot.position.set(0, -1.39, 0.12);
      foot.castShadow = true;
      pivot.add(foot);
    }

    return {
      root,
      bodyPivot,
      torsoGroup,
      headGroup,
      leftArmPivot,
      rightArmPivot,
      hammerPivot,
      hammerHeadAnchor,
      glintMesh,
      glintMat,
      leftLegPivot,
      rightLegPivot,
      eyeMat,
      armorMaterials,
      allMaterials,
      allGeometries,
    };
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.phase = 1;
    this.isDead = false;
    this.absorptionFxPending = null;
    this.elapsed = 0;

    this.resetOrnstein();
    this.resetSmough();

    this.shockwaveMesh.active = false;
    this.shockwaveMesh.mesh.visible = false;
    this.shockwaveMesh.mat.opacity = 0;

    this.lightningBolt.active = false;
    this.lightningBolt.group.visible = false;
    this.lightningBolt.hitbox.active = false;

    this.group.updateMatrixWorld(true);
  }

  private resetOrnstein(): void {
    const o = this.ornstein;
    o.maxHp = ORNSTEIN_MAX_HP;
    o.hp = o.maxHp;
    o.scale = 1;
    o.radius = o.baseRadius;
    o.isAlive = true;
    o.isSuper = false;
    o.state = 'chase';
    o.stateTimer = 0;
    o.recoverDuration = 0.85;
    o.chaseMinTimer = 0.35;
    o.rotationY = 0;
    o.walkCycle = 0;
    o.hitFlashTimer = 0;
    o.superSparkTimer = 0;
    o.event1Fired = false;
    o.event2Fired = false;
    o.event3Fired = false;
    o.lastAttack = null;
    o.boltCooldown = 2.0;
    o.slamCooldown = 3.5;
    o.activeHitbox.active = false;
    o.activeHitbox.hitId = 0;
    o.activeHitbox.isShockwave = false;

    const rig = o.rig;
    rig.root.visible = true;
    rig.root.scale.setScalar(1);
    rig.root.position.copy(ORNSTEIN_SPAWN);
    rig.root.rotation.set(0, 0, 0);
    rig.bodyPivot.position.set(0, 0, 0);
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.torsoGroup.rotation.set(0, 0, 0);
    rig.headGroup.rotation.set(0, 0, 0);
    rig.leftArmPivot.rotation.set(0, 0, 0);
    rig.rightArmPivot.rotation.set(0, 0, 0);
    rig.spearPivot.rotation.set(0, 0, 0);
    rig.leftLegPivot.rotation.set(0, 0, 0);
    rig.rightLegPivot.rotation.set(0, 0, 0);
    rig.glintMesh.visible = false;
    rig.glintMat.opacity = 0;
    rig.eyeMat.emissiveIntensity = 2.2;
    this.restoreMaterialsOpaque(rig.armorMaterials);
  }

  private resetSmough(): void {
    const s = this.smough;
    s.maxHp = SMOUGH_MAX_HP;
    s.hp = s.maxHp;
    s.scale = 1;
    s.radius = s.baseRadius;
    s.isAlive = true;
    s.isSuper = false;
    s.state = 'chase';
    s.stateTimer = 0;
    s.recoverDuration = 1.05;
    s.chaseMinTimer = 0.95;
    s.rotationY = 0;
    s.walkCycle = 0;
    s.hitFlashTimer = 0;
    s.superSparkTimer = 0;
    s.event1Fired = false;
    s.event2Fired = false;
    s.event3Fired = false;
    s.lastAttack = null;
    s.buttSlamCooldown = 4.5;
    s.chargeSparkTimer = 0;
    s.activeHitbox.active = false;
    s.activeHitbox.hitId = 0;
    s.activeHitbox.isShockwave = false;

    const rig = s.rig;
    rig.root.visible = true;
    rig.root.scale.setScalar(1);
    rig.root.position.copy(SMOUGH_SPAWN);
    rig.root.rotation.set(0, 0, 0);
    rig.bodyPivot.position.set(0, 0, 0);
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.torsoGroup.rotation.set(0, 0, 0);
    rig.headGroup.rotation.set(0, 0, 0);
    rig.leftArmPivot.rotation.set(0, 0, 0);
    rig.rightArmPivot.rotation.set(0, 0, 0);
    rig.hammerPivot.rotation.set(0, 0, 0);
    rig.leftLegPivot.rotation.set(0, 0, 0);
    rig.rightLegPivot.rotation.set(0, 0, 0);
    rig.glintMesh.visible = false;
    rig.glintMat.opacity = 0;
    rig.eyeMat.emissiveIntensity = 1.8;
    this.restoreMaterialsOpaque(rig.armorMaterials);
  }

  private restoreMaterialsOpaque(materials: THREE.MeshStandardMaterial[]): void {
    for (const mat of materials) {
      if (mat.transparent) {
        mat.transparent = false;
        mat.needsUpdate = true;
      }
      mat.opacity = 1;
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
    }
  }

  public getTargets(): BossTarget[] {
    const targets: BossTarget[] = [];
    for (const unit of [this.ornstein, this.smough]) {
      if (!unit.isAlive) continue;
      const pos = unit.rig.root.position;
      targets.push({
        id: unit.id,
        position: pos.clone(),
        radius: unit.radius,
        lockOnPoint: new THREE.Vector3(
          pos.x,
          pos.y + unit.lockOnHeight * unit.scale,
          pos.z
        ),
        isAlive: true,
      });
    }
    return targets;
  }

  public getActiveHitboxes(): AttackHitbox[] {
    const hitboxes: AttackHitbox[] = [];
    if (this.ornstein.isAlive && this.ornstein.activeHitbox.active) {
      hitboxes.push(this.ornstein.activeHitbox);
    }
    if (this.smough.isAlive && this.smough.activeHitbox.active) {
      hitboxes.push(this.smough.activeHitbox);
    }
    if (this.lightningBolt.active && this.lightningBolt.hitbox.active) {
      hitboxes.push(this.lightningBolt.hitbox);
    }
    return hitboxes;
  }

  public resolveArenaCollision(
    resolveCircle: (pos: THREE.Vector3, radius: number) => void
  ): void {
    // Separate Ornstein & Smough when both are alive and near ground level
    if (this.ornstein.isAlive && this.smough.isAlive) {
      const p1 = this.ornstein.rig.root.position;
      const p2 = this.smough.rig.root.position;
      if (p1.y < 2.2 && p2.y < 2.2) {
        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        const dist = Math.hypot(dx, dz);
        const minDist = this.ornstein.radius + this.smough.radius + 0.4;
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

    if (this.ornstein.isAlive) {
      resolveCircle(this.ornstein.rig.root.position, this.ornstein.radius);
    }
    if (this.smough.isAlive) {
      resolveCircle(this.smough.rig.root.position, this.smough.radius);
    }
  }

  public getHealthBars(): BossHealthBar[] {
    if (this.phase === 1) {
      const bars: BossHealthBar[] = [];
      if (this.ornstein.isAlive) {
        bars.push({
          id: 'ornstein',
          name: 'Ornstein, Asesino de Dragones',
          hp: this.ornstein.hp,
          maxHp: this.ornstein.maxHp,
        });
      }
      if (this.smough.isAlive) {
        bars.push({
          id: 'smough',
          name: 'Smough, el Verdugo',
          hp: this.smough.hp,
          maxHp: this.smough.maxHp,
        });
      }
      return bars;
    }

    // Phase 2: single full individual boss bar for the empowered survivor
    const survivor = this.ornstein.isAlive
      ? this.ornstein
      : this.smough.isAlive
        ? this.smough
        : null;
    if (!survivor) return [];
    return [
      {
        id: survivor.id,
        name:
          survivor.id === 'ornstein'
            ? 'Ornstein, Asesino de Dragones'
            : 'Smough, el Verdugo',
        hp: survivor.hp,
        maxHp: survivor.maxHp,
        enraged: true,
      },
    ];
  }

  public getProgressPercent(): number {
    if (this.isDead) return 100;
    if (this.phase === 1) {
      const oDmg = (this.ornstein.maxHp - this.ornstein.hp) / this.ornstein.maxHp;
      const sDmg = (this.smough.maxHp - this.smough.hp) / this.smough.maxHp;
      return Math.round(Math.max(oDmg, sDmg) * 45);
    }
    const survivor = this.ornstein.isAlive ? this.ornstein : this.smough;
    const p2Dmg = (survivor.maxHp - survivor.hp) / survivor.maxHp;
    return Math.min(99, 45 + Math.round(p2Dmg * 55));
  }

  public takeDamage(amount: number, isHeavy: boolean, targetId?: string): boolean {
    if (this.isDead) return false;

    let target: OrnsteinUnit | SmoughUnit | null = null;
    if (targetId === 'smough' && this.smough.isAlive) {
      target = this.smough;
    } else if (targetId === 'ornstein' && this.ornstein.isAlive) {
      target = this.ornstein;
    } else if (this.ornstein.isAlive) {
      target = this.ornstein;
    } else if (this.smough.isAlive) {
      target = this.smough;
    }

    if (!target) return false;

    target.hp = Math.max(0, target.hp - amount);
    target.hitFlashTimer = isHeavy ? 0.18 : 0.11;

    if (target.hp <= 0) {
      target.hp = 0;
      target.isAlive = false;
      target.state = 'dead';
      target.stateTimer = 0;
      target.activeHitbox.active = false;
      target.rig.glintMesh.visible = false;

      // TRUE PHASE 2 ABSORPTION when the first of the duo falls
      const survivor: OrnsteinUnit | SmoughUnit =
        target.id === 'ornstein' ? this.smough : this.ornstein;
      if (this.phase === 1 && survivor.isAlive) {
        this.activatePhase2Absorption(survivor);
      }
    }

    this.hp = Math.min(
      this.maxHp,
      Math.max(0, this.ornstein.hp) + Math.max(0, this.smough.hp)
    );
    this.isDead = !this.ornstein.isAlive && !this.smough.isAlive;
    return this.isDead;
  }

  private activatePhase2Absorption(survivor: OrnsteinUnit | SmoughUnit): void {
    this.phase = 2;
    survivor.isSuper = true;
    survivor.scale = SUPER_SCALE;
    survivor.radius = survivor.baseRadius * SUPER_SCALE;
    survivor.rig.root.scale.setScalar(SUPER_SCALE);

    // Full individual boss health bar in Phase 2 (just like Dark Souls 1!)
    survivor.maxHp =
      survivor.id === 'ornstein' ? SUPER_ORNSTEIN_MAX_HP : SUPER_SMOUGH_MAX_HP;
    survivor.hp = survivor.maxHp;
    survivor.hitFlashTimer = 0;
    survivor.superSparkTimer = 0;

    // Reset recovery pause slightly so player gets a brief breath during the roar burst
    if (survivor.state === 'chase') {
      survivor.chaseMinTimer = Math.max(survivor.chaseMinTimer, 0.55);
    }

    this.absorptionFxPending = survivor.id;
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

    if (this.absorptionFxPending !== null) {
      const survivor =
        this.absorptionFxPending === 'ornstein' ? this.ornstein : this.smough;
      this.absorptionFxPending = null;
      sound.playBossRoar();
      const burstPos = survivor.rig.root.position.clone();
      burstPos.y += 1.6;
      onParticle?.(burstPos, 0xffe066, 35, 7);
      this.spawnShockwave(survivor.rig.root.position, 4.6, 0.55);
      onShockwave?.(survivor.rig.root.position.clone(), 4.2, 0.9);
    }

    this.updateShockwaveVisual(clampedDt);
    this.updateLightningBolt(clampedDt, onParticle);

    this.updateOrnstein(clampedDt, playerPos, sound, onShockwave, onParticle);
    this.updateSmough(clampedDt, playerPos, sound, onShockwave, onParticle);

    this.group.updateMatrixWorld(true);
  }

  private isPartnerMidAttack(partner: BossUnitBase): boolean {
    return (
      partner.isAlive &&
      partner.state !== 'chase' &&
      partner.state !== 'recover' &&
      partner.state !== 'dead'
    );
  }

  private getRecoveryDuration(baseDuration: number): number {
    const bothAlive = this.ornstein.isAlive && this.smough.isAlive;
    return bothAlive ? baseDuration + DUO_RECOVERY_BONUS : baseDuration;
  }

  // ==================== ORNSTEIN AI & ANIMATION ====================

  private updateOrnstein(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const o = this.ornstein;
    if (o.hitFlashTimer > 0) o.hitFlashTimer = Math.max(0, o.hitFlashTimer - dt);

    if (!o.isAlive || o.state === 'dead') {
      o.activeHitbox.active = false;
      o.stateTimer += dt;
      this.animateDeadUnit(o, o.rig.armorMaterials, o.rig.eyeMat, dt);
      return;
    }

    if (o.boltCooldown > 0) o.boltCooldown = Math.max(0, o.boltCooldown - dt);
    if (o.slamCooldown > 0) o.slamCooldown = Math.max(0, o.slamCooldown - dt);

    if (o.isSuper) {
      o.superSparkTimer -= dt;
      if (o.superSparkTimer <= 0) {
        o.superSparkTimer = 0.16;
        this.tmpSparkPos.set(
          o.rig.root.position.x + (Math.random() - 0.5) * 1.1,
          o.rig.root.position.y + 0.8 + Math.random() * 1.9,
          o.rig.root.position.z + (Math.random() - 0.5) * 1.1
        );
        onParticle?.(this.tmpSparkPos.clone(), 0xffe066, 2, 3.0);
      }
    }

    const pos = o.rig.root.position;
    const dx = playerPos.x - pos.x;
    const dz = playerPos.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - o.rotationY));

    switch (o.state) {
      case 'chase': {
        o.activeHitbox.active = false;
        o.stateTimer += dt;
        o.chaseMinTimer = Math.max(0, o.chaseMinTimer - dt);

        o.rotationY = rotateToward(o.rotationY, angleToPlayer, 4.4 * dt);

        const preferredDist = 2.9 * o.scale;
        if (dist > preferredDist) {
          const speed = o.isSuper ? 5.6 : 5.0;
          pos.x += Math.sin(o.rotationY) * speed * dt;
          pos.z += Math.cos(o.rotationY) * speed * dt;
          o.walkCycle += dt * 7.5;
        }

        if (o.chaseMinTimer <= 0) {
          this.selectOrnsteinAttack(dist, angleDiff);
        }
        break;
      }

      case 'lightning_dash': {
        o.stateTimer += dt;
        const t = o.stateTimer;

        // Windup 0.00..0.52s (crouch aim, NO hitbox)
        if (t < 0.42) {
          o.rotationY = rotateToward(o.rotationY, angleToPlayer, 4.2 * dt);
        }

        // Rapid forward glide 0.52..0.88s
        if (t >= 0.52 && t <= 0.88) {
          if (!o.event1Fired) {
            o.event1Fired = true;
            sound.playSwordSwing(false);
            onParticle?.(
              new THREE.Vector3(pos.x, 1.0, pos.z),
              0xffe066,
              10,
              4.8
            );
          }
          const dashSpeed = dist > 1.6 ? 19.5 : 8.5;
          pos.x += Math.sin(o.rotationY) * dashSpeed * dt;
          pos.z += Math.cos(o.rotationY) * dashSpeed * dt;
        }

        o.rig.root.rotation.y = o.rotationY;
        this.applyOrnsteinVisuals(dt);

        // Hitbox strictly 0.56..0.86s at spearTipAnchor
        const active = t >= 0.56 && t <= 0.86;
        o.activeHitbox.active = active;
        if (active) {
          o.rig.root.updateMatrixWorld(true);
          o.rig.spearTipAnchor.getWorldPosition(this.tmpWorldPos);
          o.activeHitbox.origin.set(this.tmpWorldPos.x, 1.0, this.tmpWorldPos.z);
          o.activeHitbox.radius = 1.35 * (o.isSuper ? 1.12 : 1.0);
          o.activeHitbox.damage = 28;
          o.activeHitbox.staminaDamage = 30;
          o.activeHitbox.knockback = 7.2;
          o.activeHitbox.isShockwave = false;
        }

        if (t >= 1.02) {
          this.enterRecover(o, this.getRecoveryDuration(0.76));
        }
        return;
      }

      case 'spear_combo': {
        o.stateTimer += dt;
        const t = o.stateTimer;

        // Hit 1 windup 0.00..0.50s (NO hitbox)
        if (t < 0.42) {
          o.rotationY = rotateToward(o.rotationY, angleToPlayer, 4.5 * dt);
        }

        // Hit 1 thrust 0.50..0.72s
        if (t >= 0.50 && t <= 0.72) {
          if (!o.event1Fired) {
            o.event1Fired = true;
            sound.playSwordSwing(false);
          }
          if (dist > 1.7) {
            pos.x += Math.sin(o.rotationY) * 8.0 * dt;
            pos.z += Math.cos(o.rotationY) * 8.0 * dt;
          }
        }

        // Between hits 0.72..1.06s: re-aim + refresh hitId for sweep
        if (t > 0.72 && t < 1.06) {
          o.rotationY = rotateToward(o.rotationY, angleToPlayer, 5.2 * dt);
          if (!o.event2Fired) {
            o.event2Fired = true;
            o.activeHitbox.hitId = ++this.hitIdCounter;
          }
        }

        // Hit 2 sweeping slash 1.06..1.30s
        if (t >= 1.06 && t <= 1.30) {
          if (!o.event3Fired) {
            o.event3Fired = true;
            sound.playSwordSwing(true);
          }
          if (dist > 1.8) {
            pos.x += Math.sin(o.rotationY) * 7.0 * dt;
            pos.z += Math.cos(o.rotationY) * 7.0 * dt;
          }
        }

        o.rig.root.rotation.y = o.rotationY;
        this.applyOrnsteinVisuals(dt);

        const hit1Active = t >= 0.50 && t <= 0.72;
        const hit2Active = t >= 1.06 && t <= 1.30;
        o.activeHitbox.active = hit1Active || hit2Active;

        if (hit1Active || hit2Active) {
          o.rig.root.updateMatrixWorld(true);
          o.rig.spearTipAnchor.getWorldPosition(this.tmpWorldPos);
          o.activeHitbox.origin.set(this.tmpWorldPos.x, 1.0, this.tmpWorldPos.z);
          o.activeHitbox.radius = (hit2Active ? 1.48 : 1.32) * (o.isSuper ? 1.12 : 1.0);
          o.activeHitbox.damage = hit2Active ? 28 : 24;
          o.activeHitbox.staminaDamage = hit2Active ? 30 : 26;
          o.activeHitbox.knockback = hit2Active ? 7.8 : 6.0;
          o.activeHitbox.isShockwave = false;
        }

        if (t >= 1.44) {
          this.enterRecover(o, this.getRecoveryDuration(0.82));
        }
        return;
      }

      case 'lightning_bolt': {
        o.stateTimer += dt;
        const t = o.stateTimer;
        o.activeHitbox.active = false;

        // Windup 0.00..0.65s (NO hitbox)
        if (t < 0.58) {
          o.rotationY = rotateToward(o.rotationY, angleToPlayer, 4.8 * dt);
        }

        if (!o.event1Fired && t >= 0.65) {
          o.event1Fired = true;
          sound.playSwordSwing(false);
          this.fireLightningBolt(o, playerPos, onParticle);
        }

        if (t >= 0.95) {
          o.boltCooldown = o.isSuper ? 3.2 : 4.4;
          this.enterRecover(o, this.getRecoveryDuration(0.72));
        }
        break;
      }

      case 'lightning_butt_slam': {
        o.stateTimer += dt;
        const t = o.stateTimer;

        // Leap up 0.00..0.42s
        if (t < 0.42) {
          const p = t / 0.42;
          pos.y = Math.sin(p * Math.PI * 0.5) * 4.4;
          o.rotationY = rotateToward(o.rotationY, angleToPlayer, 4.5 * dt);
          o.leapStartPos.set(pos.x, 4.4, pos.z);
          const travel = THREE.MathUtils.clamp(dist, 1.5, 9.0);
          o.leapTargetPos.set(
            pos.x + Math.sin(o.rotationY) * travel,
            0,
            pos.z + Math.cos(o.rotationY) * travel
          );
        } else if (t < 0.95) {
          // Crash down toward target 0.42..0.95s
          const p = (t - 0.42) / 0.53;
          pos.x = THREE.MathUtils.lerp(o.leapStartPos.x, o.leapTargetPos.x, p);
          pos.z = THREE.MathUtils.lerp(o.leapStartPos.z, o.leapTargetPos.z, p);
          pos.y = THREE.MathUtils.lerp(4.4, 0, p * p);
        } else {
          pos.y = 0;
        }

        if (!o.event1Fired && t >= 0.95) {
          o.event1Fired = true;
          pos.y = 0;
          sound.playBossSlam();
          const impactPos = new THREE.Vector3(pos.x, 0.1, pos.z);
          this.spawnShockwave(impactPos, 4.2, 0.48);
          onShockwave?.(impactPos.clone(), 4.2, 1.05);
          onParticle?.(impactPos.clone(), 0xffe066, 24, 6.8);
        }

        const active = t >= 0.95 && t <= 1.12;
        o.activeHitbox.active = active;
        if (active) {
          o.activeHitbox.origin.set(pos.x, 0.7, pos.z);
          o.activeHitbox.radius = 4.2;
          o.activeHitbox.damage = 42;
          o.activeHitbox.staminaDamage = 44;
          o.activeHitbox.knockback = 10.0;
          o.activeHitbox.isShockwave = true;
        }

        if (t >= 1.26) {
          pos.y = 0;
          o.slamCooldown = 5.2;
          this.enterRecover(o, this.getRecoveryDuration(0.88));
        }
        break;
      }

      case 'recover': {
        o.activeHitbox.active = false;
        o.stateTimer += dt;
        if (o.stateTimer >= o.recoverDuration) {
          o.state = 'chase';
          o.stateTimer = 0;
          o.chaseMinTimer = o.isSuper ? 0.3 : 0.45;
        }
        break;
      }
    }

    o.rig.root.rotation.y = o.rotationY;
    this.applyOrnsteinVisuals(dt);
  }

  private selectOrnsteinAttack(dist: number, angleDiff: number): void {
    const o = this.ornstein;
    const bothAlive = this.ornstein.isAlive && this.smough.isAlive;

    // Gentle duo coordination: if Smough is mid-attack and Ornstein isn't far, pause briefly
    if (bothAlive && this.isPartnerMidAttack(this.smough) && dist < 8.5) {
      o.chaseMinTimer = 0.28;
      return;
    }

    if (dist > 7.5 && o.boltCooldown <= 0 && !this.lightningBolt.active) {
      this.startUnitAttack(o, dist > 11 || Math.random() < 0.62 ? 'lightning_bolt' : 'lightning_dash');
      return;
    }

    if (o.isSuper && o.slamCooldown <= 0 && dist < 6.5 && Math.random() < 0.36) {
      this.startUnitAttack(o, 'lightning_butt_slam');
      return;
    }

    if (dist > 5.4) {
      this.startUnitAttack(o, 'lightning_dash');
      return;
    }

    if (angleDiff > 1.2) {
      o.chaseMinTimer = 0.16;
      return;
    }

    const roll = Math.random();
    if (o.lastAttack === 'spear_combo' && roll < 0.45) {
      this.startUnitAttack(o, 'lightning_dash');
    } else if (roll < 0.68) {
      this.startUnitAttack(o, 'spear_combo');
    } else {
      this.startUnitAttack(o, 'lightning_dash');
    }
  }

  private fireLightningBolt(
    o: OrnsteinUnit,
    playerPos: THREE.Vector3,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    o.rig.root.updateMatrixWorld(true);
    o.rig.spearTipAnchor.getWorldPosition(this.tmpWorldPos);

    const startX = this.tmpWorldPos.x;
    const startZ = this.tmpWorldPos.z;
    const dirX = playerPos.x - startX;
    const dirZ = playerPos.z - startZ;
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;

    const bolt = this.lightningBolt;
    bolt.active = true;
    bolt.timer = 0;
    bolt.group.visible = true;
    bolt.group.position.set(startX, 1.45, startZ);
    bolt.group.rotation.set(0, Math.atan2(nx, nz), 0);
    bolt.velocity.set(nx * 20, 0, nz * 20);

    bolt.hitbox.active = true;
    bolt.hitbox.origin.set(startX, 1.45, startZ);
    bolt.hitbox.radius = 1.1;
    bolt.hitbox.damage = 26;
    bolt.hitbox.staminaDamage = 26;
    bolt.hitbox.knockback = 6.5;
    bolt.hitbox.isShockwave = false;
    bolt.hitbox.hitId = ++this.hitIdCounter;

    onParticle?.(new THREE.Vector3(startX, 1.45, startZ), 0xffe066, 12, 4.5);
  }

  private updateLightningBolt(
    dt: number,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const bolt = this.lightningBolt;
    if (!bolt.active) return;

    bolt.timer += dt;
    bolt.group.position.x += bolt.velocity.x * dt;
    bolt.group.position.z += bolt.velocity.z * dt;
    bolt.group.rotation.z += dt * 16;

    bolt.hitbox.origin.copy(bolt.group.position);

    if (Math.random() < 0.45) {
      onParticle?.(bolt.group.position.clone(), 0xffe066, 1, 2.2);
    }

    const distFromOrigin = Math.hypot(bolt.group.position.x, bolt.group.position.z);
    if (bolt.timer >= bolt.maxLifetime || distFromOrigin > 21) {
      bolt.active = false;
      bolt.group.visible = false;
      bolt.hitbox.active = false;
    }
  }

  private applyOrnsteinVisuals(dt: number): void {
    const o = this.ornstein;
    const rig = o.rig;
    this.applyUnitEmissive(o, rig.armorMaterials);

    const t = o.stateTimer;
    let bodyY = 0;
    let torsoX = 0.1;
    let torsoY = 0;
    let headX = 0;
    let rightArmX = -0.55;
    let rightArmY = 0;
    let rightArmZ = -0.15;
    let leftArmX = -0.35;
    let leftArmZ = 0.22;
    let spearX = 0.22;
    let spearZ = 0;
    let leftLegX = 0;
    let rightLegX = 0;
    let glintOpacity = o.isSuper ? 0.28 + Math.sin(this.elapsed * 20) * 0.12 : 0;
    let glintScale = 1.0;

    if (o.state === 'chase') {
      const stride = Math.sin(o.walkCycle);
      leftLegX = stride * 0.46;
      rightLegX = -stride * 0.46;
      torsoX = 0.16 + Math.abs(stride) * 0.04;
      torsoY = stride * 0.07;
      leftArmX = -0.35 - stride * 0.22;
      rightArmX = -0.52 + stride * 0.12;
    } else if (o.state === 'lightning_dash') {
      if (t < 0.52) {
        const p = t / 0.52;
        bodyY = THREE.MathUtils.lerp(0, -0.35, p);
        torsoX = THREE.MathUtils.lerp(0.1, 0.52, p);
        torsoY = THREE.MathUtils.lerp(0, -0.45, p);
        rightArmX = THREE.MathUtils.lerp(-0.55, 0.45, p);
        spearX = THREE.MathUtils.lerp(0.22, -0.35, p);
        leftLegX = -0.45 * p;
        rightLegX = 0.45 * p;
        glintOpacity = 0.35 + p * 0.65;
        glintScale = 1.0 + p * 0.85;
      } else if (t <= 0.88) {
        const p = (t - 0.52) / 0.36;
        bodyY = -0.18;
        torsoX = 0.44;
        torsoY = THREE.MathUtils.lerp(-0.45, 0.25, p);
        rightArmX = THREE.MathUtils.lerp(0.45, -1.56, Math.min(1, p * 1.6));
        spearX = 0.05;
        leftArmX = 0.42;
        glintOpacity = 0.9 * (1 - p * 0.5);
        glintScale = 1.5;
      } else {
        torsoX = 0.22;
        rightArmX = -1.1;
      }
    } else if (o.state === 'spear_combo') {
      if (t < 0.50) {
        const p = t / 0.50;
        torsoY = THREE.MathUtils.lerp(0, -0.5, p);
        rightArmX = THREE.MathUtils.lerp(-0.55, 0.38, p);
        spearX = -0.18 * p;
        glintOpacity = 0.35 + p * 0.5;
      } else if (t <= 0.72) {
        const p = (t - 0.50) / 0.22;
        torsoX = 0.32;
        torsoY = THREE.MathUtils.lerp(-0.5, 0.22, p);
        rightArmX = THREE.MathUtils.lerp(0.38, -1.52, Math.min(1, p * 1.5));
        spearX = 0.04;
        glintOpacity = 0.8;
      } else if (t < 1.06) {
        const p = (t - 0.72) / 0.34;
        torsoY = THREE.MathUtils.lerp(0.22, -0.72, p);
        rightArmX = -1.15;
        rightArmY = THREE.MathUtils.lerp(0, -1.05, p);
        spearZ = THREE.MathUtils.lerp(0, 1.15, p);
        glintOpacity = 0.65;
      } else if (t <= 1.30) {
        const p = (t - 1.06) / 0.24;
        torsoX = 0.28;
        torsoY = THREE.MathUtils.lerp(-0.72, 0.65, p);
        rightArmX = -1.35;
        rightArmY = THREE.MathUtils.lerp(-1.05, 0.75, p);
        spearZ = 1.2;
        glintOpacity = 0.85 * (1 - p * 0.4);
      } else {
        torsoX = 0.18;
        rightArmX = -0.7;
      }
    } else if (o.state === 'lightning_bolt') {
      if (t < 0.65) {
        const p = t / 0.65;
        torsoX = THREE.MathUtils.lerp(0.1, -0.18, p);
        rightArmX = THREE.MathUtils.lerp(-0.55, -2.15, p);
        spearX = THREE.MathUtils.lerp(0.22, 0.55, p);
        leftArmX = -0.8 * p;
        glintOpacity = 0.3 + p * 0.7;
        glintScale = 1.1 + p * 0.8;
      } else {
        const p = Math.min(1, (t - 0.65) / 0.3);
        torsoX = THREE.MathUtils.lerp(-0.18, 0.32, p);
        rightArmX = THREE.MathUtils.lerp(-2.15, -1.4, p);
        spearX = 0.15;
        glintOpacity = 0.75 * (1 - p);
      }
    } else if (o.state === 'lightning_butt_slam') {
      if (t < 0.42) {
        torsoX = -0.22;
        rightArmX = -1.85;
        leftArmX = -1.2;
        leftLegX = 0.5;
        rightLegX = 0.5;
        glintOpacity = 0.85;
      } else if (t < 0.95) {
        torsoX = 0.36;
        rightArmX = -0.9;
        leftLegX = 0.65;
        rightLegX = 0.65;
        glintOpacity = 0.95;
        glintScale = 1.45;
      } else {
        bodyY = -0.25;
        torsoX = 0.48;
        rightArmX = -0.45;
      }
    } else if (o.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, o.recoverDuration));
      torsoX = THREE.MathUtils.lerp(0.28, 0.1, p);
      rightArmX = THREE.MathUtils.lerp(-0.9, -0.55, p);
    }

    const isAttacking = o.state !== 'chase' && o.state !== 'recover';
    const blend = isAttacking ? Math.min(1, dt * 28) : Math.min(1, dt * 12);

    rig.bodyPivot.position.y = THREE.MathUtils.lerp(rig.bodyPivot.position.y, bodyY, blend);
    rig.torsoGroup.rotation.x = THREE.MathUtils.lerp(rig.torsoGroup.rotation.x, torsoX, blend);
    rig.torsoGroup.rotation.y = THREE.MathUtils.lerp(rig.torsoGroup.rotation.y, torsoY, blend);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, headX, blend);
    rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, leftLegX, blend);
    rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, rightLegX, blend);
    rig.leftArmPivot.rotation.set(
      THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, leftArmX, blend),
      0,
      THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, leftArmZ, blend)
    );
    rig.rightArmPivot.rotation.set(
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.x, rightArmX, blend),
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.y, rightArmY, blend),
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.z, rightArmZ, blend)
    );
    rig.spearPivot.rotation.set(
      THREE.MathUtils.lerp(rig.spearPivot.rotation.x, spearX, blend),
      0,
      THREE.MathUtils.lerp(rig.spearPivot.rotation.z, spearZ, blend)
    );

    // Flowing crimson plume sway
    const plumeSpeed = o.state === 'lightning_dash' ? 18 : 6.5;
    for (let i = 0; i < rig.plumeSegments.length; i++) {
      const base = i === 0 ? -0.25 : -0.32;
      rig.plumeSegments[i].rotation.x =
        base + Math.sin(this.elapsed * plumeSpeed - i * 0.85) * 0.14;
      rig.plumeSegments[i].rotation.y =
        Math.cos(this.elapsed * (plumeSpeed * 0.7) - i * 0.65) * 0.1;
    }

    rig.glintMesh.visible = glintOpacity > 0.02;
    rig.glintMat.opacity = glintOpacity;
    rig.glintMesh.scale.set(0.8 * glintScale, 0.8 * glintScale, 1.8 * glintScale);
  }

  // ==================== SMOUGH AI & ANIMATION ====================

  private updateSmough(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const s = this.smough;
    if (s.hitFlashTimer > 0) s.hitFlashTimer = Math.max(0, s.hitFlashTimer - dt);

    if (!s.isAlive || s.state === 'dead') {
      s.activeHitbox.active = false;
      s.stateTimer += dt;
      this.animateDeadUnit(s, s.rig.armorMaterials, s.rig.eyeMat, dt);
      return;
    }

    if (s.buttSlamCooldown > 0) {
      s.buttSlamCooldown = Math.max(0, s.buttSlamCooldown - dt);
    }

    if (s.isSuper) {
      s.superSparkTimer -= dt;
      if (s.superSparkTimer <= 0) {
        s.superSparkTimer = 0.16;
        this.tmpSparkPos.set(
          s.rig.root.position.x + (Math.random() - 0.5) * 1.8,
          s.rig.root.position.y + 0.9 + Math.random() * 2.8,
          s.rig.root.position.z + (Math.random() - 0.5) * 1.8
        );
        onParticle?.(this.tmpSparkPos.clone(), 0xffe066, 2, 3.2);
      }
    }

    const pos = s.rig.root.position;
    const dx = playerPos.x - pos.x;
    const dz = playerPos.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - s.rotationY));

    switch (s.state) {
      case 'chase': {
        s.activeHitbox.active = false;
        s.stateTimer += dt;
        s.chaseMinTimer = Math.max(0, s.chaseMinTimer - dt);

        s.rotationY = rotateToward(s.rotationY, angleToPlayer, 2.7 * dt);

        const preferredDist = 3.5 * s.scale;
        if (dist > preferredDist) {
          const speed = s.isSuper ? 3.85 : 3.4;
          pos.x += Math.sin(s.rotationY) * speed * dt;
          pos.z += Math.cos(s.rotationY) * speed * dt;
          s.walkCycle += dt * 4.5;
        }

        if (s.chaseMinTimer <= 0) {
          this.selectSmoughAttack(dist, angleDiff);
        }
        break;
      }

      case 'overhead_smash': {
        s.stateTimer += dt;
        const t = s.stateTimer;

        // Windup 0.00..0.82s (lifts giant gold hammer high, NO hitbox)
        if (t < 0.62) {
          s.rotationY = rotateToward(s.rotationY, angleToPlayer, 2.8 * dt);
        }

        // Downswing 0.82..0.98s
        if (t >= 0.82 && !s.event1Fired) {
          s.event1Fired = true;
          sound.playSwordSwing(true);
        }

        const impactDist = 3.2 * s.scale;
        const slamX = pos.x + Math.sin(s.rotationY) * impactDist;
        const slamZ = pos.z + Math.cos(s.rotationY) * impactDist;

        if (!s.event2Fired && t >= 0.97) {
          s.event2Fired = true;
          sound.playBossSlam();
          const impactPos = new THREE.Vector3(slamX, 0.1, slamZ);
          this.spawnShockwave(impactPos, s.isSuper ? 3.6 : 2.9, 0.45);
          onShockwave?.(impactPos.clone(), 3.0, 1.0);
          onParticle?.(
            impactPos.clone(),
            s.isSuper ? 0xffe066 : 0xd6bf88,
            s.isSuper ? 22 : 16,
            6.0
          );
        }

        // Impact hitbox ONLY at 0.97..1.10s
        const active = t >= 0.97 && t <= 1.10;
        s.activeHitbox.active = active;
        if (active) {
          s.activeHitbox.origin.set(slamX, 0.8, slamZ);
          s.activeHitbox.radius = 2.15 * (s.isSuper ? 1.12 : 1.0);
          s.activeHitbox.damage = 40;
          s.activeHitbox.staminaDamage = 48;
          s.activeHitbox.knockback = 10.0;
          s.activeHitbox.isShockwave = true;
        }

        if (t >= 1.28) {
          this.enterRecover(s, this.getRecoveryDuration(1.02));
        }
        break;
      }

      case 'hammer_charge': {
        s.stateTimer += dt;
        const t = s.stateTimer;

        // Windup 0.00..0.55s (drops hammer to floor, NO hitbox)
        if (t < 0.46) {
          s.rotationY = rotateToward(s.rotationY, angleToPlayer, 3.0 * dt);
        }

        // Iconic shovel charge forward 0.55..1.25s
        if (t >= 0.55 && t <= 1.25) {
          if (!s.event1Fired) {
            s.event1Fired = true;
            sound.playSwordSwing(true);
          }
          const chargeSpeed = s.isSuper ? 11.4 : 10.2;
          pos.x += Math.sin(s.rotationY) * chargeSpeed * dt;
          pos.z += Math.cos(s.rotationY) * chargeSpeed * dt;

          s.chargeSparkTimer -= dt;
          if (s.chargeSparkTimer <= 0) {
            s.chargeSparkTimer = 0.09;
            s.rig.root.updateMatrixWorld(true);
            s.rig.hammerHeadAnchor.getWorldPosition(this.tmpSparkPos);
            this.tmpSparkPos.y = 0.25;
            onParticle?.(
              this.tmpSparkPos.clone(),
              s.isSuper ? 0xffe066 : 0xffaa44,
              4,
              4.0
            );
          }
        }

        // Upward follow-through swing sound
        if (!s.event2Fired && t >= 1.25) {
          s.event2Fired = true;
          sound.playSwordSwing(true);
        }

        s.rig.root.rotation.y = s.rotationY;
        this.applySmoughVisuals(dt);

        // Hitbox strictly 0.60..1.22s at hammerHeadAnchor
        const active = t >= 0.60 && t <= 1.22;
        s.activeHitbox.active = active;
        if (active) {
          s.rig.root.updateMatrixWorld(true);
          s.rig.hammerHeadAnchor.getWorldPosition(this.tmpWorldPos);
          s.activeHitbox.origin.set(this.tmpWorldPos.x, 1.0, this.tmpWorldPos.z);
          s.activeHitbox.radius = 1.65 * (s.isSuper ? 1.12 : 1.0);
          s.activeHitbox.damage = 34;
          s.activeHitbox.staminaDamage = 40;
          s.activeHitbox.knockback = 9.2;
          s.activeHitbox.isShockwave = false;
        }

        if (t >= 1.52) {
          this.enterRecover(s, this.getRecoveryDuration(1.08));
        }
        return;
      }

      case 'butt_slam': {
        s.stateTimer += dt;
        const t = s.stateTimer;

        // Leaps up 0.00..0.42s (y = 4.0)
        if (t < 0.42) {
          const p = t / 0.42;
          pos.y = Math.sin(p * Math.PI * 0.5) * 4.0;
          s.rotationY = rotateToward(s.rotationY, angleToPlayer, 3.0 * dt);
          s.leapStartPos.set(pos.x, 4.0, pos.z);
          const leapDist = THREE.MathUtils.clamp(dist * 0.5, 0.8, 4.2);
          s.leapTargetPos.set(
            pos.x + Math.sin(s.rotationY) * leapDist,
            0,
            pos.z + Math.cos(s.rotationY) * leapDist
          );
        } else if (t < 1.02) {
          // Drops onto floor at 1.02s
          const p = (t - 0.42) / 0.60;
          pos.x = THREE.MathUtils.lerp(s.leapStartPos.x, s.leapTargetPos.x, p);
          pos.z = THREE.MathUtils.lerp(s.leapStartPos.z, s.leapTargetPos.z, p);
          pos.y = THREE.MathUtils.lerp(4.0, 0, p * p);
        } else {
          pos.y = 0;
        }

        if (!s.event1Fired && t >= 1.02) {
          s.event1Fired = true;
          pos.y = 0;
          sound.playBossSlam();
          const impactPos = new THREE.Vector3(pos.x, 0.1, pos.z);
          this.spawnShockwave(impactPos, 4.4, 0.5);
          onShockwave?.(impactPos.clone(), 4.4, 1.15);
          onParticle?.(
            impactPos.clone(),
            s.isSuper ? 0xffe066 : 0xd8c28a,
            s.isSuper ? 28 : 18,
            6.8
          );
        }

        // Hitbox active strictly 1.02..1.18s
        const active = t >= 1.02 && t <= 1.18;
        s.activeHitbox.active = active;
        if (active) {
          s.activeHitbox.origin.set(pos.x, 0.7, pos.z);
          s.activeHitbox.radius = 4.4;
          s.activeHitbox.damage = 44;
          s.activeHitbox.staminaDamage = 48;
          s.activeHitbox.knockback = 10.5;
          s.activeHitbox.isShockwave = true;
        }

        if (t >= 1.32) {
          pos.y = 0;
          s.buttSlamCooldown = s.isSuper ? 3.2 : 6.0;
          this.enterRecover(s, this.getRecoveryDuration(1.05));
        }
        break;
      }

      case 'recover': {
        s.activeHitbox.active = false;
        s.stateTimer += dt;
        if (s.stateTimer >= s.recoverDuration) {
          s.state = 'chase';
          s.stateTimer = 0;
          s.chaseMinTimer = s.isSuper ? 0.32 : 0.55;
        }
        break;
      }
    }

    s.rig.root.rotation.y = s.rotationY;
    this.applySmoughVisuals(dt);
  }

  private selectSmoughAttack(dist: number, angleDiff: number): void {
    const s = this.smough;
    const bothAlive = this.ornstein.isAlive && this.smough.isAlive;

    if (bothAlive && this.isPartnerMidAttack(this.ornstein) && dist < 7.5) {
      s.chaseMinTimer = 0.3;
      return;
    }

    const slamChance = s.isSuper ? 0.44 : 0.24;
    if (s.buttSlamCooldown <= 0 && dist < 6.0 && Math.random() < slamChance) {
      this.startUnitAttack(s, 'butt_slam');
      return;
    }

    if (dist > 5.6) {
      this.startUnitAttack(s, 'hammer_charge');
      return;
    }

    if (angleDiff > 1.25) {
      s.chaseMinTimer = 0.18;
      return;
    }

    const roll = Math.random();
    if (s.lastAttack === 'overhead_smash' && roll < 0.55) {
      this.startUnitAttack(s, 'hammer_charge');
    } else if (roll < 0.65) {
      this.startUnitAttack(s, 'overhead_smash');
    } else {
      this.startUnitAttack(s, 'hammer_charge');
    }
  }

  private applySmoughVisuals(dt: number): void {
    const s = this.smough;
    const rig = s.rig;
    this.applyUnitEmissive(s, rig.armorMaterials);

    const t = s.stateTimer;
    let bodyY = 0;
    let torsoX = 0.08;
    let torsoY = 0;
    let rightArmX = -0.45;
    let rightArmY = 0;
    let rightArmZ = -0.18;
    let leftArmX = -0.35;
    let leftArmZ = 0.22;
    let hammerX = 0.28;
    let hammerZ = 0;
    let leftLegX = 0;
    let rightLegX = 0;
    let glintOpacity = s.isSuper ? 0.28 + Math.sin(this.elapsed * 18) * 0.12 : 0;
    let glintScale = 1.0;

    if (s.state === 'chase') {
      const stride = Math.sin(s.walkCycle);
      leftLegX = stride * 0.36;
      rightLegX = -stride * 0.36;
      torsoX = 0.1 + Math.abs(stride) * 0.04;
      torsoY = stride * 0.06;
      leftArmX = -0.32 - stride * 0.18;
      rightArmX = -0.42 + stride * 0.12;
    } else if (s.state === 'overhead_smash') {
      if (t < 0.82) {
        const p = t / 0.82;
        torsoX = THREE.MathUtils.lerp(0.08, -0.26, p);
        rightArmX = THREE.MathUtils.lerp(-0.45, -2.55, p);
        leftArmX = THREE.MathUtils.lerp(-0.35, -1.85, p);
        hammerX = THREE.MathUtils.lerp(0.28, -0.35, p);
        glintOpacity = Math.max(glintOpacity, p * 0.85);
        glintScale = 1.0 + p * 0.45;
      } else if (t <= 0.98) {
        const p = (t - 0.82) / 0.16;
        torsoX = THREE.MathUtils.lerp(-0.26, 0.44, p);
        rightArmX = THREE.MathUtils.lerp(-2.55, -0.58, p);
        leftArmX = THREE.MathUtils.lerp(-1.85, -0.32, p);
        hammerX = THREE.MathUtils.lerp(-0.35, 0.62, p);
        glintOpacity = 0.95;
        glintScale = 1.35;
      } else {
        torsoX = 0.38;
        rightArmX = -0.55;
        hammerX = 0.6;
      }
    } else if (s.state === 'hammer_charge') {
      if (t < 0.55) {
        const p = t / 0.55;
        bodyY = THREE.MathUtils.lerp(0, -0.22, p);
        torsoX = THREE.MathUtils.lerp(0.08, 0.34, p);
        rightArmX = THREE.MathUtils.lerp(-0.45, -0.78, p);
        leftArmX = THREE.MathUtils.lerp(-0.35, -0.72, p);
        hammerX = THREE.MathUtils.lerp(0.28, 0.72, p);
        glintOpacity = Math.max(glintOpacity, p * 0.7);
      } else if (t <= 1.25) {
        const wobble = Math.sin(t * 22) * 0.08;
        bodyY = -0.2;
        torsoX = 0.38;
        torsoY = wobble;
        rightArmX = -0.82;
        leftArmX = -0.78;
        hammerX = 0.74;
        leftLegX = Math.sin(t * 16) * 0.45;
        rightLegX = -leftLegX;
        glintOpacity = 0.85;
        glintScale = 1.25;
      } else {
        // Iconic upward shovel swing finish
        const p = Math.min(1, (t - 1.25) / 0.25);
        torsoX = THREE.MathUtils.lerp(0.38, -0.2, p);
        rightArmX = THREE.MathUtils.lerp(-0.82, -1.95, p);
        leftArmX = THREE.MathUtils.lerp(-0.78, -1.25, p);
        hammerX = THREE.MathUtils.lerp(0.74, -0.25, p);
      }
    } else if (s.state === 'butt_slam') {
      if (t < 0.42) {
        torsoX = -0.18;
        rightArmX = -1.1;
        leftArmX = -1.1;
        leftLegX = 0.45;
        rightLegX = 0.45;
        glintOpacity = Math.max(glintOpacity, 0.65);
      } else if (t < 1.02) {
        torsoX = 0.28;
        rightArmX = -0.75;
        leftArmX = -0.75;
        leftLegX = 0.72;
        rightLegX = 0.72;
        glintOpacity = Math.max(glintOpacity, 0.85);
      } else {
        bodyY = -0.45;
        torsoX = 0.35;
        rightArmX = -0.4;
      }
    } else if (s.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, s.recoverDuration));
      torsoX = THREE.MathUtils.lerp(0.3, 0.08, p);
      rightArmX = THREE.MathUtils.lerp(-0.75, -0.45, p);
    }

    const isAttacking = s.state !== 'chase' && s.state !== 'recover';
    const blend = isAttacking ? Math.min(1, dt * 24) : Math.min(1, dt * 10);

    rig.bodyPivot.position.y = THREE.MathUtils.lerp(rig.bodyPivot.position.y, bodyY, blend);
    rig.torsoGroup.rotation.x = THREE.MathUtils.lerp(rig.torsoGroup.rotation.x, torsoX, blend);
    rig.torsoGroup.rotation.y = THREE.MathUtils.lerp(rig.torsoGroup.rotation.y, torsoY, blend);
    rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, leftLegX, blend);
    rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, rightLegX, blend);
    rig.leftArmPivot.rotation.set(
      THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, leftArmX, blend),
      0,
      THREE.MathUtils.lerp(rig.leftArmPivot.rotation.z, leftArmZ, blend)
    );
    rig.rightArmPivot.rotation.set(
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.x, rightArmX, blend),
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.y, rightArmY, blend),
      THREE.MathUtils.lerp(rig.rightArmPivot.rotation.z, rightArmZ, blend)
    );
    rig.hammerPivot.rotation.set(
      THREE.MathUtils.lerp(rig.hammerPivot.rotation.x, hammerX, blend),
      0,
      THREE.MathUtils.lerp(rig.hammerPivot.rotation.z, hammerZ, blend)
    );

    rig.glintMesh.visible = glintOpacity > 0.02;
    rig.glintMat.opacity = glintOpacity;
    rig.glintMesh.scale.set(1.55 * glintScale, glintScale, glintScale);
  }

  // ==================== SHARED HELPERS & CLEANUP ====================

  private startUnitAttack(
    unit: OrnsteinUnit | SmoughUnit,
    attack: OrnsteinAttack | SmoughAttack
  ): void {
    unit.state = attack;
    unit.stateTimer = 0;
    unit.event1Fired = false;
    unit.event2Fired = false;
    unit.event3Fired = false;
    unit.activeHitbox.active = false;
    unit.activeHitbox.isShockwave = false;
    unit.activeHitbox.hitId = ++this.hitIdCounter;

    if (unit.id === 'ornstein') {
      unit.lastAttack = attack as OrnsteinAttack;
    } else {
      unit.lastAttack = attack as SmoughAttack;
    }
  }

  private enterRecover(unit: BossUnitBase, duration: number): void {
    unit.state = 'recover';
    unit.stateTimer = 0;
    unit.recoverDuration = duration;
    unit.activeHitbox.active = false;
    unit.activeHitbox.isShockwave = false;
  }

  private applyUnitEmissive(
    unit: BossUnitBase,
    materials: THREE.MeshStandardMaterial[]
  ): void {
    if (unit.hitFlashTimer > 0) {
      const intensity = Math.min(0.9, (unit.hitFlashTimer / 0.18) * 0.9);
      this.setMaterialsEmissive(materials, 0xaa3311, intensity);
    } else if (unit.isSuper) {
      const pulse = 0.24 + Math.sin(this.elapsed * 16) * 0.14;
      this.setMaterialsEmissive(materials, 0xffcc33, pulse);
    } else {
      this.setMaterialsEmissive(materials, 0x000000, 0);
    }
  }

  private setMaterialsEmissive(
    materials: THREE.MeshStandardMaterial[],
    color: number,
    intensity: number
  ): void {
    for (const mat of materials) {
      mat.emissive.setHex(color);
      mat.emissiveIntensity = intensity;
    }
  }

  private animateDeadUnit(
    unit: OrnsteinUnit | SmoughUnit,
    materials: THREE.MeshStandardMaterial[],
    eyeMat: THREE.MeshStandardMaterial,
    dt: number
  ): void {
    const root = unit.rig.root;
    const bodyPivot = unit.rig.bodyPivot;
    if (root.position.y > 0) {
      root.position.y = Math.max(0, root.position.y - 9 * dt);
    }

    const collapseP = Math.min(1, unit.stateTimer / 0.95);
    const eased = 1 - Math.pow(1 - collapseP, 2);
    bodyPivot.rotation.x = eased * (Math.PI * 0.46);
    bodyPivot.rotation.z = eased * 0.18;
    bodyPivot.position.y = eased * 0.42;

    unit.rig.leftArmPivot.rotation.set(-0.4, 0, 0.7 * eased);
    unit.rig.rightArmPivot.rotation.set(-0.4, 0, -0.7 * eased);
    eyeMat.emissiveIntensity = Math.max(0, 2.0 * (1 - collapseP));
    this.setMaterialsEmissive(materials, 0x000000, 0);

    // Fade fallen teammate out cleanly after collapsing
    if (unit.stateTimer > 1.0 && root.visible) {
      const fadeP = Math.min(1, (unit.stateTimer - 1.0) / 0.9);
      const opacity = 1 - fadeP;
      for (const mat of materials) {
        if (!mat.transparent) {
          mat.transparent = true;
          mat.needsUpdate = true;
        }
        mat.opacity = opacity;
      }
      if (fadeP >= 1) {
        root.visible = false;
      }
    }
  }

  private spawnShockwave(pos: THREE.Vector3, maxRadius: number, duration: number): void {
    this.shockwaveMesh.active = true;
    this.shockwaveMesh.timer = 0;
    this.shockwaveMesh.maxRadius = maxRadius;
    this.shockwaveMesh.duration = duration;
    this.shockwaveMesh.mesh.position.set(pos.x, 0.08, pos.z);
    this.shockwaveMesh.mesh.scale.set(0.4, 0.4, 1);
    this.shockwaveMesh.mesh.visible = true;
    this.shockwaveMesh.mat.opacity = 0.92;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveMesh.active) return;
    this.shockwaveMesh.timer += dt;
    const p = Math.min(1, this.shockwaveMesh.timer / this.shockwaveMesh.duration);
    const eased = 1 - Math.pow(1 - p, 2);
    const scale = 0.4 + eased * (this.shockwaveMesh.maxRadius - 0.4);
    this.shockwaveMesh.mesh.scale.set(scale, scale, 1);
    this.shockwaveMesh.mat.opacity = (1 - p) * 0.92;
    if (p >= 1) {
      this.shockwaveMesh.active = false;
      this.shockwaveMesh.mesh.visible = false;
    }
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.shockwaveMesh.mesh);
    scene.remove(this.lightningBolt.group);

    this.shockwaveMesh.mesh.geometry.dispose();
    this.shockwaveMesh.mat.dispose();

    for (const geo of this.lightningBolt.geometries) {
      geo.dispose();
    }
    for (const mat of this.lightningBolt.materials) {
      mat.dispose();
    }

    for (const rig of [this.ornstein.rig, this.smough.rig]) {
      for (const geo of rig.allGeometries) {
        geo.dispose();
      }
      for (const mat of rig.allMaterials) {
        mat.dispose();
      }
    }
  }
}
