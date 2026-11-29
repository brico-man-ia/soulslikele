import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type ArtoriasState =
  | 'idle'
  | 'chase'
  | 'triple_flip_slam'
  | 'sliding_thrust'
  | 'whirl_slash'
  | 'abyss_sludge'
  | 'abyss_buff_charge'
  | 'staggered'
  | 'recover'
  | 'dead';

type ArtoriasAttackKind =
  | 'triple_flip_slam'
  | 'sliding_thrust'
  | 'whirl_slash'
  | 'abyss_sludge';

const MOVE_SPEED_NORMAL = 6.2;
const MOVE_SPEED_BUFFED = 7.45; // Faster movement when abyss-buffed
const TURN_SPEED_NORMAL = 4.6;
const TURN_SPEED_BUFFED = 5.6;

const FLIP_CYCLE_DURATION = 0.88;
const BUFF_CHARGE_DURATION = 2.6;
const BUFF_POISE_THRESHOLD = 120;
const STAGGER_DURATION = 1.2;

const SLUDGE_SPEED = 14.0;
const SLUDGE_LIFETIME = 1.2;
const SLUDGE_COUNT = 3;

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

interface LegRig {
  hipPivot: THREE.Group;
  kneePivot: THREE.Group;
}

interface AbyssSludgeProjectile {
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  active: boolean;
  hitbox: AttackHitbox;
}

export class KnightArtorias implements IBoss {
  public readonly id = 'artorias' as const;
  public readonly name = 'Caballero Artorias';
  public readonly arenaTheme = 'oolacile' as const;
  public readonly group: THREE.Group;
  public readonly position: THREE.Vector3;
  public readonly radius = 1.1;
  public readonly maxHp = 1180;

  public hp = 1180;
  public phase: 1 | 2 = 1;
  public isDead = false;
  public rotationY = 0;
  public state: ArtoriasState = 'chase';

  // Combat hitboxes
  private readonly meleeHitbox: AttackHitbox;
  private readonly shockwaveHitbox: AttackHitbox;
  private shockwaveHitboxTimer = 0;
  private readonly sludgeProjectiles: AbyssSludgeProjectile[] = [];
  private readonly swordTipPos = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();

  // Rig pivots (~3.3 units tall)
  private readonly bodyPivot: THREE.Group;
  private readonly rigRoot: THREE.Group;
  private readonly torsoPivot: THREE.Group;
  private readonly neckPivot: THREE.Group;
  private readonly headPivot: THREE.Group;
  private readonly leftShoulderPivot: THREE.Group;
  private readonly leftElbowPivot: THREE.Group;
  private readonly rightShoulderPivot: THREE.Group;
  private readonly rightElbowPivot: THREE.Group;
  private readonly swordPivot: THREE.Group;
  private readonly swordTipAnchor: THREE.Object3D;

  private readonly leftLeg: LegRig;
  private readonly rightLeg: LegRig;
  private readonly plumeSegments: THREE.Group[] = [];
  private readonly capeSegments: THREE.Group[] = [];
  private readonly leftArmTendrils: THREE.Group[] = [];

  // VFX meshes
  private readonly bladeTipMesh: THREE.Mesh;
  private readonly bladeGlintMesh: THREE.Mesh;
  private readonly bladeGlintMat: THREE.MeshBasicMaterial;
  private readonly slashTrailMesh: THREE.Mesh;
  private readonly slashTrailMat: THREE.MeshBasicMaterial;
  private readonly abyssAuraMesh: THREE.Mesh;
  private readonly abyssAuraMat: THREE.MeshBasicMaterial;
  private readonly abyssSwirlRing: THREE.Mesh;
  private readonly abyssSwirlMat: THREE.MeshBasicMaterial;

  // World-space shockwave mesh
  private readonly shockwaveMesh: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.45;
  private shockwaveMaxRadius = 3.0;

  // Materials for hit-flash, Abyss tinting & disposal
  private readonly armorMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly bladeEdgeMat: THREE.MeshStandardMaterial;
  private readonly visorGlowMat: THREE.MeshStandardMaterial;
  private readonly oozeMat: THREE.MeshStandardMaterial;
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  // Abyss buff & interrupt state
  private abyssBuffed = false;
  private buffTrigger1Done = false;
  private buffTrigger2Done = false;
  private chargePoiseDamage = 0;
  private pendingInterruptFx = false;
  private chargeParticleAccum = 0;

  // AI & attack state
  private elapsedTime = 0;
  private stateTimer = 0;
  private recoverDuration = 0.72;
  private walkCycle = 0;
  private strafeDir = 1;
  private strafeSwitchTimer = 2.0;
  private chaseMinTimer = 0.42;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private lastAttack: ArtoriasAttackKind | null = null;
  private repeatCount = 0;

  // Cooldowns & per-move helpers
  private flipSlamCooldown = 1.6;
  private thrustCooldown = 1.4;
  private sludgeCooldown = 2.0;

  private totalFlips = 2;
  private currentFlipIndex = -1;
  private flipSlamFired = false;
  private flipLeapSpeed = 12.0;
  private flipImpactPos = new THREE.Vector3();

  private event1Fired = false;
  private event2Fired = false;

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.meleeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.5,
      damage: 28,
      staminaDamage: 30,
      knockback: 8.0,
      isShockwave: false,
      hitId: 0,
    };

    this.shockwaveHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 4.6,
      damage: 38,
      staminaDamage: 44,
      knockback: 12.0,
      isShockwave: true,
      hitId: 0,
    };

    // Materials
    const darkSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b434f,
        roughness: 0.44,
        metalness: 0.78,
      })
    );
    const silverTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x7c8899,
        roughness: 0.36,
        metalness: 0.84,
      })
    );
    const royalBlueMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b468f,
        roughness: 0.68,
        metalness: 0.14,
        side: THREE.DoubleSide,
      })
    );
    const ceruleanClothMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x265cb5,
        roughness: 0.78,
        metalness: 0.08,
        side: THREE.DoubleSide,
      })
    );
    const darkChainMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e222a,
        roughness: 0.72,
        metalness: 0.45,
      })
    );
    this.oozeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x13061f,
        emissive: 0x5c1a99,
        emissiveIntensity: 0.75,
        roughness: 0.55,
        metalness: 0.2,
      })
    );
    this.visorGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8aa8e8,
        emissive: 0x5a82d6,
        emissiveIntensity: 1.5,
        roughness: 0.3,
      })
    );
    const swordSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x292d38,
        roughness: 0.38,
        metalness: 0.85,
      })
    );
    this.bladeEdgeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6c7585,
        emissive: 0x3b1266,
        emissiveIntensity: 0.55,
        roughness: 0.3,
        metalness: 0.88,
      })
    );

    this.armorMaterials.push(
      darkSteelMat,
      silverTrimMat,
      royalBlueMat,
      ceruleanClothMat,
      darkChainMat,
      swordSteelMat
    );

    // Center-of-mass bodyPivot at y=1.55 so front somersaults spin cleanly around torso center
    this.bodyPivot = new THREE.Group();
    this.bodyPivot.position.set(0, 1.55, 0);
    this.group.add(this.bodyPivot);

    this.rigRoot = new THREE.Group();
    this.rigRoot.position.set(0, -1.55, 0);
    this.bodyPivot.add(this.rigRoot);

    // Legs (y = 0 .. 1.32)
    this.leftLeg = this.buildLeg(-0.24, darkSteelMat, silverTrimMat, darkChainMat);
    this.rightLeg = this.buildLeg(0.24, darkSteelMat, silverTrimMat, darkChainMat);

    // Pelvis & tattered royal-blue skirt / tassets
    const pelvisGeo = this.trackGeo(new THREE.BoxGeometry(0.62, 0.24, 0.38));
    const pelvisMesh = new THREE.Mesh(pelvisGeo, darkChainMat);
    pelvisMesh.position.set(0, 1.28, 0);
    this.enableShadows(pelvisMesh);
    this.rigRoot.add(pelvisMesh);

    const frontTabardGeo = this.trackGeo(new THREE.PlaneGeometry(0.36, 0.72));
    const frontTabard = new THREE.Mesh(frontTabardGeo, royalBlueMat);
    frontTabard.position.set(0, 0.98, 0.22);
    frontTabard.rotation.x = -0.06;
    this.enableShadows(frontTabard);
    this.rigRoot.add(frontTabard);

    for (const side of [-1, 1]) {
      const tassetGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.44, 0.34));
      const tasset = new THREE.Mesh(tassetGeo, darkSteelMat);
      tasset.position.set(side * 0.34, 1.12, 0.02);
      tasset.rotation.z = side * 0.14;
      this.enableShadows(tasset);
      this.rigRoot.add(tasset);
    }

    // Torso pivot
    this.torsoPivot = new THREE.Group();
    this.torsoPivot.position.set(0, 1.38, 0);
    this.rigRoot.add(this.torsoPivot);

    const waistGeo = this.trackGeo(new THREE.CylinderGeometry(0.27, 0.24, 0.36, 7));
    const waistMesh = new THREE.Mesh(waistGeo, darkChainMat);
    waistMesh.position.set(0, 0.18, 0);
    this.enableShadows(waistMesh);
    this.torsoPivot.add(waistMesh);

    // Sleek sculpted breastplate
    const chestGeo = this.trackGeo(new THREE.CylinderGeometry(0.41, 0.28, 0.64, 7));
    const chestMesh = new THREE.Mesh(chestGeo, darkSteelMat);
    chestMesh.scale.set(1.12, 1, 0.74);
    chestMesh.position.set(0, 0.64, 0);
    this.enableShadows(chestMesh);
    this.torsoPivot.add(chestMesh);

    // Royal-blue surcoat chest sash & silver breastplate ridge
    const surcoatGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.52, 0.46));
    const surcoatMesh = new THREE.Mesh(surcoatGeo, royalBlueMat);
    surcoatMesh.position.set(0, 0.56, 0.02);
    this.enableShadows(surcoatMesh);
    this.torsoPivot.add(surcoatMesh);

    const chestRidgeGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 0.5, 0.48));
    const chestRidge = new THREE.Mesh(chestRidgeGeo, silverTrimMat);
    chestRidge.position.set(0, 0.66, 0.04);
    this.enableShadows(chestRidge);
    this.torsoPivot.add(chestRidge);

    // Cerulean collar / scarf wrap
    const scarfCollarGeo = this.trackGeo(new THREE.TorusGeometry(0.28, 0.09, 6, 10));
    const scarfCollar = new THREE.Mesh(scarfCollarGeo, ceruleanClothMat);
    scarfCollar.rotation.x = Math.PI * 0.52;
    scarfCollar.position.set(0, 0.96, 0.02);
    this.enableShadows(scarfCollar);
    this.torsoPivot.add(scarfCollar);

    // Flowing tattered cerulean cape (4 articulated segments trailing down back)
    let capeParent: THREE.Object3D = this.torsoPivot;
    for (let i = 0; i < 4; i++) {
      const segPivot = new THREE.Group();
      if (i === 0) {
        segPivot.position.set(0, 0.94, -0.22);
      } else {
        segPivot.position.set(0, -0.44, 0);
      }
      const w = 0.64 - i * 0.06;
      const segGeo = this.trackGeo(new THREE.PlaneGeometry(w, 0.48));
      const segMesh = new THREE.Mesh(segGeo, ceruleanClothMat);
      segMesh.position.set(0, -0.22, 0);
      this.enableShadows(segMesh);
      segPivot.add(segMesh);
      capeParent.add(segPivot);
      this.capeSegments.push(segPivot);
      capeParent = segPivot;
    }

    // Neck & Wolf-Visored Pointed Knight Helm (peaking ~3.3 units)
    this.neckPivot = new THREE.Group();
    this.neckPivot.position.set(0, 0.98, 0);
    this.torsoPivot.add(this.neckPivot);

    const neckGeo = this.trackGeo(new THREE.CylinderGeometry(0.13, 0.16, 0.2, 6));
    const neckMesh = new THREE.Mesh(neckGeo, darkChainMat);
    neckMesh.position.set(0, 0.08, 0);
    this.neckPivot.add(neckMesh);

    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.16, 0.02);
    this.neckPivot.add(this.headPivot);

    // Helm skull + tall pointed crown (~0.75 tall -> top at ~3.29)
    const helmBaseGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.21, 0.34, 7));
    const helmBase = new THREE.Mesh(helmBaseGeo, darkSteelMat);
    helmBase.position.set(0, 0.16, 0);
    this.enableShadows(helmBase);
    this.headPivot.add(helmBase);

    const helmCrownGeo = this.trackGeo(new THREE.ConeGeometry(0.19, 0.52, 6));
    const helmCrown = new THREE.Mesh(helmCrownGeo, silverTrimMat);
    helmCrown.position.set(0, 0.56, -0.02);
    helmCrown.rotation.x = -0.14;
    this.enableShadows(helmCrown);
    this.headPivot.add(helmCrown);

    // Wolf-snout visor pointing forward
    const visorGeo = this.trackGeo(new THREE.ConeGeometry(0.16, 0.42, 5));
    const visorMesh = new THREE.Mesh(visorGeo, silverTrimMat);
    visorMesh.rotation.x = Math.PI * 0.54;
    visorMesh.position.set(0, 0.14, 0.2);
    this.enableShadows(visorMesh);
    this.headPivot.add(visorMesh);

    // Eye visor slit
    const slitGeo = this.trackGeo(new THREE.BoxGeometry(0.2, 0.04, 0.16));
    const slitMesh = new THREE.Mesh(slitGeo, this.visorGlowMat);
    slitMesh.position.set(0, 0.21, 0.17);
    this.headPivot.add(slitMesh);

    // Iconic long flowing royal-blue plume from helm apex
    let plumeParent: THREE.Object3D = this.headPivot;
    for (let i = 0; i < 4; i++) {
      const pPivot = new THREE.Group();
      if (i === 0) {
        pPivot.position.set(0, 0.72, -0.08);
      } else {
        pPivot.position.set(0, 0, -0.34);
      }
      const rTop = 0.08 - i * 0.014;
      const rBot = 0.065 - i * 0.015;
      const pGeo = this.trackGeo(new THREE.ConeGeometry(rTop, 0.38, 5));
      const pMesh = new THREE.Mesh(pGeo, i % 2 === 0 ? royalBlueMat : ceruleanClothMat);
      pMesh.rotation.x = -Math.PI * 0.5;
      pMesh.position.set(0, -0.03 * i, -0.18);
      pMesh.scale.set(1, 1, 0.75 + rBot);
      this.enableShadows(pMesh);
      pPivot.add(pMesh);
      plumeParent.add(pPivot);
      this.plumeSegments.push(pPivot);
      plumeParent = pPivot;
    }

    // Corrupted Limp Left Arm (-X side)
    this.leftShoulderPivot = new THREE.Group();
    this.leftShoulderPivot.position.set(-0.48, 0.86, 0);
    this.torsoPivot.add(this.leftShoulderPivot);

    const leftPauldronGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.34, 6));
    const leftPauldron = new THREE.Mesh(leftPauldronGeo, darkSteelMat);
    leftPauldron.rotation.z = 0.72;
    leftPauldron.position.set(-0.08, 0.02, 0);
    this.enableShadows(leftPauldron);
    this.leftShoulderPivot.add(leftPauldron);

    const leftUpperArmGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.09, 0.52, 6));
    const leftUpperArm = new THREE.Mesh(leftUpperArmGeo, darkSteelMat);
    leftUpperArm.position.set(-0.04, -0.26, 0);
    this.enableShadows(leftUpperArm);
    this.leftShoulderPivot.add(leftUpperArm);

    this.leftElbowPivot = new THREE.Group();
    this.leftElbowPivot.position.set(-0.04, -0.52, 0);
    this.leftShoulderPivot.add(this.leftElbowPivot);

    const leftForearmGeo = this.trackGeo(new THREE.CylinderGeometry(0.095, 0.075, 0.5, 6));
    const leftForearm = new THREE.Mesh(leftForearmGeo, darkChainMat);
    leftForearm.position.set(0, -0.25, 0);
    this.enableShadows(leftForearm);
    this.leftElbowPivot.add(leftForearm);

    const leftGauntletGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.22, 0.16));
    const leftGauntlet = new THREE.Mesh(leftGauntletGeo, silverTrimMat);
    leftGauntlet.position.set(0, -0.54, 0);
    this.enableShadows(leftGauntlet);
    this.leftElbowPivot.add(leftGauntlet);

    // Dark violet-black Abyss ooze tendrils clinging to limp left arm
    for (let i = 0; i < 5; i++) {
      const tendrilPivot = new THREE.Group();
      const yOff = -0.14 - i * 0.12;
      tendrilPivot.position.set(
        (i % 2 === 0 ? -1 : 1) * 0.06,
        yOff,
        (i % 3 === 0 ? 1 : -1) * 0.06
      );
      const tGeo = this.trackGeo(new THREE.ConeGeometry(0.048, 0.34 + (i % 2) * 0.12, 5));
      const tMesh = new THREE.Mesh(tGeo, this.oozeMat);
      tMesh.rotation.x = Math.PI;
      tMesh.position.set(0, -0.16, 0);
      tendrilPivot.add(tMesh);
      this.leftElbowPivot.add(tendrilPivot);
      this.leftArmTendrils.push(tendrilPivot);
    }

    // Right Arm (+X side) & Ornate Abyss Greatsword
    this.rightShoulderPivot = new THREE.Group();
    this.rightShoulderPivot.position.set(0.48, 0.88, 0);
    this.torsoPivot.add(this.rightShoulderPivot);

    const rightPauldronGeo = this.trackGeo(new THREE.ConeGeometry(0.26, 0.38, 6));
    const rightPauldron = new THREE.Mesh(rightPauldronGeo, silverTrimMat);
    rightPauldron.rotation.z = -0.68;
    rightPauldron.position.set(0.08, 0.04, 0);
    this.enableShadows(rightPauldron);
    this.rightShoulderPivot.add(rightPauldron);

    const rightUpperArmGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.1, 0.54, 6));
    const rightUpperArm = new THREE.Mesh(rightUpperArmGeo, darkSteelMat);
    rightUpperArm.position.set(0.04, -0.27, 0);
    this.enableShadows(rightUpperArm);
    this.rightShoulderPivot.add(rightUpperArm);

    this.rightElbowPivot = new THREE.Group();
    this.rightElbowPivot.position.set(0.04, -0.54, 0);
    this.rightShoulderPivot.add(this.rightElbowPivot);

    const rightForearmGeo = this.trackGeo(new THREE.CylinderGeometry(0.1, 0.085, 0.5, 6));
    const rightForearm = new THREE.Mesh(rightForearmGeo, silverTrimMat);
    rightForearm.position.set(0, -0.25, 0);
    this.enableShadows(rightForearm);
    this.rightElbowPivot.add(rightForearm);

    // Sword pivot at right hand; blade extends forward along +Z
    this.swordPivot = new THREE.Group();
    this.swordPivot.position.set(0, -0.54, 0.04);
    this.rightElbowPivot.add(this.swordPivot);

    // Hilt & pommel
    const gripGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.44, 6));
    const gripMesh = new THREE.Mesh(gripGeo, darkChainMat);
    gripMesh.rotation.x = Math.PI * 0.5;
    gripMesh.position.set(0, 0, -0.14);
    this.swordPivot.add(gripMesh);

    const pommelGeo = this.trackGeo(new THREE.OctahedronGeometry(0.085, 0));
    const pommelMesh = new THREE.Mesh(pommelGeo, silverTrimMat);
    pommelMesh.position.set(0, 0, -0.38);
    this.swordPivot.add(pommelMesh);

    // Ornate swept crossguard
    const guardGeo = this.trackGeo(new THREE.BoxGeometry(0.58, 0.08, 0.1));
    const guardMesh = new THREE.Mesh(guardGeo, silverTrimMat);
    guardMesh.position.set(0, 0, 0.08);
    this.enableShadows(guardMesh);
    this.swordPivot.add(guardMesh);

    // Long Abyss Greatsword blade (~2.35 units past guard)
    const bladeCoreGeo = this.trackGeo(new THREE.BoxGeometry(0.05, 0.16, 2.05));
    const bladeCore = new THREE.Mesh(bladeCoreGeo, swordSteelMat);
    bladeCore.position.set(0, 0, 1.12);
    this.enableShadows(bladeCore);
    this.swordPivot.add(bladeCore);

    const bladeEdgeGeo = this.trackGeo(new THREE.BoxGeometry(0.024, 0.22, 1.98));
    const bladeEdge = new THREE.Mesh(bladeEdgeGeo, this.bladeEdgeMat);
    bladeEdge.position.set(0, 0, 1.12);
    this.swordPivot.add(bladeEdge);

    const bladePointGeo = this.trackGeo(new THREE.ConeGeometry(0.11, 0.44, 4));
    const bladePoint = new THREE.Mesh(bladePointGeo, this.bladeEdgeMat);
    bladePoint.rotation.x = Math.PI * 0.5;
    bladePoint.scale.set(0.35, 1, 1);
    bladePoint.position.set(0, 0, 2.34);
    this.enableShadows(bladePoint);
    this.swordPivot.add(bladePoint);

    // Exact tip anchor for hitbox & glint sync
    this.swordTipAnchor = new THREE.Object3D();
    this.swordTipAnchor.position.set(0, 0, 2.35);
    this.swordPivot.add(this.swordTipAnchor);

    // Dark-violet telegraph glint at tip
    const tipGlintGeo = this.trackGeo(new THREE.OctahedronGeometry(0.24, 0));
    const tipGlintMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xd088ff,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.bladeTipMesh = new THREE.Mesh(tipGlintGeo, tipGlintMat);
    this.bladeTipMesh.position.set(0, 0, 2.35);
    this.bladeTipMesh.visible = false;
    this.swordPivot.add(this.bladeTipMesh);

    const glintRingGeo = this.trackGeo(new THREE.RingGeometry(0.22, 0.52, 8));
    this.bladeGlintMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x9b4dff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    this.bladeGlintMesh = new THREE.Mesh(glintRingGeo, this.bladeGlintMat);
    this.bladeGlintMesh.position.set(0, 0, 2.35);
    this.bladeGlintMesh.visible = false;
    this.swordPivot.add(this.bladeGlintMesh);

    // Crescent slash trail around body
    const slashTrailGeo = this.trackGeo(
      new THREE.RingGeometry(1.75, 3.25, 22, 1, -Math.PI * 0.42, Math.PI * 1.15)
    );
    this.slashTrailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x8d3dff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    this.slashTrailMesh = new THREE.Mesh(slashTrailGeo, this.slashTrailMat);
    this.slashTrailMesh.rotation.x = Math.PI * 0.5;
    this.slashTrailMesh.position.set(0, -0.05, 0);
    this.slashTrailMesh.visible = false;
    this.bodyPivot.add(this.slashTrailMesh);

    // Abyss Buff Aura Mesh around Artorias
    const auraGeo = this.trackGeo(new THREE.IcosahedronGeometry(1.55, 1));
    this.abyssAuraMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x6a1fd1,
        wireframe: true,
        transparent: true,
        opacity: 0,
      })
    );
    this.abyssAuraMesh = new THREE.Mesh(auraGeo, this.abyssAuraMat);
    this.abyssAuraMesh.position.set(0, 0.05, 0);
    this.abyssAuraMesh.visible = false;
    this.bodyPivot.add(this.abyssAuraMesh);

    const swirlGeo = this.trackGeo(new THREE.TorusGeometry(1.35, 0.14, 6, 16));
    this.abyssSwirlMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x2c074f,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    this.abyssSwirlRing = new THREE.Mesh(swirlGeo, this.abyssSwirlMat);
    this.abyssSwirlRing.rotation.x = Math.PI * 0.5;
    this.abyssSwirlRing.position.set(0, -1.35, 0);
    this.abyssSwirlRing.visible = false;
    this.bodyPivot.add(this.abyssSwirlRing);

    // World-space shockwave ring mesh
    const shockwaveGeo = this.trackGeo(new THREE.RingGeometry(0.62, 1.0, 28));
    this.shockwaveMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x8c38ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    this.shockwaveMesh = new THREE.Mesh(shockwaveGeo, this.shockwaveMat);
    this.shockwaveMesh.rotation.x = -Math.PI * 0.5;
    this.shockwaveMesh.visible = false;
    scene.add(this.shockwaveMesh);

    // 3 world-space Abyss Sludge projectile meshes
    const sludgeGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.42, 0));
    for (let i = 0; i < SLUDGE_COUNT; i++) {
      const sludgeMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x160524,
          emissive: 0x7c2ae8,
          emissiveIntensity: 1.4,
          roughness: 0.45,
        })
      );
      const mesh = new THREE.Mesh(sludgeGeo, sludgeMat);
      mesh.castShadow = true;
      mesh.visible = false;
      scene.add(mesh);

      this.sludgeProjectiles.push({
        mesh,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        age: 0,
        active: false,
        hitbox: {
          active: false,
          origin: new THREE.Vector3(),
          radius: 0.85,
          damage: 22,
          staminaDamage: 20,
          knockback: 5.0,
          isShockwave: false,
          hitId: 0,
        },
      });
    }

    this.reset();
    scene.add(this.group);
  }

  private buildLeg(
    xOffset: number,
    steelMat: THREE.MeshStandardMaterial,
    trimMat: THREE.MeshStandardMaterial,
    chainMat: THREE.MeshStandardMaterial
  ): LegRig {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(xOffset, 1.24, 0);
    this.rigRoot.add(hipPivot);

    const thighGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.12, 0.58, 6));
    const thigh = new THREE.Mesh(thighGeo, chainMat);
    thigh.position.set(0, -0.28, 0);
    this.enableShadows(thigh);
    hipPivot.add(thigh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.58, 0);
    hipPivot.add(kneePivot);

    const kneeGuardGeo = this.trackGeo(new THREE.ConeGeometry(0.13, 0.2, 5));
    const kneeGuard = new THREE.Mesh(kneeGuardGeo, trimMat);
    kneeGuard.rotation.x = Math.PI * 0.42;
    kneeGuard.position.set(0, 0.02, 0.11);
    this.enableShadows(kneeGuard);
    kneePivot.add(kneeGuard);

    const greaveGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.095, 0.58, 6));
    const greave = new THREE.Mesh(greaveGeo, steelMat);
    greave.position.set(0, -0.3, 0);
    this.enableShadows(greave);
    kneePivot.add(greave);

    const sabatonGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.11, 0.34));
    const sabaton = new THREE.Mesh(sabatonGeo, trimMat);
    sabaton.position.set(0, -0.61, 0.08);
    this.enableShadows(sabaton);
    kneePivot.add(sabaton);

    return { hipPivot, kneePivot };
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMaterials.push(mat);
    return mat;
  }

  private enableShadows(mesh: THREE.Mesh): void {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }

  public getTargets(): BossTarget[] {
    return [
      {
        id: this.id,
        position: this.group.position.clone(),
        radius: this.radius,
        lockOnPoint: new THREE.Vector3(
          this.group.position.x,
          this.group.position.y + 2.1,
          this.group.position.z
        ),
        isAlive: !this.isDead,
      },
    ];
  }

  public getActiveHitboxes(): AttackHitbox[] {
    if (this.isDead) return [];
    const out: AttackHitbox[] = [];
    if (this.meleeHitbox.active) {
      out.push(this.meleeHitbox);
    }
    if (this.shockwaveHitbox.active) {
      out.push(this.shockwaveHitbox);
    }
    for (const proj of this.sludgeProjectiles) {
      if (proj.active && proj.hitbox.active) {
        out.push(proj.hitbox);
      }
    }
    return out;
  }

  public resolveArenaCollision(
    resolveCircle: (pos: THREE.Vector3, radius: number) => void
  ): void {
    resolveCircle(this.group.position, this.radius);
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.phase = 1;
    this.isDead = false;
    this.abyssBuffed = false;
    this.buffTrigger1Done = false;
    this.buffTrigger2Done = false;
    this.chargePoiseDamage = 0;
    this.pendingInterruptFx = false;
    this.chargeParticleAccum = 0;

    this.position.set(0, 0, -10);
    this.rotationY = 0;
    this.group.rotation.y = 0;

    this.state = 'chase';
    this.stateTimer = 0;
    this.elapsedTime = 0;
    this.recoverDuration = 0.72;
    this.walkCycle = 0;
    this.strafeDir = 1;
    this.strafeSwitchTimer = 2.0;
    this.chaseMinTimer = 0.42;
    this.hitFlashTimer = 0;
    this.lastAttack = null;
    this.repeatCount = 0;

    this.flipSlamCooldown = 1.6;
    this.thrustCooldown = 1.4;
    this.sludgeCooldown = 2.0;

    this.totalFlips = 2;
    this.currentFlipIndex = -1;
    this.flipSlamFired = false;
    this.flipLeapSpeed = 12.0;
    this.event1Fired = false;
    this.event2Fired = false;

    this.clearMeleeHitbox();
    this.shockwaveHitbox.active = false;
    this.shockwaveHitboxTimer = 0;
    this.clearSludgeProjectiles();

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;

    this.bladeTipMesh.visible = false;
    this.bladeGlintMesh.visible = false;
    this.bladeGlintMat.opacity = 0;
    this.slashTrailMesh.visible = false;
    this.slashTrailMat.opacity = 0;
    this.abyssAuraMesh.visible = false;
    this.abyssAuraMat.opacity = 0;
    this.abyssSwirlRing.visible = false;
    this.abyssSwirlMat.opacity = 0;

    this.bodyPivot.position.set(0, 1.55, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoPivot.rotation.set(0.12, 0, 0);
    this.neckPivot.rotation.set(0.08, 0, 0);
    this.headPivot.rotation.set(0, 0, 0);

    this.leftShoulderPivot.rotation.set(0.18, 0, -0.14);
    this.leftElbowPivot.rotation.set(-0.22, 0.25, -0.15);
    this.rightShoulderPivot.rotation.set(0.24, 0, -0.16);
    this.rightElbowPivot.rotation.set(-0.55, 0, 0);
    this.swordPivot.rotation.set(0.45, 0, 0);

    this.leftLeg.hipPivot.rotation.set(0, 0, 0);
    this.leftLeg.kneePivot.rotation.set(0, 0, 0);
    this.rightLeg.hipPivot.rotation.set(0, 0, 0);
    this.rightLeg.kneePivot.rotation.set(0, 0, 0);

    this.visorGlowMat.emissiveIntensity = 1.5;
    this.bladeEdgeMat.emissiveIntensity = 0.55;
    this.oozeMat.emissiveIntensity = 0.75;
    this.setArmorEmissive(0x000000, 0);
    this.group.updateMatrixWorld(true);
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsedTime += clampedDt;
    this.updateShockwaveVisual(clampedDt);
    this.updateSludgeProjectiles(clampedDt, onParticle);

    if (this.shockwaveHitboxTimer > 0) {
      this.shockwaveHitboxTimer = Math.max(0, this.shockwaveHitboxTimer - clampedDt);
      if (this.shockwaveHitboxTimer <= 0) {
        this.shockwaveHitbox.active = false;
      }
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - clampedDt);
    }

    if (this.isDead || this.state === 'dead') {
      this.isDead = true;
      this.state = 'dead';
      this.clearMeleeHitbox();
      this.shockwaveHitbox.active = false;
      this.deactivateSludgeHitboxes();
      this.bladeTipMesh.visible = false;
      this.bladeGlintMesh.visible = false;
      this.slashTrailMesh.visible = false;
      this.abyssAuraMesh.visible = false;
      this.abyssSwirlRing.visible = false;
      this.stateTimer += clampedDt;
      this.animateDead();
      this.group.position.y = Math.max(0, this.position.y);
      this.group.rotation.y = this.rotationY;
      this.group.updateMatrixWorld(true);
      return;
    }

    // Emit delayed interrupt FX when poise break occurred inside takeDamage()
    if (this.pendingInterruptFx) {
      this.pendingInterruptFx = false;
      sound.playBossSlam();
      onParticle?.(
        new THREE.Vector3(this.position.x, this.position.y + 1.6, this.position.z),
        0xcbf7ff,
        28,
        8.0
      );
    }

    // Cooldowns
    if (this.flipSlamCooldown > 0) {
      this.flipSlamCooldown = Math.max(0, this.flipSlamCooldown - clampedDt);
    }
    if (this.thrustCooldown > 0) {
      this.thrustCooldown = Math.max(0, this.thrustCooldown - clampedDt);
    }
    if (this.sludgeCooldown > 0) {
      this.sludgeCooldown = Math.max(0, this.sludgeCooldown - clampedDt);
    }

    // Check Abyss Buff HP triggers (<= 65% and <= 32%) when idle/chase/recover
    if (
      this.state === 'idle' ||
      this.state === 'chase' ||
      this.state === 'recover'
    ) {
      if (!this.buffTrigger1Done && this.hp <= this.maxHp * 0.65) {
        this.buffTrigger1Done = true;
        this.enterBuffCharge();
      } else if (!this.buffTrigger2Done && this.hp <= this.maxHp * 0.32) {
        this.buffTrigger2Done = true;
        this.enterBuffCharge();
      }
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));
    const speedMult = this.abyssBuffed ? 1.18 : 1.0;

    switch (this.state) {
      case 'idle': {
        this.clearMeleeHitbox();
        this.state = 'chase';
        this.stateTimer = 0;
        break;
      }

      case 'chase': {
        this.clearMeleeHitbox();
        this.position.y = 0;
        this.stateTimer += clampedDt;
        this.chaseMinTimer = Math.max(0, this.chaseMinTimer - clampedDt);
        this.strafeSwitchTimer -= clampedDt;
        if (this.strafeSwitchTimer <= 0) {
          this.strafeDir *= -1;
          this.strafeSwitchTimer = 1.6 + Math.random() * 1.2;
        }

        const turnRate = this.abyssBuffed ? TURN_SPEED_BUFFED : TURN_SPEED_NORMAL;
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, turnRate * clampedDt);

        const moveSpeed = this.abyssBuffed ? MOVE_SPEED_BUFFED : MOVE_SPEED_NORMAL;
        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        const rightX = Math.cos(this.rotationY);
        const rightZ = -Math.sin(this.rotationY);

        if (dist > 6.6) {
          this.position.x += fwdX * moveSpeed * 1.15 * clampedDt;
          this.position.z += fwdZ * moveSpeed * 1.15 * clampedDt;
          this.walkCycle += clampedDt * (this.abyssBuffed ? 9.8 : 8.2);
        } else if (dist > 3.6) {
          this.position.x +=
            (fwdX * 0.56 + rightX * this.strafeDir * 0.78) * moveSpeed * clampedDt;
          this.position.z +=
            (fwdZ * 0.56 + rightZ * this.strafeDir * 0.78) * moveSpeed * clampedDt;
          this.walkCycle += clampedDt * 7.2;
        } else {
          this.position.x += rightX * this.strafeDir * moveSpeed * 0.65 * clampedDt;
          this.position.z += rightZ * this.strafeDir * moveSpeed * 0.65 * clampedDt;
          this.walkCycle += clampedDt * 6.0;
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'abyss_buff_charge': {
        this.clearMeleeHitbox();
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.28) {
          // Agile leap backward away from player
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 7.0 * clampedDt);
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x -= fwdX * 14.5 * clampedDt;
          this.position.z -= fwdZ * 14.5 * clampedDt;
          this.position.y = Math.sin((t / 0.28) * Math.PI) * 0.95;

          if (!this.event1Fired && t >= 0.14) {
            this.event1Fired = true;
            sound.playBossRoar();
          }
        } else {
          // Kneeling stationary while dark-purple Abyss energy builds up
          this.position.y = 0;
          if (!this.event1Fired) {
            this.event1Fired = true;
            sound.playBossRoar();
          }
          this.chargeParticleAccum += clampedDt;
          while (this.chargeParticleAccum >= 0.08) {
            this.chargeParticleAccum -= 0.08;
            onParticle?.(
              new THREE.Vector3(
                this.position.x + (Math.random() - 0.5) * 1.4,
                0.5 + Math.random() * 1.4,
                this.position.z + (Math.random() - 0.5) * 1.4
              ),
              0x7c2ae8,
              4,
              4.2
            );
          }
        }

        if (t >= BUFF_CHARGE_DURATION) {
          // Uninterrupted! Detonate dark Abyss shockwave & activate Abyss Buff
          this.position.y = 0;
          this.abyssBuffed = true;
          this.phase = 2;

          const blastOrigin = new THREE.Vector3(this.position.x, 0.2, this.position.z);
          this.shockwaveHitbox.active = true;
          this.shockwaveHitbox.origin.copy(blastOrigin);
          this.shockwaveHitbox.radius = 4.6;
          this.shockwaveHitbox.damage = 38;
          this.shockwaveHitbox.staminaDamage = 44;
          this.shockwaveHitbox.knockback = 12.0;
          this.shockwaveHitbox.isShockwave = true;
          this.shockwaveHitbox.hitId = ++this.hitIdCounter;
          this.shockwaveHitboxTimer = 0.18;

          sound.playBossSlam();
          sound.playBossRoar();
          this.spawnShockwave(blastOrigin, 4.9, 0.54, 0x7c2ae8);
          onShockwave?.(blastOrigin.clone(), 4.6, 1.15);
          onParticle?.(
            new THREE.Vector3(this.position.x, 1.4, this.position.z),
            0x8c38ff,
            34,
            9.2
          );

          this.enterRecover(0.55);
        }
        break;
      }

      case 'staggered': {
        this.clearMeleeHitbox();
        this.position.y = 0;
        this.stateTimer += clampedDt;
        if (this.stateTimer >= STAGGER_DURATION) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = 0.35;
        }
        break;
      }

      case 'triple_flip_slam': {
        this.stateTimer += clampedDt * speedMult;
        const t = this.stateTimer;
        const flipIdx = Math.min(this.totalFlips - 1, Math.floor(t / FLIP_CYCLE_DURATION));
        const ft = t - flipIdx * FLIP_CYCLE_DURATION;

        // Per-flip initialization
        if (flipIdx !== this.currentFlipIndex) {
          this.currentFlipIndex = flipIdx;
          this.flipSlamFired = false;
          this.meleeHitbox.hitId = ++this.hitIdCounter;
          // Calibrate leap speed to land near player
          this.flipLeapSpeed = THREE.MathUtils.clamp((dist - 1.6) / 0.42, 8.5, 22.0);
        }

        if (ft < 0.22) {
          // 0.00..0.22s: crouch & aim at player (NO hitbox)
          this.position.y = 0;
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 9.0 * clampedDt);
          this.flipLeapSpeed = THREE.MathUtils.clamp((dist - 1.6) / 0.42, 8.5, 22.0);
        } else if (ft < 0.64) {
          // 0.22..0.64s: high front-somersault leap toward player (NO hitbox!)
          const p = (ft - 0.22) / 0.42;
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * this.flipLeapSpeed * speedMult * clampedDt;
          this.position.z += fwdZ * this.flipLeapSpeed * speedMult * clampedDt;
          this.position.y = Math.sin(p * Math.PI) * 3.6;
        } else {
          // 0.64..0.88s: sword crashes into floor (slam FX at 0.64s)
          this.position.y = 0;
          if (!this.flipSlamFired && ft >= 0.64) {
            this.flipSlamFired = true;
            this.forwardVec.set(Math.sin(this.rotationY), 0, Math.cos(this.rotationY));
            this.flipImpactPos.set(
              this.position.x + this.forwardVec.x * 2.2,
              0.12,
              this.position.z + this.forwardVec.z * 2.2
            );
            sound.playBossSlam();
            this.spawnShockwave(this.flipImpactPos, 2.55, 0.38, 0x9b4dff);
            onShockwave?.(this.flipImpactPos.clone(), 2.4, 0.85);
            onParticle?.(this.flipImpactPos.clone(), 0x9b5cff, 18, 6.8);
          }
        }

        if (t >= this.totalFlips * FLIP_CYCLE_DURATION) {
          this.position.y = 0;
          this.clearMeleeHitbox();
          this.flipSlamCooldown = this.abyssBuffed ? 4.2 : 5.4;
          this.enterRecover(0.95);
        }
        break;
      }

      case 'sliding_thrust': {
        this.stateTimer += clampedDt * speedMult;
        const t = this.stateTimer;
        this.position.y = 0;

        if (t < 0.44) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 7.5 * clampedDt);
        }

        if (t >= 0.52 && t <= 0.86) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          const slideSpeed = (this.abyssBuffed ? 27.5 : 24.5) * speedMult;
          this.position.x += fwdX * slideSpeed * clampedDt;
          this.position.z += fwdZ * slideSpeed * clampedDt;

          if (!this.event1Fired) {
            this.event1Fired = true;
            sound.playSwordSwing(true);
            onParticle?.(
              new THREE.Vector3(this.position.x, 0.3, this.position.z),
              0x7c2ae8,
              12,
              4.8
            );
          }
        }

        if (t >= 0.88) {
          this.clearMeleeHitbox();
          this.thrustCooldown = this.abyssBuffed ? 3.4 : 4.4;
          this.enterRecover(0.78);
        }
        break;
      }

      case 'whirl_slash': {
        this.stateTimer += clampedDt * speedMult;
        const t = this.stateTimer;
        this.position.y = 0;

        if (t < 0.42) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 5.2 * clampedDt);
        }

        if (t >= 0.52 && t <= 0.80) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 6.2 * speedMult * clampedDt;
          this.position.z += fwdZ * 6.2 * speedMult * clampedDt;

          if (!this.event1Fired) {
            this.event1Fired = true;
            sound.playSwordSwing(true);
          }
        }

        if (t >= 0.82) {
          this.clearMeleeHitbox();
          this.enterRecover(0.65);
        }
        break;
      }

      case 'abyss_sludge': {
        this.stateTimer += clampedDt * speedMult;
        const t = this.stateTimer;
        this.position.y = 0;

        if (t < 0.46) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 6.2 * clampedDt);
          if (!this.event2Fired && t >= 0.22) {
            this.event2Fired = true;
            onParticle?.(
              new THREE.Vector3(this.position.x, 1.35, this.position.z),
              0x7c2ae8,
              10,
              3.5
            );
          }
        }

        if (!this.event1Fired && t >= 0.48) {
          this.event1Fired = true;
          sound.playSwordSwing(false);
          this.fireSludgeVolley();
          onParticle?.(
            new THREE.Vector3(
              this.position.x + Math.sin(this.rotationY) * 1.2,
              1.3,
              this.position.z + Math.cos(this.rotationY) * 1.2
            ),
            0x6a1fd1,
            14,
            5.5
          );
        }

        if (t >= 0.64) {
          this.clearMeleeHitbox();
          this.sludgeCooldown = this.abyssBuffed ? 3.8 : 4.8;
          this.enterRecover(0.62);
        }
        break;
      }

      case 'recover': {
        this.clearMeleeHitbox();
        this.position.y = 0;
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.abyssBuffed ? 0.26 : 0.4;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;

    this.updateVisuals(clampedDt, speedMult);
    this.group.updateMatrixWorld(true);
    this.syncHitboxes();
  }

  private trySelectAttack(dist: number, angleDiff: number): void {
    const candidates: ArtoriasAttackKind[] = [];

    if (dist < 5.6 && angleDiff < Math.PI * 0.72) {
      candidates.push('whirl_slash');
    }
    if (
      this.flipSlamCooldown <= 0 &&
      dist >= 3.2 &&
      dist <= 13.0 &&
      angleDiff < Math.PI * 0.6
    ) {
      candidates.push('triple_flip_slam');
    }
    if (
      this.thrustCooldown <= 0 &&
      dist >= 5.5 &&
      dist <= 13.5 &&
      angleDiff < Math.PI * 0.48
    ) {
      candidates.push('sliding_thrust');
    }
    if (
      this.sludgeCooldown <= 0 &&
      dist >= 4.5 &&
      dist <= 10.0 &&
      angleDiff < Math.PI * 0.55
    ) {
      candidates.push('abyss_sludge');
    }

    if (candidates.length === 0) {
      if (dist < 5.6) {
        candidates.push('whirl_slash');
      } else {
        return;
      }
    }

    let pool = candidates;
    if (this.lastAttack && this.repeatCount >= 1 && candidates.length > 1) {
      pool = candidates.filter((c) => c !== this.lastAttack);
    }

    const chosen = pool[Math.floor(Math.random() * pool.length)];
    if (chosen === this.lastAttack) {
      this.repeatCount += 1;
    } else {
      this.lastAttack = chosen;
      this.repeatCount = 0;
    }

    this.startAttack(chosen);
  }

  private startAttack(kind: ArtoriasAttackKind): void {
    this.state = kind;
    this.stateTimer = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.clearMeleeHitbox();

    if (kind === 'triple_flip_slam') {
      this.totalFlips = this.phase === 2 || this.abyssBuffed ? 3 : 2;
      this.currentFlipIndex = -1;
      this.flipSlamFired = false;
    } else {
      this.meleeHitbox.hitId = ++this.hitIdCounter;
    }
  }

  private enterBuffCharge(): void {
    this.state = 'abyss_buff_charge';
    this.stateTimer = 0;
    this.chargePoiseDamage = 0;
    this.chargeParticleAccum = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.clearMeleeHitbox();
  }

  private enterRecover(duration: number): void {
    this.state = 'recover';
    this.stateTimer = 0;
    this.recoverDuration = duration;
    this.clearMeleeHitbox();
  }

  private fireSludgeVolley(): void {
    const volleyHitId = ++this.hitIdCounter;
    const dmg = Math.round(22 * (this.abyssBuffed ? 1.25 : 1.0));
    const spreadAngles = [-0.26, 0, 0.26];

    const spawnX = this.position.x + Math.sin(this.rotationY) * 1.1;
    const spawnZ = this.position.z + Math.cos(this.rotationY) * 1.1;

    for (let i = 0; i < this.sludgeProjectiles.length; i++) {
      const proj = this.sludgeProjectiles[i];
      const yaw = this.rotationY + spreadAngles[i];
      proj.active = true;
      proj.age = 0;
      proj.position.set(spawnX, 1.15, spawnZ);
      proj.velocity.set(Math.sin(yaw) * SLUDGE_SPEED, 0, Math.cos(yaw) * SLUDGE_SPEED);
      proj.mesh.position.copy(proj.position);
      proj.mesh.scale.setScalar(1.0);
      proj.mesh.visible = true;

      proj.hitbox.active = true;
      proj.hitbox.origin.copy(proj.position);
      proj.hitbox.radius = 0.85;
      proj.hitbox.damage = dmg;
      proj.hitbox.staminaDamage = 20;
      proj.hitbox.knockback = 5.0;
      proj.hitbox.isShockwave = false;
      proj.hitbox.hitId = volleyHitId;
    }
  }

  private updateSludgeProjectiles(
    dt: number,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    for (const proj of this.sludgeProjectiles) {
      if (!proj.active) continue;
      proj.age += dt;
      proj.position.addScaledVector(proj.velocity, dt);
      proj.mesh.position.copy(proj.position);
      proj.mesh.rotation.x += dt * 7.5;
      proj.mesh.rotation.y += dt * 6.2;

      proj.hitbox.origin.copy(proj.position);
      proj.hitbox.active = proj.age < SLUDGE_LIFETIME;

      if (proj.age >= SLUDGE_LIFETIME) {
        proj.active = false;
        proj.hitbox.active = false;
        proj.mesh.visible = false;
        onParticle?.(proj.position.clone(), 0x5c1a99, 7, 3.2);
      }
    }
  }

  private clearSludgeProjectiles(): void {
    for (const proj of this.sludgeProjectiles) {
      proj.active = false;
      proj.age = 0;
      proj.hitbox.active = false;
      proj.mesh.visible = false;
    }
  }

  private deactivateSludgeHitboxes(): void {
    for (const proj of this.sludgeProjectiles) {
      proj.hitbox.active = false;
    }
  }

  private syncHitboxes(): void {
    const dmgMult = this.abyssBuffed ? 1.25 : 1.0;
    const t = this.stateTimer;

    if (this.state === 'triple_flip_slam') {
      const flipIdx = Math.min(this.totalFlips - 1, Math.floor(t / FLIP_CYCLE_DURATION));
      const ft = t - flipIdx * FLIP_CYCLE_DURATION;
      // Strict synchronization: NEVER active during crouch (0..0.22) or somersault (0.22..0.64)
      if (ft >= 0.64 && ft <= 0.78) {
        this.forwardVec.set(Math.sin(this.rotationY), 0, Math.cos(this.rotationY));
        this.meleeHitbox.active = true;
        this.meleeHitbox.origin.set(
          this.position.x + this.forwardVec.x * 2.2,
          0.65,
          this.position.z + this.forwardVec.z * 2.2
        );
        this.meleeHitbox.radius = 2.05;
        this.meleeHitbox.damage = Math.round(34 * dmgMult);
        this.meleeHitbox.staminaDamage = 40;
        this.meleeHitbox.knockback = 9.5;
        this.meleeHitbox.isShockwave = false;
      } else {
        this.clearMeleeHitbox();
      }
      return;
    }

    if (this.state === 'sliding_thrust') {
      if (t >= 0.56 && t <= 0.84) {
        this.swordTipAnchor.getWorldPosition(this.swordTipPos);
        this.meleeHitbox.active = true;
        this.meleeHitbox.origin.copy(this.swordTipPos);
        this.meleeHitbox.radius = 1.45;
        this.meleeHitbox.damage = Math.round(34 * dmgMult);
        this.meleeHitbox.staminaDamage = 36;
        this.meleeHitbox.knockback = 9.0;
        this.meleeHitbox.isShockwave = false;
      } else {
        this.clearMeleeHitbox();
      }
      return;
    }

    if (this.state === 'whirl_slash') {
      if (t >= 0.55 && t <= 0.78) {
        this.swordTipAnchor.getWorldPosition(this.swordTipPos);
        this.meleeHitbox.active = true;
        this.meleeHitbox.origin.copy(this.swordTipPos);
        this.meleeHitbox.radius = 1.55;
        this.meleeHitbox.damage = Math.round(28 * dmgMult);
        this.meleeHitbox.staminaDamage = 30;
        this.meleeHitbox.knockback = 8.0;
        this.meleeHitbox.isShockwave = false;
      } else {
        this.clearMeleeHitbox();
      }
      return;
    }

    this.clearMeleeHitbox();
  }

  private clearMeleeHitbox(): void {
    this.meleeHitbox.active = false;
  }

  public takeDamage(amount: number, isHeavy: boolean, targetId?: string): boolean {
    if (this.isDead || this.state === 'dead') return false;
    if (targetId && targetId !== this.id) return false;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = isHeavy ? 0.18 : 0.11;

    if (this.hp <= 0) {
      this.hp = 0;
      this.isDead = true;
      this.state = 'dead';
      this.stateTimer = 0;
      this.clearMeleeHitbox();
      this.shockwaveHitbox.active = false;
      this.deactivateSludgeHitboxes();
      this.bladeTipMesh.visible = false;
      this.bladeGlintMesh.visible = false;
      this.slashTrailMesh.visible = false;
      this.abyssAuraMesh.visible = false;
      this.abyssSwirlRing.visible = false;
      return true;
    }

    // Track poise damage during interruptible Abyss Buff charge
    if (this.state === 'abyss_buff_charge') {
      this.chargePoiseDamage += isHeavy ? Math.max(120, amount) : amount;
      if (this.chargePoiseDamage >= BUFF_POISE_THRESHOLD) {
        this.state = 'staggered';
        this.stateTimer = 0;
        this.position.y = 0;
        this.clearMeleeHitbox();
        this.pendingInterruptFx = true;
      }
    }

    return false;
  }

  private spawnShockwave(
    origin: THREE.Vector3,
    maxRadius: number,
    duration: number,
    colorHex: number
  ): void {
    this.shockwaveActive = true;
    this.shockwaveTimer = 0;
    this.shockwaveDuration = duration;
    this.shockwaveMaxRadius = maxRadius;
    this.shockwaveMesh.position.set(origin.x, 0.08, origin.z);
    this.shockwaveMesh.scale.set(0.35, 0.35, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMat.color.setHex(colorHex);
    this.shockwaveMat.opacity = 0.9;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveActive) return;
    this.shockwaveTimer += dt;
    const p = Math.min(1, this.shockwaveTimer / this.shockwaveDuration);
    const eased = 1 - Math.pow(1 - p, 2);
    const rScale = 0.35 + eased * (this.shockwaveMaxRadius - 0.35);
    this.shockwaveMesh.scale.set(rScale, rScale, 1);
    this.shockwaveMat.opacity = (1 - p) * 0.9;
    if (p >= 1) {
      this.shockwaveActive = false;
      this.shockwaveMesh.visible = false;
    }
  }

  private setArmorEmissive(color: number, intensity: number): void {
    for (const mat of this.armorMaterials) {
      mat.emissive.setHex(color);
      mat.emissiveIntensity = intensity;
    }
  }

  private updateVisuals(dt: number, speedMult: number): void {
    // Hit flash or subtle Abyss buff tint
    if (this.hitFlashTimer > 0) {
      this.setArmorEmissive(0xffffff, 0.72 * (this.hitFlashTimer / 0.18));
    } else if (this.abyssBuffed) {
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * 7.5);
      this.setArmorEmissive(0x3a0c6e, 0.22 + pulse * 0.16);
    } else {
      this.setArmorEmissive(0x000000, 0);
    }

    this.bladeEdgeMat.emissiveIntensity = this.abyssBuffed ? 1.45 : 0.55;
    this.visorGlowMat.emissiveIntensity = this.abyssBuffed ? 2.4 : 1.5;
    this.oozeMat.emissiveIntensity = this.abyssBuffed ? 1.55 : 0.75;

    // Default wolf-knight hunched battle stance
    let bodyY = 1.55;
    let bodyPitch = 0;
    let bodyYaw = 0;
    let bodyRoll = 0;
    let torsoPitch = 0.14;
    let neckPitch = 0.08;
    let headPitch = 0;

    // Limp left arm hangs slack at his side
    let leftShoulderX = 0.18;
    let leftShoulderZ = -0.14;
    let leftElbowX = -0.22;

    // Right arm carries Abyss Greatsword across/behind right side
    let rightShoulderX = 0.26;
    let rightShoulderY = 0;
    let rightShoulderZ = -0.16;
    let rightElbowX = -0.52;
    let swordRotX = 0.45;
    let swordRotY = 0;
    let swordRotZ = 0;

    let lHipX = 0;
    let lKneeX = 0;
    let rHipX = 0;
    let rKneeX = 0;

    let glintOpacity = 0;
    let glintScale = 1.0;
    let trailOpacity = 0;
    let trailRotZ = 0;

    let auraOpacity = this.abyssBuffed
      ? 0.28 + 0.14 * Math.sin(this.elapsedTime * 6.5)
      : 0;
    let auraScale = this.abyssBuffed
      ? 1.05 + 0.08 * Math.sin(this.elapsedTime * 5.0)
      : 1.0;
    let swirlOpacity = this.abyssBuffed ? 0.42 : 0;

    const t = this.stateTimer;

    if (this.state === 'chase') {
      const stride = Math.sin(this.walkCycle);
      const strideCos = Math.cos(this.walkCycle);
      bodyY = 1.55 + Math.abs(stride) * 0.06;
      torsoPitch = 0.18 + Math.sin(this.walkCycle * 2) * 0.03;
      bodyRoll = stride * 0.04;
      lHipX = stride * 0.55;
      lKneeX = Math.max(0, -strideCos * 0.48);
      rHipX = -stride * 0.55;
      rKneeX = Math.max(0, strideCos * 0.48);
      leftShoulderX = 0.2 + stride * 0.08;
      rightShoulderX = 0.28 - stride * 0.12;
      swordRotX = 0.5;
    } else if (this.state === 'abyss_buff_charge') {
      if (t < 0.28) {
        const p = t / 0.28;
        torsoPitch = -0.15 * Math.sin(p * Math.PI);
        lHipX = -0.45 * Math.sin(p * Math.PI);
        rHipX = -0.45 * Math.sin(p * Math.PI);
        auraOpacity = 0.25 * p;
      } else {
        // Kneeling charge with swirling black-purple Abyss energy
        const p = (t - 0.28) / (BUFF_CHARGE_DURATION - 0.28);
        const tremble = Math.sin(this.elapsedTime * 28) * 0.04;
        bodyY = 1.12;
        torsoPitch = 0.48 + tremble;
        neckPitch = 0.35;
        lHipX = -0.95;
        lKneeX = 1.35;
        rHipX = -0.65;
        rKneeX = 0.95;
        rightShoulderX = -0.55;
        rightElbowX = -0.45;
        swordRotX = 1.05;
        leftShoulderX = 0.35;
        leftShoulderZ = -0.22;

        auraOpacity = 0.42 + p * 0.52;
        auraScale = 0.9 + p * 1.15 + Math.sin(this.elapsedTime * 18) * 0.12;
        swirlOpacity = 0.55 + p * 0.4;
      }
    } else if (this.state === 'staggered') {
      const p = Math.min(1, t / STAGGER_DURATION);
      const reel = Math.sin(p * Math.PI);
      bodyY = 1.55 - 0.28 * reel;
      torsoPitch = -0.24 * reel;
      neckPitch = -0.25 * reel;
      bodyRoll = 0.18 * reel;
      rightShoulderX = 0.42;
      leftShoulderZ = -0.32;
      lHipX = -0.22 * reel;
      rHipX = 0.26 * reel;
    } else if (this.state === 'triple_flip_slam') {
      const flipIdx = Math.min(this.totalFlips - 1, Math.floor(t / FLIP_CYCLE_DURATION));
      const ft = t - flipIdx * FLIP_CYCLE_DURATION;

      if (ft < 0.22) {
        // Crouch & coil before leap
        const p = ft / 0.22;
        bodyY = 1.55 - 0.32 * p;
        torsoPitch = 0.48 * p;
        lHipX = -0.65 * p;
        lKneeX = 1.05 * p;
        rHipX = -0.65 * p;
        rKneeX = 1.05 * p;
        rightShoulderX = THREE.MathUtils.lerp(0.26, -1.9, p);
        rightElbowX = -0.35;
        swordRotX = -0.35;
        glintOpacity = 0.65 * p;
        glintScale = 0.8 + p * 0.5;
      } else if (ft < 0.64) {
        // Full 2*PI front somersault in mid-air
        const p = (ft - 0.22) / 0.42;
        bodyPitch = p * Math.PI * 2;
        torsoPitch = 0.35;
        rightShoulderX = -2.45;
        rightElbowX = -0.2;
        swordRotX = -0.15;
        lHipX = -0.55;
        lKneeX = 0.9;
        rHipX = -0.55;
        rKneeX = 0.9;
        glintOpacity = 0.4;
      } else {
        // Greatsword crashes straight into the arena floor
        const p = Math.min(1, (ft - 0.64) / 0.24);
        bodyPitch = Math.PI * 2;
        bodyY = 1.55 - 0.28 * (1 - p * 0.4);
        torsoPitch = 0.55;
        neckPitch = 0.25;
        rightShoulderX = -0.92;
        rightElbowX = -0.22;
        swordRotX = 0.45;
        lHipX = -0.45;
        lKneeX = 0.78;
        rHipX = 0.3;
        rKneeX = 0.35;
      }
    } else if (this.state === 'sliding_thrust') {
      if (t < 0.52) {
        // Low crouch aiming Abyss Greatsword forward
        const p = t / 0.52;
        const ease = 1 - Math.pow(1 - p, 2);
        bodyY = 1.55 - 0.36 * ease;
        torsoPitch = 0.44 * ease;
        lHipX = -0.68 * ease;
        lKneeX = 0.95 * ease;
        rHipX = 0.45 * ease;
        rKneeX = 0.35 * ease;
        rightShoulderX = THREE.MathUtils.lerp(0.26, -1.28, ease);
        rightShoulderY = -0.35 * ease;
        rightElbowX = THREE.MathUtils.lerp(-0.52, -1.35, ease);
        swordRotX = THREE.MathUtils.lerp(0.45, 0.0, ease);
        glintOpacity = p > 0.28 ? Math.sin(((p - 0.28) / 0.72) * Math.PI) * 0.95 : 0;
        glintScale = 0.75 + p * 0.95;
      } else {
        // High-speed forward lunge thrust
        const p = Math.min(1, (t - 0.52) / 0.34);
        bodyY = 1.24;
        torsoPitch = 0.56;
        lHipX = -0.75;
        lKneeX = 0.85;
        rHipX = 0.78;
        rKneeX = 0.18;
        rightShoulderX = -1.52;
        rightShoulderY = 0;
        rightElbowX = -0.08;
        swordRotX = 0.02;
        glintOpacity = 0.85 * (1 - p);
        glintScale = 1.35;
      }
    } else if (this.state === 'whirl_slash') {
      if (t < 0.52) {
        // Coil right before wide sweep
        const p = t / 0.52;
        const ease = p * p;
        bodyY = 1.55 - 0.18 * ease;
        bodyYaw = -0.78 * ease;
        torsoPitch = 0.26;
        rightShoulderX = THREE.MathUtils.lerp(0.26, -1.35, ease);
        rightShoulderY = -0.95 * ease;
        rightShoulderZ = -0.45 * ease;
        rightElbowX = -0.28;
        swordRotX = 0.1;
        glintOpacity = p > 0.3 ? Math.sin(((p - 0.3) / 0.7) * Math.PI) * 0.9 : 0;
        glintScale = 0.7 + p * 0.85;
      } else {
        // Fast 360-degree sweeping whirl slash
        const p = Math.min(1, (t - 0.52) / 0.28);
        bodyYaw = -0.78 + p * Math.PI * 2;
        bodyY = 1.55 + 0.08 * Math.sin(p * Math.PI);
        torsoPitch = 0.32;
        rightShoulderX = -1.48;
        rightShoulderY = 0.15;
        rightShoulderZ = -0.18;
        rightElbowX = -0.12;
        swordRotX = 0.05;
        trailOpacity = 0.82 * Math.sin(p * Math.PI);
        trailRotZ = -Math.PI * 0.45;
      }
    } else if (this.state === 'abyss_sludge') {
      if (t < 0.48) {
        // Swipes limp left arm backward gathering dark sludge
        const p = t / 0.48;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoPitch = 0.22;
        bodyYaw = -0.42 * ease;
        leftShoulderX = THREE.MathUtils.lerp(0.18, 1.05, ease);
        leftShoulderZ = -0.38 * ease;
        leftElbowX = -0.45;
        rightShoulderX = 0.35;
      } else {
        // Flings left arm forward casting the 3-glob sludge spread
        const p = Math.min(1, (t - 0.48) / 0.16);
        torsoPitch = 0.36;
        bodyYaw = THREE.MathUtils.lerp(-0.42, 0.55, p);
        leftShoulderX = THREE.MathUtils.lerp(1.05, -1.25, p);
        leftShoulderZ = THREE.MathUtils.lerp(-0.38, 0.18, p);
        leftElbowX = -0.12;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      bodyY = THREE.MathUtils.lerp(1.38, 1.55, p);
      torsoPitch = THREE.MathUtils.lerp(0.32, 0.14, p);
    }

    const isAttacking =
      this.state === 'triple_flip_slam' ||
      this.state === 'sliding_thrust' ||
      this.state === 'whirl_slash' ||
      this.state === 'abyss_sludge';
    const blend = isAttacking ? Math.min(1, dt * 34 * speedMult) : Math.min(1, dt * 13 * speedMult);

    // Set somersault / whirl full-360 axes directly so Euler lerping never flips backward
    if (this.state === 'triple_flip_slam') {
      this.bodyPivot.rotation.x = bodyPitch;
    } else {
      this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, bodyPitch, blend);
    }

    if (this.state === 'whirl_slash') {
      this.bodyPivot.rotation.y = bodyYaw;
    } else {
      this.bodyPivot.rotation.y = THREE.MathUtils.lerp(this.bodyPivot.rotation.y, bodyYaw, blend);
    }

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.bodyPivot.rotation.z = THREE.MathUtils.lerp(this.bodyPivot.rotation.z, bodyRoll, blend);
    this.torsoPivot.rotation.x = THREE.MathUtils.lerp(this.torsoPivot.rotation.x, torsoPitch, blend);
    this.neckPivot.rotation.x = THREE.MathUtils.lerp(this.neckPivot.rotation.x, neckPitch, blend);
    this.headPivot.rotation.x = THREE.MathUtils.lerp(this.headPivot.rotation.x, headPitch, blend);

    this.leftShoulderPivot.rotation.x = THREE.MathUtils.lerp(
      this.leftShoulderPivot.rotation.x,
      leftShoulderX,
      blend
    );
    this.leftShoulderPivot.rotation.z = THREE.MathUtils.lerp(
      this.leftShoulderPivot.rotation.z,
      leftShoulderZ,
      blend
    );
    this.leftElbowPivot.rotation.x = THREE.MathUtils.lerp(
      this.leftElbowPivot.rotation.x,
      leftElbowX,
      blend
    );

    this.rightShoulderPivot.rotation.x = THREE.MathUtils.lerp(
      this.rightShoulderPivot.rotation.x,
      rightShoulderX,
      blend
    );
    this.rightShoulderPivot.rotation.y = THREE.MathUtils.lerp(
      this.rightShoulderPivot.rotation.y,
      rightShoulderY,
      blend
    );
    this.rightShoulderPivot.rotation.z = THREE.MathUtils.lerp(
      this.rightShoulderPivot.rotation.z,
      rightShoulderZ,
      blend
    );
    this.rightElbowPivot.rotation.x = THREE.MathUtils.lerp(
      this.rightElbowPivot.rotation.x,
      rightElbowX,
      blend
    );

    this.swordPivot.rotation.x = THREE.MathUtils.lerp(this.swordPivot.rotation.x, swordRotX, blend);
    this.swordPivot.rotation.y = THREE.MathUtils.lerp(this.swordPivot.rotation.y, swordRotY, blend);
    this.swordPivot.rotation.z = THREE.MathUtils.lerp(this.swordPivot.rotation.z, swordRotZ, blend);

    this.leftLeg.hipPivot.rotation.x = THREE.MathUtils.lerp(
      this.leftLeg.hipPivot.rotation.x,
      lHipX,
      blend
    );
    this.leftLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(
      this.leftLeg.kneePivot.rotation.x,
      lKneeX,
      blend
    );
    this.rightLeg.hipPivot.rotation.x = THREE.MathUtils.lerp(
      this.rightLeg.hipPivot.rotation.x,
      rHipX,
      blend
    );
    this.rightLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(
      this.rightLeg.kneePivot.rotation.x,
      rKneeX,
      blend
    );

    // Flowing royal-blue plume & tattered cerulean cape sway
    const swayTime = this.elapsedTime * (this.abyssBuffed ? 6.2 : 4.2);
    for (let i = 0; i < this.plumeSegments.length; i++) {
      this.plumeSegments[i].rotation.y = Math.sin(swayTime - i * 0.7) * (0.14 + i * 0.04);
      this.plumeSegments[i].rotation.x = 0.08 + Math.cos(swayTime * 0.9 - i * 0.6) * 0.08;
    }
    for (let i = 0; i < this.capeSegments.length; i++) {
      this.capeSegments[i].rotation.x = 0.14 + Math.sin(swayTime * 0.85 - i * 0.65) * 0.12;
      this.capeSegments[i].rotation.z = Math.cos(swayTime * 0.7 - i * 0.5) * 0.06;
    }
    for (let i = 0; i < this.leftArmTendrils.length; i++) {
      this.leftArmTendrils[i].rotation.z = Math.sin(swayTime * 1.1 + i * 1.1) * 0.18;
      this.leftArmTendrils[i].rotation.x = Math.cos(swayTime + i * 0.9) * 0.14;
    }

    // Telegraph glint & crescent slash trail
    const showGlint = glintOpacity > 0.02;
    this.bladeTipMesh.visible = showGlint;
    this.bladeGlintMesh.visible = showGlint;
    this.bladeGlintMat.opacity = glintOpacity;
    this.bladeTipMesh.scale.setScalar(glintScale * 0.75);
    this.bladeGlintMesh.scale.setScalar(glintScale);

    this.slashTrailMesh.visible = trailOpacity > 0.02;
    this.slashTrailMat.opacity = trailOpacity;
    this.slashTrailMesh.rotation.z = trailRotZ;

    // Abyss Buff Aura & swirl ring
    this.abyssAuraMesh.visible = auraOpacity > 0.02;
    this.abyssAuraMat.opacity = auraOpacity;
    this.abyssAuraMesh.scale.setScalar(auraScale);
    this.abyssAuraMesh.rotation.y += dt * 3.8;
    this.abyssAuraMesh.rotation.x += dt * 1.9;

    this.abyssSwirlRing.visible = swirlOpacity > 0.02;
    this.abyssSwirlMat.opacity = swirlOpacity;
    this.abyssSwirlRing.rotation.z -= dt * 5.2;
    this.abyssSwirlRing.scale.setScalar(auraScale * 0.95);
  }

  private animateDead(): void {
    this.position.y = Math.max(0, this.position.y - 8 * 0.016);
    const p = Math.min(1, this.stateTimer / 1.45);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.position.y = 1.55 - eased * 1.05;
    this.bodyPivot.rotation.x = eased * 0.52;
    this.bodyPivot.rotation.z = eased * (Math.PI * 0.42);
    this.torsoPivot.rotation.x = 0.25 + eased * 0.35;
    this.neckPivot.rotation.x = eased * 0.3;
    this.rightShoulderPivot.rotation.x = 0.4 * (1 - eased);
    this.swordPivot.rotation.x = 0.55;

    this.visorGlowMat.emissiveIntensity = Math.max(0, 1.5 * (1 - p));
    this.bladeEdgeMat.emissiveIntensity = Math.max(0, 0.55 * (1 - p));
    this.oozeMat.emissiveIntensity = Math.max(0, 0.75 * (1 - p));
    this.setArmorEmissive(0x000000, 0);
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.shockwaveMesh);
    for (const proj of this.sludgeProjectiles) {
      scene.remove(proj.mesh);
    }

    for (const geo of this.disposableGeometries) {
      geo.dispose();
    }
    this.disposableGeometries.length = 0;

    for (const mat of this.disposableMaterials) {
      mat.dispose();
    }
    this.disposableMaterials.length = 0;
  }
}
