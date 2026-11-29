import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type QuelaagState =
  | 'idle'
  | 'chase'
  | 'sword_combo'
  | 'lava_spit'
  | 'chaos_aoe'
  | 'leap_slam'
  | 'recover'
  | 'dead';

type QuelaagAttackKind = 'sword_combo' | 'lava_spit' | 'chaos_aoe' | 'leap_slam';

const MOVE_SPEED_P1 = 4.6;
const MOVE_SPEED_P2 = 5.3;
const TURN_SPEED_P1 = 3.8;
const TURN_SPEED_P2 = 4.6;

const ARENA_LAVA_BOUND_X = 12.2;
const ARENA_LAVA_BOUND_Z = 15.2;

const MAX_LAVA_POOLS = 4;
const LAVA_POOL_DURATION = 8.5;
const LAVA_POOL_RADIUS = 2.4;
const LAVA_TICK_INTERVAL = 0.65;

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

interface SpiderLegRig {
  hipPivot: THREE.Group;
  kneePivot: THREE.Group;
  side: -1 | 1;
  baseYaw: number;
  baseHipRoll: number;
  baseKneeRoll: number;
  phaseOffset: number;
}

interface LavaPoolSlot {
  mesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  tickTimer: number;
  particleTimer: number;
  hitbox: AttackHitbox;
}

export class ChaosWitchQuelaag implements IBoss {
  public readonly id = 'quelaag' as const;
  public readonly name = 'Quelaag, la Bruja del Caos';
  public readonly arenaTheme = 'chaos' as const;
  public readonly group: THREE.Group;
  public readonly position: THREE.Vector3;
  public readonly radius = 1.7;
  public readonly maxHp = 1020;

  public hp = 1020;
  public phase: 1 | 2 = 1;
  public isDead = false;
  public rotationY = 0;
  public state: QuelaagState = 'chase';

  // Primary weapon / AoE hitbox
  private readonly weaponHitbox: AttackHitbox;
  private readonly swordTipWorldPos = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();

  // Persistent world-space lava pool slots (up to 4)
  private readonly lavaPools: LavaPoolSlot[] = [];
  private readonly lavaOrder: number[] = [];

  // World-space shockwave ring for Chaos Explosion & Leap Slam
  private readonly shockwaveMesh: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.55;
  private shockwaveMaxRadius = 4.5;

  // Rig pivots
  private readonly bodyPivot: THREE.Group;
  private readonly spiderHeadPivot: THREE.Group;
  private readonly humanTorsoPivot: THREE.Group;
  private readonly humanHeadPivot: THREE.Group;
  private readonly leftShoulderPivot: THREE.Group;
  private readonly leftElbowPivot: THREE.Group;
  private readonly rightShoulderPivot: THREE.Group;
  private readonly rightElbowPivot: THREE.Group;
  private readonly swordPivot: THREE.Group;
  private readonly swordTipAnchor: THREE.Object3D;
  private readonly swordGlintMesh: THREE.Mesh;
  private readonly swordGlintMat: THREE.MeshBasicMaterial;
  private readonly slashTrailMesh: THREE.Mesh;
  private readonly slashTrailMat: THREE.MeshBasicMaterial;
  private readonly chaosAuraMesh: THREE.Mesh;
  private readonly chaosAuraMat: THREE.MeshBasicMaterial;
  private readonly hairLocks: Array<{ pivot: THREE.Group; baseRx: number; baseRz: number }> = [];
  private readonly spiderLegs: SpiderLegRig[] = [];

  // Materials for dynamic glow / hit-flash & cleanup
  private readonly carapaceMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly magmaMat: THREE.MeshStandardMaterial;
  private readonly spiderEyeMat: THREE.MeshStandardMaterial;
  private readonly spiderMouthMat: THREE.MeshStandardMaterial;
  private readonly furyswordMat: THREE.MeshStandardMaterial;
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  // AI & combat state
  private stateTimer = 0;
  private recoverDuration = 0.78;
  private walkCycle = 0;
  private strafeDir = 1;
  private strafeSwitchTimer = 2.2;
  private chaseMinTimer = 0.45;
  private lavaSpitCooldown = 2.4;
  private chaosAoeCooldown = 4.5;
  private leapSlamCooldown = 3.2;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private lastAttack: QuelaagAttackKind | null = null;
  private repeatCount = 0;

  // Per-attack event flags
  private event1Fired = false;
  private event2Fired = false;
  private comboSlash2IdAssigned = false;
  private leapStartPos = new THREE.Vector3();
  private leapTargetPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.weaponHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.45,
      damage: 26,
      staminaDamage: 28,
      knockback: 7.5,
      isShockwave: false,
      hitId: 0,
    };

    // Shared materials
    const obsidianCarapaceMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x221012,
        roughness: 0.48,
        metalness: 0.28,
      })
    );
    const crimsonShellMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b1315,
        roughness: 0.54,
        metalness: 0.18,
      })
    );
    const legChitinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a0c0e,
        roughness: 0.56,
        metalness: 0.24,
      })
    );
    const paleSkinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9c2b8,
        roughness: 0.72,
        metalness: 0.04,
      })
    );
    const hairCloakMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x120d11,
        roughness: 0.88,
        metalness: 0.05,
      })
    );
    const hiltMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a1414,
        roughness: 0.5,
        metalness: 0.45,
      })
    );

    this.carapaceMaterials.push(
      obsidianCarapaceMat,
      crimsonShellMat,
      legChitinMat,
      paleSkinMat,
      hairCloakMat
    );

    this.magmaMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff5a18,
        emissive: 0xff3b00,
        emissiveIntensity: 1.5,
        roughness: 0.35,
        metalness: 0.1,
      })
    );

    this.spiderEyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffaa33,
        emissive: 0xff5500,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      })
    );

    this.spiderMouthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff6622,
        emissive: 0xff3300,
        emissiveIntensity: 0.7,
        roughness: 0.35,
      })
    );

    this.furyswordMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xff6a1a,
        emissive: 0xff3c00,
        emissiveIntensity: 1.85,
        roughness: 0.28,
        metalness: 0.35,
      })
    );

    // Root body pivot
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // =========================================================================
    // SPIDER LOWER BODY (~4.2 units wide with legs)
    // =========================================================================
    // Cephalothorax (central armored carapace)
    const thoraxGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.18, 0));
    const thoraxMesh = new THREE.Mesh(thoraxGeo, obsidianCarapaceMat);
    thoraxMesh.scale.set(1.12, 0.72, 1.18);
    thoraxMesh.position.set(0, 1.05, 0.25);
    this.enableShadows(thoraxMesh);
    this.bodyPivot.add(thoraxMesh);

    // Crimson dorsal armor ridge plates
    const dorsalPlateGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.95, 0));
    const dorsalPlate = new THREE.Mesh(dorsalPlateGeo, crimsonShellMat);
    dorsalPlate.scale.set(1.06, 0.48, 1.02);
    dorsalPlate.position.set(0, 1.48, 0.15);
    this.enableShadows(dorsalPlate);
    this.bodyPivot.add(dorsalPlate);

    // Glowing magma fissures along the thorax sides
    const fissureGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.16, 1.45));
    for (const side of [-1, 1] as const) {
      const fissure = new THREE.Mesh(fissureGeo, this.magmaMat);
      fissure.position.set(side * 1.04, 1.12, 0.15);
      fissure.rotation.z = side * -0.45;
      fissure.rotation.y = side * 0.18;
      this.bodyPivot.add(fissure);
    }

    // Bulbous glowing spider abdomen at the rear
    const abdomenShellGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.38, 1));
    const abdomenShell = new THREE.Mesh(abdomenShellGeo, crimsonShellMat);
    abdomenShell.scale.set(1.08, 0.92, 1.24);
    abdomenShell.position.set(0, 1.38, -1.55);
    this.enableShadows(abdomenShell);
    this.bodyPivot.add(abdomenShell);

    // Molten magma core bulging through abdomen cracks
    const abdomenMagmaGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.16, 1));
    const abdomenMagma = new THREE.Mesh(abdomenMagmaGeo, this.magmaMat);
    abdomenMagma.scale.set(1.14, 0.78, 1.18);
    abdomenMagma.position.set(0, 1.3, -1.58);
    this.bodyPivot.add(abdomenMagma);

    // Armored dorsal carapace bands & spines over the magma abdomen
    const bandGeo = this.trackGeo(new THREE.BoxGeometry(1.95, 0.24, 0.42));
    for (let i = 0; i < 3; i++) {
      const band = new THREE.Mesh(bandGeo, obsidianCarapaceMat);
      band.position.set(0, 2.02 - i * 0.18, -1.1 - i * 0.56);
      band.rotation.x = -0.25 - i * 0.2;
      band.scale.x = 1 - i * 0.16;
      this.enableShadows(band);
      this.bodyPivot.add(band);
    }

    const tailSpikeGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.85, 5));
    const tailSpike = new THREE.Mesh(tailSpikeGeo, obsidianCarapaceMat);
    tailSpike.position.set(0, 1.32, -3.15);
    tailSpike.rotation.x = -Math.PI * 0.52;
    this.enableShadows(tailSpike);
    this.bodyPivot.add(tailSpike);

    // Spider Head + Mandibles + 6 Glowing Eyes
    this.spiderHeadPivot = new THREE.Group();
    this.spiderHeadPivot.position.set(0, 1.0, 1.38);
    this.bodyPivot.add(this.spiderHeadPivot);

    const spiderHeadGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.68, 0));
    const spiderHead = new THREE.Mesh(spiderHeadGeo, obsidianCarapaceMat);
    spiderHead.scale.set(1.16, 0.78, 0.98);
    spiderHead.position.set(0, 0, 0.18);
    this.enableShadows(spiderHead);
    this.spiderHeadPivot.add(spiderHead);

    // Glowing magma mouth cavity
    const mouthGeo = this.trackGeo(new THREE.SphereGeometry(0.32, 8, 6));
    const mouthMesh = new THREE.Mesh(mouthGeo, this.spiderMouthMat);
    mouthMesh.scale.set(1.2, 0.65, 0.85);
    mouthMesh.position.set(0, -0.18, 0.58);
    this.spiderHeadPivot.add(mouthMesh);

    // Chelicerae / fangs flanking the mouth
    const fangGeo = this.trackGeo(new THREE.ConeGeometry(0.14, 0.62, 5));
    for (const side of [-1, 1] as const) {
      const fang = new THREE.Mesh(fangGeo, crimsonShellMat);
      fang.position.set(side * 0.42, -0.22, 0.65);
      fang.rotation.set(Math.PI * 0.68, side * -0.25, side * -0.28);
      this.enableShadows(fang);
      this.spiderHeadPivot.add(fang);
    }

    // 6 Glowing Spider Eyes (3 per side)
    const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.085, 7, 6));
    const eyeCoords: Array<[number, number, number, number]> = [
      [-0.22, 0.08, 0.72, 1.0],
      [-0.4, 0.14, 0.62, 0.88],
      [-0.54, 0.04, 0.48, 0.75],
      [0.22, 0.08, 0.72, 1.0],
      [0.4, 0.14, 0.62, 0.88],
      [0.54, 0.04, 0.48, 0.75],
    ];
    for (const [ex, ey, ez, s] of eyeCoords) {
      const eye = new THREE.Mesh(eyeGeo, this.spiderEyeMat);
      eye.position.set(ex, ey, ez);
      eye.scale.setScalar(s);
      this.spiderHeadPivot.add(eye);
    }

    // 8 Articulated Spider Legs (4 per side, total span ~4.2 units)
    const legSpecs: Array<{
      side: -1 | 1;
      z: number;
      yaw: number;
      phase: number;
    }> = [
      { side: -1, z: 0.92, yaw: 0.56, phase: 0 },
      { side: 1, z: 0.92, yaw: -0.56, phase: Math.PI },
      { side: -1, z: 0.36, yaw: 0.18, phase: Math.PI },
      { side: 1, z: 0.36, yaw: -0.18, phase: 0 },
      { side: -1, z: -0.22, yaw: -0.22, phase: 0 },
      { side: 1, z: -0.22, yaw: 0.22, phase: Math.PI },
      { side: -1, z: -0.76, yaw: -0.64, phase: Math.PI },
      { side: 1, z: -0.76, yaw: 0.64, phase: 0 },
    ];

    for (const spec of legSpecs) {
      this.spiderLegs.push(
        this.buildSpiderLeg(
          legChitinMat,
          crimsonShellMat,
          spec.side,
          spec.z,
          spec.yaw,
          spec.phase
        )
      );
    }

    // =========================================================================
    // QUELAAG'S HUMANOID UPPER TORSO (rising from the spider's neck)
    // =========================================================================
    this.humanTorsoPivot = new THREE.Group();
    this.humanTorsoPivot.position.set(0, 1.52, 0.98);
    this.bodyPivot.add(this.humanTorsoPivot);

    // Chitin-crimson lower waist collar fusing human torso to spider neck
    const waistCollarGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.56, 0.45, 8));
    const waistCollar = new THREE.Mesh(waistCollarGeo, crimsonShellMat);
    waistCollar.position.set(0, 0.12, 0);
    this.enableShadows(waistCollar);
    this.humanTorsoPivot.add(waistCollar);

    // Slender pale abdomen & chest
    const abdomenHumanGeo = this.trackGeo(new THREE.CylinderGeometry(0.3, 0.26, 0.55, 8));
    const abdomenHuman = new THREE.Mesh(abdomenHumanGeo, paleSkinMat);
    abdomenHuman.position.set(0, 0.5, 0.02);
    this.enableShadows(abdomenHuman);
    this.humanTorsoPivot.add(abdomenHuman);

    const chestHumanGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.42, 0));
    const chestHuman = new THREE.Mesh(chestHumanGeo, paleSkinMat);
    chestHuman.scale.set(1.08, 0.96, 0.72);
    chestHuman.position.set(0, 0.92, 0.04);
    this.enableShadows(chestHuman);
    this.humanTorsoPivot.add(chestHuman);

    // Pale neck & head
    this.humanHeadPivot = new THREE.Group();
    this.humanHeadPivot.position.set(0, 1.24, 0.04);
    this.humanTorsoPivot.add(this.humanHeadPivot);

    const neckGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.24, 7));
    const neckMesh = new THREE.Mesh(neckGeo, paleSkinMat);
    neckMesh.position.set(0, 0.1, 0);
    this.humanHeadPivot.add(neckMesh);

    const faceGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.24, 0));
    const faceMesh = new THREE.Mesh(faceGeo, paleSkinMat);
    faceMesh.scale.set(0.88, 1.06, 0.94);
    faceMesh.position.set(0, 0.34, 0.04);
    this.enableShadows(faceMesh);
    this.humanHeadPivot.add(faceMesh);

    // Dark hair crown & cascading hair/cloak locks
    const hairCrownGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.27, 0));
    const hairCrown = new THREE.Mesh(hairCrownGeo, hairCloakMat);
    hairCrown.scale.set(1.02, 1.05, 1.08);
    hairCrown.position.set(0, 0.38, -0.02);
    this.enableShadows(hairCrown);
    this.humanHeadPivot.add(hairCrown);

    // Flowing hair strands & shoulder cloak mantle
    const lockGeo = this.trackGeo(new THREE.ConeGeometry(0.22, 1.28, 5));
    const lockOffsets: Array<[number, number, number, number, number]> = [
      [0, 0.25, -0.22, 0.28, 0],
      [-0.24, 0.2, -0.14, 0.22, 0.26],
      [0.24, 0.2, -0.14, 0.22, -0.26],
      [-0.3, 0.14, 0.04, 0.08, 0.42],
      [0.3, 0.14, 0.04, 0.08, -0.42],
    ];
    for (const [lx, ly, lz, rx, rz] of lockOffsets) {
      const lockPivot = new THREE.Group();
      lockPivot.position.set(lx, ly, lz);
      lockPivot.rotation.set(rx, 0, rz);
      this.humanHeadPivot.add(lockPivot);

      const lockMesh = new THREE.Mesh(lockGeo, hairCloakMat);
      lockMesh.position.set(0, -0.56, -0.04);
      lockMesh.rotation.x = Math.PI;
      this.enableShadows(lockMesh);
      lockPivot.add(lockMesh);
      this.hairLocks.push({ pivot: lockPivot, baseRx: rx, baseRz: rz });
    }

    // Back cloak/cape draping over the spider carapace
    const cloakGeo = this.trackGeo(new THREE.ConeGeometry(0.68, 1.35, 6));
    const cloakMesh = new THREE.Mesh(cloakGeo, hairCloakMat);
    cloakMesh.position.set(0, 0.72, -0.34);
    cloakMesh.rotation.set(0.36, 0, 0);
    cloakMesh.scale.set(1.15, 1.0, 0.45);
    this.enableShadows(cloakMesh);
    this.humanTorsoPivot.add(cloakMesh);

    // Left Arm (pale slender arm)
    this.leftShoulderPivot = new THREE.Group();
    this.leftShoulderPivot.position.set(-0.46, 1.04, 0.04);
    this.humanTorsoPivot.add(this.leftShoulderPivot);

    const upperArmGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.09, 0.56, 6));
    const leftUpperArm = new THREE.Mesh(upperArmGeo, paleSkinMat);
    leftUpperArm.position.set(0, -0.26, 0);
    this.enableShadows(leftUpperArm);
    this.leftShoulderPivot.add(leftUpperArm);

    this.leftElbowPivot = new THREE.Group();
    this.leftElbowPivot.position.set(0, -0.54, 0);
    this.leftShoulderPivot.add(this.leftElbowPivot);

    const forearmGeo = this.trackGeo(new THREE.CylinderGeometry(0.085, 0.07, 0.54, 6));
    const leftForearm = new THREE.Mesh(forearmGeo, paleSkinMat);
    leftForearm.position.set(0, -0.25, 0);
    this.enableShadows(leftForearm);
    this.leftElbowPivot.add(leftForearm);

    // Right Arm wielding Quelaag's Furysword
    this.rightShoulderPivot = new THREE.Group();
    this.rightShoulderPivot.position.set(0.46, 1.04, 0.04);
    this.humanTorsoPivot.add(this.rightShoulderPivot);

    const rightUpperArm = new THREE.Mesh(upperArmGeo, paleSkinMat);
    rightUpperArm.position.set(0, -0.26, 0);
    this.enableShadows(rightUpperArm);
    this.rightShoulderPivot.add(rightUpperArm);

    this.rightElbowPivot = new THREE.Group();
    this.rightElbowPivot.position.set(0, -0.54, 0);
    this.rightShoulderPivot.add(this.rightElbowPivot);

    const rightForearm = new THREE.Mesh(forearmGeo, paleSkinMat);
    rightForearm.position.set(0, -0.25, 0);
    this.enableShadows(rightForearm);
    this.rightElbowPivot.add(rightForearm);

    // Quelaag's Furysword attached to right hand
    this.swordPivot = new THREE.Group();
    this.swordPivot.position.set(0, -0.52, 0.04);
    this.rightElbowPivot.add(this.swordPivot);

    const gripGeo = this.trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.55, 6));
    const gripMesh = new THREE.Mesh(gripGeo, hiltMat);
    gripMesh.rotation.x = Math.PI / 2;
    gripMesh.position.set(0, 0, 0.14);
    this.swordPivot.add(gripMesh);

    const guardGeo = this.trackGeo(new THREE.OctahedronGeometry(0.18, 0));
    const guardMesh = new THREE.Mesh(guardGeo, hiltMat);
    guardMesh.scale.set(1.6, 0.7, 0.8);
    guardMesh.position.set(0, 0, 0.42);
    this.swordPivot.add(guardMesh);

    // Curved fiery blade built from 4 sweeping segments
    const bladeSegSpecs = [
      { z: 0.78, y: 0.02, rx: -0.05, len: 0.72, w: 0.22 },
      { z: 1.42, y: 0.1, rx: -0.18, len: 0.74, w: 0.24 },
      { z: 2.04, y: 0.26, rx: -0.32, len: 0.72, w: 0.2 },
      { z: 2.58, y: 0.48, rx: -0.48, len: 0.62, w: 0.13 },
    ];
    for (const seg of bladeSegSpecs) {
      const segGeo = this.trackGeo(new THREE.BoxGeometry(0.07, seg.w, seg.len));
      const segMesh = new THREE.Mesh(segGeo, this.furyswordMat);
      segMesh.position.set(0, seg.y, seg.z);
      segMesh.rotation.x = seg.rx;
      this.enableShadows(segMesh);
      this.swordPivot.add(segMesh);
    }

    const bladePointGeo = this.trackGeo(new THREE.ConeGeometry(0.11, 0.56, 4));
    const bladePoint = new THREE.Mesh(bladePointGeo, this.furyswordMat);
    bladePoint.position.set(0, 0.68, 3.0);
    bladePoint.rotation.x = Math.PI * 0.34;
    bladePoint.scale.set(0.45, 1.0, 1.0);
    this.swordPivot.add(bladePoint);

    // Exact world-space anchor at the blade's fiery tip for hitbox sync
    this.swordTipAnchor = new THREE.Object3D();
    this.swordTipAnchor.position.set(0, 0.46, 2.55);
    this.swordPivot.add(this.swordTipAnchor);

    // Fiery ember glint at blade tip
    this.swordGlintMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffaa44,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const glintGeo = this.trackGeo(new THREE.OctahedronGeometry(0.55, 0));
    this.swordGlintMesh = new THREE.Mesh(glintGeo, this.swordGlintMat);
    this.swordGlintMesh.position.set(0, 0.58, 2.75);
    this.swordGlintMesh.visible = false;
    this.swordPivot.add(this.swordGlintMesh);

    // Fiery crescent slash trail on bodyPivot
    const trailGeo = this.trackGeo(
      new THREE.RingGeometry(2.3, 4.3, 28, 1, -Math.PI * 0.42, Math.PI * 1.1)
    );
    this.slashTrailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff6a1a,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.slashTrailMesh = new THREE.Mesh(trailGeo, this.slashTrailMat);
    this.slashTrailMesh.rotation.x = -Math.PI / 2;
    this.slashTrailMesh.position.set(0, 1.35, 0.75);
    this.slashTrailMesh.visible = false;
    this.bodyPivot.add(this.slashTrailMesh);

    // Chaos Explosion swelling aura sphere around Quelaag's torso
    const auraGeo = this.trackGeo(new THREE.SphereGeometry(1.15, 14, 12));
    this.chaosAuraMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff5511,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.chaosAuraMesh = new THREE.Mesh(auraGeo, this.chaosAuraMat);
    this.chaosAuraMesh.position.set(0, 1.55, 0.95);
    this.chaosAuraMesh.visible = false;
    this.bodyPivot.add(this.chaosAuraMesh);

    // World-space shockwave ring mesh (cleaned up in dispose)
    const shockGeo = this.trackGeo(new THREE.RingGeometry(0.52, 1.0, 32));
    this.shockwaveMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff5511,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.shockwaveMesh = new THREE.Mesh(shockGeo, this.shockwaveMat);
    this.shockwaveMesh.rotation.x = -Math.PI / 2;
    this.shockwaveMesh.visible = false;
    scene.add(this.shockwaveMesh);

    // Pre-create up to 4 world-space Persistent Lava Pool meshes
    const lavaDiscGeo = this.trackGeo(new THREE.CylinderGeometry(LAVA_POOL_RADIUS * 0.96, LAVA_POOL_RADIUS, 0.06, 20));
    const lavaCoreGeo = this.trackGeo(new THREE.CircleGeometry(LAVA_POOL_RADIUS * 0.7, 18));

    for (let i = 0; i < MAX_LAVA_POOLS; i++) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xd9380a,
          emissive: 0xff4400,
          emissiveIntensity: 1.9,
          roughness: 0.35,
          transparent: true,
          opacity: 0.92,
        })
      );
      const mesh = new THREE.Mesh(lavaDiscGeo, mat);
      mesh.visible = false;
      mesh.receiveShadow = true;

      const coreMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffaa33,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const coreMesh = new THREE.Mesh(lavaCoreGeo, coreMat);
      coreMesh.rotation.x = -Math.PI / 2;
      coreMesh.position.y = 0.04;
      mesh.add(coreMesh);

      scene.add(mesh);

      this.lavaPools.push({
        mesh,
        coreMesh,
        mat,
        coreMat,
        active: false,
        age: 0,
        tickTimer: 0,
        particleTimer: 0,
        hitbox: {
          active: false,
          origin: new THREE.Vector3(),
          radius: LAVA_POOL_RADIUS,
          damage: 14,
          staminaDamage: 12,
          knockback: 2.0,
          isShockwave: false,
          hitId: 0,
        },
      });
    }

    scene.add(this.group);
    this.reset();
  }

  private buildSpiderLeg(
    upperMat: THREE.MeshStandardMaterial,
    lowerMat: THREE.MeshStandardMaterial,
    side: -1 | 1,
    zPos: number,
    baseYaw: number,
    phaseOffset: number
  ): SpiderLegRig {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(side * 0.92, 0.98, zPos);
    hipPivot.rotation.y = baseYaw;
    this.bodyPivot.add(hipPivot);

    const baseHipRoll = side * 0.42;
    hipPivot.rotation.z = baseHipRoll;

    // Femur angled upward & outward
    const femurLen = 1.18;
    const femurGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.11, femurLen, 6));
    const femurMesh = new THREE.Mesh(femurGeo, upperMat);
    femurMesh.rotation.z = side * -Math.PI * 0.36;
    femurMesh.position.set(side * 0.52, 0.24, 0);
    this.enableShadows(femurMesh);
    hipPivot.add(femurMesh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(side * 1.02, 0.48, 0);
    const baseKneeRoll = side * -0.18;
    kneePivot.rotation.z = baseKneeRoll;
    hipPivot.add(kneePivot);

    // Tibia angled steeply down to ground (total lateral reach ~2.1 per side => ~4.2 width)
    const tibiaLen = 1.62;
    const tibiaGeo = this.trackGeo(new THREE.ConeGeometry(0.13, tibiaLen, 5));
    const tibiaMesh = new THREE.Mesh(tibiaGeo, lowerMat);
    tibiaMesh.rotation.z = side * Math.PI * 0.92;
    tibiaMesh.position.set(side * 0.18, -0.78, 0);
    this.enableShadows(tibiaMesh);
    kneePivot.add(tibiaMesh);

    return {
      hipPivot,
      kneePivot,
      side,
      baseYaw,
      baseHipRoll,
      baseKneeRoll,
      phaseOffset,
    };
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
          this.group.position.y + 2.3,
          this.group.position.z
        ),
        isAlive: !this.isDead,
      },
    ];
  }

  public getActiveHitboxes(): AttackHitbox[] {
    if (this.isDead) return [];
    const out: AttackHitbox[] = [];
    if (this.weaponHitbox.active) {
      out.push(this.weaponHitbox);
    }
    for (const pool of this.lavaPools) {
      if (pool.active && pool.hitbox.active) {
        out.push(pool.hitbox);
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
    this.phase2Triggered = false;
    this.isDead = false;

    this.position.set(0, 0, -10);
    this.rotationY = 0;
    this.group.rotation.y = 0;

    this.state = 'chase';
    this.stateTimer = 0;
    this.recoverDuration = 0.78;
    this.walkCycle = 0;
    this.strafeDir = 1;
    this.strafeSwitchTimer = 2.2;
    this.chaseMinTimer = 0.45;
    this.lavaSpitCooldown = 2.0;
    this.chaosAoeCooldown = 4.2;
    this.leapSlamCooldown = 3.0;
    this.hitFlashTimer = 0;
    this.lastAttack = null;
    this.repeatCount = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.comboSlash2IdAssigned = false;

    this.clearWeaponHitbox();
    this.clearLavaPools();

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;
    this.swordGlintMesh.visible = false;
    this.swordGlintMat.opacity = 0;
    this.slashTrailMesh.visible = false;
    this.slashTrailMat.opacity = 0;
    this.chaosAuraMesh.visible = false;
    this.chaosAuraMat.opacity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.spiderHeadPivot.rotation.set(0, 0, 0);
    this.humanTorsoPivot.position.set(0, 1.52, 0.98);
    this.humanTorsoPivot.rotation.set(0, 0, 0);
    this.humanHeadPivot.rotation.set(0, 0, 0);
    this.leftShoulderPivot.rotation.set(0.15, 0, 0.18);
    this.leftElbowPivot.rotation.set(-0.55, 0, 0);
    this.rightShoulderPivot.rotation.set(-0.25, 0, -0.22);
    this.rightElbowPivot.rotation.set(-0.75, 0, 0);
    this.swordPivot.rotation.set(0.15, 0, -0.15);

    for (const leg of this.spiderLegs) {
      leg.hipPivot.rotation.set(0, leg.baseYaw, leg.baseHipRoll);
      leg.kneePivot.rotation.set(0, 0, leg.baseKneeRoll);
    }
    for (const lock of this.hairLocks) {
      lock.pivot.rotation.set(lock.baseRx, 0, lock.baseRz);
    }

    this.magmaMat.emissiveIntensity = 1.5;
    this.spiderEyeMat.emissiveIntensity = 2.2;
    this.spiderMouthMat.emissiveIntensity = 0.7;
    this.furyswordMat.emissiveIntensity = 1.85;
    this.setCarapaceEmissive(0x000000, 0);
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
    this.updateShockwaveVisual(clampedDt);
    this.updateLavaPools(clampedDt, onParticle);

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - clampedDt);
    }

    if (this.isDead || this.state === 'dead') {
      this.isDead = true;
      this.state = 'dead';
      this.clearWeaponHitbox();
      this.deactivateLavaHitboxes();
      this.swordGlintMesh.visible = false;
      this.slashTrailMesh.visible = false;
      this.chaosAuraMesh.visible = false;
      this.stateTimer += clampedDt;
      this.animateDead();
      this.group.rotation.y = this.rotationY;
      this.group.updateMatrixWorld(true);
      return;
    }

    // Phase 2 transition (<= 50% HP)
    if (!this.phase2Triggered && this.hp <= this.maxHp * 0.5) {
      this.phase2Triggered = true;
      this.phase = 2;
      sound.playBossRoar();
      onParticle?.(
        new THREE.Vector3(this.position.x, this.position.y + 2.2, this.position.z),
        0xff5511,
        26,
        8.0
      );
    }

    // Tick attack cooldowns
    if (this.lavaSpitCooldown > 0) {
      this.lavaSpitCooldown = Math.max(0, this.lavaSpitCooldown - clampedDt);
    }
    if (this.chaosAoeCooldown > 0) {
      this.chaosAoeCooldown = Math.max(0, this.chaosAoeCooldown - clampedDt);
    }
    if (this.leapSlamCooldown > 0) {
      this.leapSlamCooldown = Math.max(0, this.leapSlamCooldown - clampedDt);
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));
    const recoveryMult = this.phase === 2 ? 0.82 : 1.0;

    switch (this.state) {
      case 'idle': {
        this.clearWeaponHitbox();
        this.state = 'chase';
        this.stateTimer = 0;
        break;
      }

      case 'chase': {
        this.clearWeaponHitbox();
        this.stateTimer += clampedDt;
        this.chaseMinTimer = Math.max(0, this.chaseMinTimer - clampedDt);
        this.strafeSwitchTimer -= clampedDt;
        if (this.strafeSwitchTimer <= 0) {
          this.strafeDir *= -1;
          this.strafeSwitchTimer = 1.9 + Math.random() * 1.4;
        }

        const turnRate = this.phase === 2 ? TURN_SPEED_P2 : TURN_SPEED_P1;
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, turnRate * clampedDt);

        const moveSpeed = this.phase === 2 ? MOVE_SPEED_P2 : MOVE_SPEED_P1;
        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        const rightX = Math.cos(this.rotationY);
        const rightZ = -Math.sin(this.rotationY);

        if (dist > 6.8) {
          this.position.x += fwdX * moveSpeed * 1.15 * clampedDt;
          this.position.z += fwdZ * moveSpeed * 1.15 * clampedDt;
          this.walkCycle += clampedDt * (this.phase === 2 ? 12.0 : 10.2);
        } else if (dist > 3.8) {
          this.position.x += (fwdX * 0.6 + rightX * this.strafeDir * 0.72) * moveSpeed * clampedDt;
          this.position.z += (fwdZ * 0.6 + rightZ * this.strafeDir * 0.72) * moveSpeed * clampedDt;
          this.walkCycle += clampedDt * 9.0;
        } else {
          this.position.x += rightX * this.strafeDir * moveSpeed * 0.68 * clampedDt;
          this.position.z += rightZ * this.strafeDir * moveSpeed * 0.68 * clampedDt;
          this.walkCycle += clampedDt * 7.6;
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'sword_combo': {
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        // Track player lightly during windups only
        if (t < 0.42 || (t >= 0.82 && t < 1.0)) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.4 * clampedDt);
        }

        // Slight step forward during each slash
        if ((t >= 0.55 && t <= 0.80) || (t >= 1.08 && t <= 1.34)) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 3.8 * clampedDt;
          this.position.z += fwdZ * 3.8 * clampedDt;
        }

        if (!this.event1Fired && t >= 0.55) {
          this.event1Fired = true;
          sound.playSwordSwing(false);
        }

        if (!this.comboSlash2IdAssigned && t >= 0.82) {
          this.comboSlash2IdAssigned = true;
          this.weaponHitbox.hitId = ++this.hitIdCounter;
        }

        if (!this.event2Fired && t >= 1.08) {
          this.event2Fired = true;
          sound.playSwordSwing(true);
        }

        if (t >= 1.36) {
          this.clearWeaponHitbox();
          this.enterRecover(0.78 * recoveryMult);
        }
        break;
      }

      case 'lava_spit': {
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.52) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.6 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.68) {
          this.event1Fired = true;
          this.forwardVec.set(Math.sin(this.rotationY), 0, Math.cos(this.rotationY));
          const spitPos = new THREE.Vector3(
            this.position.x + this.forwardVec.x * 3.8,
            0,
            this.position.z + this.forwardVec.z * 3.8
          );
          this.clampArenaPos(spitPos);
          this.spawnLavaPool(spitPos);
          sound.playBossSlam();
          onParticle?.(
            new THREE.Vector3(spitPos.x, 0.35, spitPos.z),
            0xff5511,
            22,
            6.5
          );
        }

        if (t >= 0.88) {
          this.clearWeaponHitbox();
          this.lavaSpitCooldown = this.phase === 2 ? 4.2 : 5.5;
          this.enterRecover(0.72 * recoveryMult);
        }
        break;
      }

      case 'chaos_aoe': {
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (!this.event1Fired && t >= 1.05) {
          this.event1Fired = true;
          const burstPos = new THREE.Vector3(this.position.x, 0.15, this.position.z);
          sound.playBossRoar();
          sound.playBossSlam();
          this.spawnShockwave(burstPos, 4.5, 0.56);
          onShockwave?.(burstPos.clone(), 4.5, 1.0);
          onParticle?.(
            new THREE.Vector3(this.position.x, 1.1, this.position.z),
            0xff4411,
            34,
            9.5
          );
        }

        if (t >= 1.26) {
          this.clearWeaponHitbox();
          this.chaosAoeCooldown = this.phase === 2 ? 6.5 : 8.5;
          this.enterRecover(1.1 * recoveryMult);
        }
        break;
      }

      case 'leap_slam': {
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.4) {
          this.position.y = 0;
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 4.8 * clampedDt);
          this.leapStartPos.copy(this.position).setY(0);
          const jumpDist = Math.min(8.5, Math.max(4.0, dist - 1.2));
          this.leapTargetPos.set(
            this.position.x + Math.sin(this.rotationY) * jumpDist,
            0,
            this.position.z + Math.cos(this.rotationY) * jumpDist
          );
          this.clampArenaPos(this.leapTargetPos);
        } else if (t < 0.86) {
          const p = (t - 0.4) / 0.46;
          this.position.x = THREE.MathUtils.lerp(this.leapStartPos.x, this.leapTargetPos.x, p);
          this.position.z = THREE.MathUtils.lerp(this.leapStartPos.z, this.leapTargetPos.z, p);
          this.position.y = Math.sin(p * Math.PI) * 2.6;
        } else {
          this.position.y = 0;
          if (!this.event1Fired) {
            this.event1Fired = true;
            sound.playBossSlam();
            const slamPos = new THREE.Vector3(this.position.x, 0.1, this.position.z);
            this.spawnShockwave(slamPos, 2.5, 0.38);
            onShockwave?.(slamPos.clone(), 2.4, 0.68);
            onParticle?.(
              new THREE.Vector3(this.position.x, 0.25, this.position.z),
              0xff5511,
              18,
              6.2
            );
          }
          if (t >= 1.04) {
            this.clearWeaponHitbox();
            this.leapSlamCooldown = this.phase === 2 ? 4.8 : 6.2;
            this.enterRecover(0.8 * recoveryMult);
          }
        }
        break;
      }

      case 'recover': {
        this.clearWeaponHitbox();
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.25 : 0.4;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;

    this.updateVisuals(clampedDt);
    this.group.updateMatrixWorld(true);
    this.syncHitboxes();
  }

  private syncHitboxes(): void {
    const t = this.stateTimer;

    if (this.state === 'sword_combo') {
      const slash1Active = t >= 0.58 && t <= 0.8;
      const slash2Active = t >= 1.1 && t <= 1.34;
      if (slash1Active || slash2Active) {
        this.swordTipAnchor.getWorldPosition(this.swordTipWorldPos);
        this.weaponHitbox.active = true;
        this.weaponHitbox.origin.copy(this.swordTipWorldPos);
        this.weaponHitbox.radius = slash2Active ? 1.55 : 1.45;
        this.weaponHitbox.damage = slash2Active ? 30 : 26;
        this.weaponHitbox.staminaDamage = slash2Active ? 32 : 28;
        this.weaponHitbox.knockback = slash2Active ? 8.5 : 7.5;
        this.weaponHitbox.isShockwave = false;
      } else {
        this.clearWeaponHitbox();
      }
      return;
    }

    if (this.state === 'chaos_aoe') {
      if (t >= 1.05 && t <= 1.24) {
        this.weaponHitbox.active = true;
        this.weaponHitbox.origin.set(this.position.x, 1.0, this.position.z);
        this.weaponHitbox.radius = 4.4;
        this.weaponHitbox.damage = 46;
        this.weaponHitbox.staminaDamage = 55;
        this.weaponHitbox.knockback = 11.0;
        this.weaponHitbox.isShockwave = true;
      } else {
        this.clearWeaponHitbox();
      }
      return;
    }

    if (this.state === 'leap_slam') {
      if (t >= 0.86 && t <= 1.0) {
        this.weaponHitbox.active = true;
        this.weaponHitbox.origin.set(this.position.x, 0.8, this.position.z);
        this.weaponHitbox.radius = 2.4;
        this.weaponHitbox.damage = 34;
        this.weaponHitbox.staminaDamage = 38;
        this.weaponHitbox.knockback = 9.0;
        this.weaponHitbox.isShockwave = false;
      } else {
        this.clearWeaponHitbox();
      }
      return;
    }

    // lava_spit, chase, recover, idle never activate weaponHitbox
    this.clearWeaponHitbox();
  }

  private clearWeaponHitbox(): void {
    this.weaponHitbox.active = false;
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
      this.clearWeaponHitbox();
      this.deactivateLavaHitboxes();
      this.swordGlintMesh.visible = false;
      this.slashTrailMesh.visible = false;
      this.chaosAuraMesh.visible = false;
      return true;
    }

    return false;
  }

  private trySelectAttack(dist: number, angleDiff: number): void {
    let chosen: QuelaagAttackKind | null = null;

    if (dist < 4.1 && this.chaosAoeCooldown <= 0 && Math.random() < (this.phase === 2 ? 0.42 : 0.34)) {
      chosen = 'chaos_aoe';
    } else if (dist < 4.7 && angleDiff < 1.25) {
      if (this.lavaSpitCooldown <= 0 && Math.random() < 0.3) {
        chosen = 'lava_spit';
      } else {
        chosen = 'sword_combo';
      }
    } else if (dist < 7.8 && angleDiff < 1.0) {
      if (this.lavaSpitCooldown <= 0 && Math.random() < 0.56) {
        chosen = 'lava_spit';
      } else if (this.leapSlamCooldown <= 0) {
        chosen = 'leap_slam';
      }
    } else if (dist >= 7.8 && this.leapSlamCooldown <= 0 && angleDiff < 0.9) {
      chosen = 'leap_slam';
    }

    if (chosen) {
      if (chosen === this.lastAttack && this.repeatCount >= 2) {
        chosen = chosen === 'sword_combo' ? 'lava_spit' : 'sword_combo';
      }
      if (chosen === this.lastAttack) {
        this.repeatCount += 1;
      } else {
        this.lastAttack = chosen;
        this.repeatCount = 1;
      }
      this.startAttack(chosen);
    }
  }

  private startAttack(kind: QuelaagAttackKind): void {
    this.state = kind;
    this.stateTimer = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.comboSlash2IdAssigned = false;

    this.weaponHitbox.hitId = ++this.hitIdCounter;
    this.clearWeaponHitbox();
  }

  private enterRecover(duration: number): void {
    this.state = 'recover';
    this.stateTimer = 0;
    this.recoverDuration = duration;
    this.clearWeaponHitbox();
  }

  private clampArenaPos(pos: THREE.Vector3): void {
    pos.x = THREE.MathUtils.clamp(pos.x, -ARENA_LAVA_BOUND_X, ARENA_LAVA_BOUND_X);
    pos.z = THREE.MathUtils.clamp(pos.z, -ARENA_LAVA_BOUND_Z, ARENA_LAVA_BOUND_Z);
  }

  private spawnLavaPool(worldPos: THREE.Vector3): void {
    let slotIndex = this.lavaPools.findIndex((p) => !p.active);
    if (slotIndex === -1) {
      // Replace the oldest active pool if already at max 4 pools
      slotIndex = this.lavaOrder.length > 0 ? this.lavaOrder.shift()! : 0;
    } else {
      const existingIdx = this.lavaOrder.indexOf(slotIndex);
      if (existingIdx !== -1) this.lavaOrder.splice(existingIdx, 1);
    }
    this.lavaOrder.push(slotIndex);

    const pool = this.lavaPools[slotIndex];
    pool.active = true;
    pool.age = 0;
    pool.tickTimer = 0;
    pool.particleTimer = 0;
    pool.mesh.position.set(worldPos.x, 0.04, worldPos.z);
    pool.mesh.scale.set(0.25, 1, 0.25);
    pool.mesh.visible = true;
    pool.mat.opacity = 0.92;
    pool.coreMat.opacity = 0.72;

    pool.hitbox.active = true;
    pool.hitbox.origin.set(worldPos.x, 0.2, worldPos.z);
    pool.hitbox.radius = LAVA_POOL_RADIUS;
    pool.hitbox.damage = 14;
    pool.hitbox.staminaDamage = 12;
    pool.hitbox.knockback = 2.0;
    pool.hitbox.isShockwave = false;
    pool.hitbox.hitId = ++this.hitIdCounter;
  }

  private updateLavaPools(
    dt: number,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const pulseClock = performance.now() * 0.0055;
    for (let i = 0; i < this.lavaPools.length; i++) {
      const pool = this.lavaPools[i];
      if (!pool.active) continue;

      pool.age += dt;
      if (pool.age >= LAVA_POOL_DURATION) {
        pool.active = false;
        pool.hitbox.active = false;
        pool.mesh.visible = false;
        const ordIdx = this.lavaOrder.indexOf(i);
        if (ordIdx !== -1) this.lavaOrder.splice(ordIdx, 1);
        continue;
      }

      // Smooth spawn pop-in and end fade-out
      const expandP = Math.min(1, pool.age / 0.22);
      const fadeP = pool.age > LAVA_POOL_DURATION - 0.9 ? (LAVA_POOL_DURATION - pool.age) / 0.9 : 1;
      const scaleXZ = 0.25 + 0.75 * (1 - Math.pow(1 - expandP, 2));
      pool.mesh.scale.set(scaleXZ, 1, scaleXZ);

      const pulse = 0.5 + 0.5 * Math.sin(pulseClock + i * 1.7);
      pool.mat.emissiveIntensity = (1.6 + pulse * 0.95) * fadeP;
      pool.mat.opacity = 0.92 * fadeP;
      pool.coreMat.opacity = (0.55 + pulse * 0.28) * fadeP;
      pool.coreMesh.rotation.z += dt * 0.35;

      // Refresh hitId every 0.65s so standing in lava ticks damage while rolling out avoids it
      if (!this.isDead) {
        pool.hitbox.active = true;
        pool.tickTimer += dt;
        if (pool.tickTimer >= LAVA_TICK_INTERVAL) {
          pool.tickTimer -= LAVA_TICK_INTERVAL;
          pool.hitbox.hitId = ++this.hitIdCounter;
        }
      } else {
        pool.hitbox.active = false;
      }

      // Occasional fiery embers rising from the molten disc
      pool.particleTimer += dt;
      if (pool.particleTimer >= 0.24) {
        pool.particleTimer = 0;
        const angle = Math.random() * Math.PI * 2;
        const r = Math.random() * (LAVA_POOL_RADIUS * 0.75);
        onParticle?.(
          new THREE.Vector3(
            pool.mesh.position.x + Math.cos(angle) * r,
            0.12,
            pool.mesh.position.z + Math.sin(angle) * r
          ),
          0xff5511,
          2,
          2.2
        );
      }
    }
  }

  private deactivateLavaHitboxes(): void {
    for (const pool of this.lavaPools) {
      pool.hitbox.active = false;
    }
  }

  private clearLavaPools(): void {
    this.lavaOrder.length = 0;
    for (const pool of this.lavaPools) {
      pool.active = false;
      pool.age = 0;
      pool.tickTimer = 0;
      pool.particleTimer = 0;
      pool.hitbox.active = false;
      pool.mesh.visible = false;
    }
  }

  private spawnShockwave(pos: THREE.Vector3, maxRadius: number, duration: number): void {
    this.shockwaveActive = true;
    this.shockwaveTimer = 0;
    this.shockwaveDuration = duration;
    this.shockwaveMaxRadius = maxRadius;
    this.shockwaveMesh.position.set(pos.x, 0.09, pos.z);
    this.shockwaveMesh.scale.set(0.4, 0.4, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMat.opacity = 0.92;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveActive) return;
    this.shockwaveTimer += dt;
    const p = Math.min(1, this.shockwaveTimer / this.shockwaveDuration);
    const eased = 1 - Math.pow(1 - p, 2);
    const rScale = 0.4 + eased * (this.shockwaveMaxRadius - 0.4);
    this.shockwaveMesh.scale.set(rScale, rScale, 1);
    this.shockwaveMat.opacity = (1 - p) * 0.92;
    if (p >= 1) {
      this.shockwaveActive = false;
      this.shockwaveMesh.visible = false;
    }
  }

  private setCarapaceEmissive(color: number, intensity: number): void {
    for (const mat of this.carapaceMaterials) {
      mat.emissive.setHex(color);
      mat.emissiveIntensity = intensity;
    }
  }

  private updateVisuals(dt: number): void {
    if (this.hitFlashTimer > 0) {
      this.setCarapaceEmissive(0xffffff, 0.72 * (this.hitFlashTimer / 0.18));
    } else {
      this.setCarapaceEmissive(0x000000, 0);
    }

    const magmaPulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.0045);
    const phaseGlow = this.phase === 2 ? 1.55 : 1.0;
    this.magmaMat.emissiveIntensity = (1.35 + magmaPulse * 0.45) * phaseGlow;
    this.spiderEyeMat.emissiveIntensity = this.phase === 2 ? 3.0 : 2.2;
    this.furyswordMat.emissiveIntensity = (1.7 + magmaPulse * 0.45) * phaseGlow;

    let bodyY = 0;
    let bodyPitch = 0;
    let bodyRoll = 0;
    let spiderHeadPitch = 0;

    let humanTorsoPitch = 0.06;
    let humanTorsoY = 1.52;
    let humanHeadPitch = 0;

    let leftShoulderX = 0.15;
    let leftShoulderZ = 0.18;
    let leftElbowX = -0.55;

    let rightShoulderX = -0.25;
    let rightShoulderY = 0;
    let rightShoulderZ = -0.22;
    let rightElbowX = -0.75;
    let swordRotX = 0.15;
    let swordRotY = 0;
    let swordRotZ = -0.15;

    let mouthGlow = 0.7 * phaseGlow;
    let glintOpacity = 0;
    let glintScale = 1.0;
    let trailOpacity = 0;
    let trailRotZ = 0;
    let auraOpacity = 0;
    let auraScale = 1.0;

    const t = this.stateTimer;

    if (this.state === 'chase') {
      const bob = Math.abs(Math.sin(this.walkCycle)) * 0.09;
      bodyY = bob;
      bodyRoll = Math.sin(this.walkCycle) * 0.035;
      humanTorsoPitch = 0.08 + Math.sin(this.walkCycle * 2) * 0.03;
      rightShoulderX = -0.28 + Math.sin(this.walkCycle) * 0.08;
    } else if (this.state === 'sword_combo') {
      if (t < 0.55) {
        // Windup 1: draw Furysword back to right side
        const p = t / 0.55;
        const ease = 1 - Math.pow(1 - p, 2);
        humanTorsoPitch = THREE.MathUtils.lerp(0.06, -0.12, ease);
        rightShoulderX = THREE.MathUtils.lerp(-0.25, -0.55, ease);
        rightShoulderY = THREE.MathUtils.lerp(0, -1.15, ease);
        rightShoulderZ = THREE.MathUtils.lerp(-0.22, -0.85, ease);
        rightElbowX = THREE.MathUtils.lerp(-0.75, -0.35, ease);
        swordRotX = THREE.MathUtils.lerp(0.15, 0.35, ease);
        glintOpacity = p > 0.35 ? Math.sin(((p - 0.35) / 0.65) * Math.PI) * 0.9 : 0;
        glintScale = 0.7 + p * 0.8;
      } else if (t < 0.82) {
        // Slash 1: fast horizontal sweep right -> left across front
        const p = (t - 0.55) / 0.27;
        const swing = 1 - Math.pow(1 - p, 2);
        bodyPitch = 0.14 * Math.sin(p * Math.PI);
        humanTorsoPitch = THREE.MathUtils.lerp(-0.12, 0.28, swing);
        rightShoulderX = THREE.MathUtils.lerp(-0.55, -0.95, swing);
        rightShoulderY = THREE.MathUtils.lerp(-1.15, 1.35, swing);
        rightShoulderZ = THREE.MathUtils.lerp(-0.85, 0.55, swing);
        rightElbowX = -0.22;
        swordRotX = 0.92;
        swordRotY = THREE.MathUtils.lerp(-0.35, 0.55, swing);
        swordRotZ = -0.65;
        trailOpacity = 0.78 * Math.sin(p * Math.PI);
        trailRotZ = THREE.MathUtils.lerp(-1.1, 0.95, swing);
        glintOpacity = 0.85;
        glintScale = 1.2;
      } else if (t < 1.08) {
        // Brief windup 2: coil on left side for backhand return
        const p = (t - 0.82) / 0.26;
        const ease = 1 - Math.pow(1 - p, 2);
        humanTorsoPitch = THREE.MathUtils.lerp(0.28, -0.05, ease);
        rightShoulderX = THREE.MathUtils.lerp(-0.95, -0.8, ease);
        rightShoulderY = THREE.MathUtils.lerp(1.35, 1.5, ease);
        rightShoulderZ = THREE.MathUtils.lerp(0.55, 0.85, ease);
        rightElbowX = -0.3;
        swordRotX = 0.95;
        swordRotZ = THREE.MathUtils.lerp(-0.65, 0.55, ease);
        glintOpacity = 0.75 * p;
        glintScale = 0.9 + p * 0.6;
      } else {
        // Slash 2: heavy backhand sweep left -> right
        const p = Math.min(1, (t - 1.08) / 0.28);
        const swing = 1 - Math.pow(1 - p, 2);
        bodyPitch = 0.18 * Math.sin(p * Math.PI);
        humanTorsoPitch = THREE.MathUtils.lerp(-0.05, 0.34, swing);
        rightShoulderX = THREE.MathUtils.lerp(-0.8, -0.75, swing);
        rightShoulderY = THREE.MathUtils.lerp(1.5, -1.35, swing);
        rightShoulderZ = THREE.MathUtils.lerp(0.85, -0.95, swing);
        rightElbowX = -0.18;
        swordRotX = 1.02;
        swordRotY = THREE.MathUtils.lerp(0.55, -0.45, swing);
        swordRotZ = 0.65;
        trailOpacity = 0.86 * Math.sin(p * Math.PI);
        trailRotZ = THREE.MathUtils.lerp(0.95, -1.15, swing);
        glintOpacity = 0.95;
        glintScale = 1.35;
      }
    } else if (this.state === 'lava_spit') {
      if (t < 0.68) {
        // Spider rears up & mouth glows bright orange
        const p = t / 0.68;
        const ease = 1 - Math.pow(1 - p, 2);
        bodyY = 0.45 * ease;
        bodyPitch = -0.34 * ease;
        spiderHeadPitch = -0.35 * ease;
        humanTorsoPitch = -0.25 * ease;
        mouthGlow = 1.2 + ease * 3.8;
        leftShoulderZ = 0.45 * ease;
        rightShoulderZ = -0.45 * ease;
      } else {
        // Snap forward spitting magma onto arena floor
        const p = Math.min(1, (t - 0.68) / 0.2);
        bodyY = THREE.MathUtils.lerp(0.45, 0.0, p);
        bodyPitch = THREE.MathUtils.lerp(-0.34, 0.24, p);
        spiderHeadPitch = THREE.MathUtils.lerp(-0.35, 0.32, p);
        humanTorsoPitch = THREE.MathUtils.lerp(-0.25, 0.18, p);
        mouthGlow = 4.6 * (1 - p * 0.7);
      }
    } else if (this.state === 'chaos_aoe') {
      if (t < 1.05) {
        // Clear iconic telegraph: Quelaag slumps forward hugging the spider's neck while orange-red aura swells
        const p = t / 1.05;
        const ease = 1 - Math.pow(1 - p, 2);
        bodyY = -0.18 * ease;
        humanTorsoPitch = THREE.MathUtils.lerp(0.06, 1.08, ease);
        humanTorsoY = THREE.MathUtils.lerp(1.52, 1.24, ease);
        humanHeadPitch = 0.48 * ease;
        leftShoulderX = THREE.MathUtils.lerp(0.15, 0.85, ease);
        leftShoulderZ = THREE.MathUtils.lerp(0.18, -0.32, ease);
        leftElbowX = THREE.MathUtils.lerp(-0.55, -1.25, ease);
        rightShoulderX = THREE.MathUtils.lerp(-0.25, 0.75, ease);
        rightShoulderZ = THREE.MathUtils.lerp(-0.22, 0.28, ease);
        rightElbowX = THREE.MathUtils.lerp(-0.75, -1.2, ease);

        auraOpacity = 0.22 + ease * 0.56;
        auraScale = 0.9 + ease * 1.9 + Math.sin(p * 24) * 0.12;
      } else {
        // Explosion burst outward
        const p = Math.min(1, (t - 1.05) / 0.21);
        humanTorsoPitch = THREE.MathUtils.lerp(1.08, -0.22, p);
        humanTorsoY = THREE.MathUtils.lerp(1.24, 1.56, p);
        leftShoulderZ = 0.65;
        rightShoulderZ = -0.65;
        auraOpacity = 0.88 * (1 - p);
        auraScale = 2.8 + p * 2.2;
      }
    } else if (this.state === 'leap_slam') {
      if (t < 0.4) {
        // Crouch down coiling legs
        const p = t / 0.4;
        bodyY = -0.38 * p;
        bodyPitch = 0.16 * p;
        humanTorsoPitch = 0.35 * p;
      } else if (t < 0.86) {
        // Airborne arc
        const p = (t - 0.4) / 0.46;
        bodyPitch = THREE.MathUtils.lerp(-0.28, 0.28, p);
        humanTorsoPitch = 0.22;
        rightShoulderX = -1.1;
        rightElbowX = -0.35;
      } else {
        // Heavy landing impact
        const p = Math.min(1, (t - 0.86) / 0.18);
        bodyY = -0.28 * (1 - p);
        bodyPitch = 0.22 * (1 - p);
        humanTorsoPitch = 0.4 * (1 - p);
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      bodyY = THREE.MathUtils.lerp(-0.14, 0, p);
      humanTorsoPitch = THREE.MathUtils.lerp(0.24, 0.06, p);
    }

    this.spiderMouthMat.emissiveIntensity = mouthGlow;

    const isAttacking =
      this.state === 'sword_combo' ||
      this.state === 'lava_spit' ||
      this.state === 'chaos_aoe' ||
      this.state === 'leap_slam';
    const blend = isAttacking ? Math.min(1, dt * 32) : Math.min(1, dt * 12);

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, bodyPitch, blend);
    this.bodyPivot.rotation.z = THREE.MathUtils.lerp(this.bodyPivot.rotation.z, bodyRoll, blend);
    this.spiderHeadPivot.rotation.x = THREE.MathUtils.lerp(
      this.spiderHeadPivot.rotation.x,
      spiderHeadPitch,
      blend
    );

    this.humanTorsoPivot.position.y = THREE.MathUtils.lerp(
      this.humanTorsoPivot.position.y,
      humanTorsoY,
      blend
    );
    this.humanTorsoPivot.rotation.x = THREE.MathUtils.lerp(
      this.humanTorsoPivot.rotation.x,
      humanTorsoPitch,
      blend
    );
    this.humanHeadPivot.rotation.x = THREE.MathUtils.lerp(
      this.humanHeadPivot.rotation.x,
      humanHeadPitch,
      blend
    );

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

    // 8 Articulated Spider Legs skitter animation
    const isMoving = this.state === 'chase';
    const isCrouched = this.state === 'leap_slam' && t < 0.4;
    const isAirborne = this.state === 'leap_slam' && t >= 0.4 && t < 0.86;
    const isReared = this.state === 'lava_spit' && t < 0.68;

    for (let i = 0; i < this.spiderLegs.length; i++) {
      const leg = this.spiderLegs[i];
      let targetYaw = leg.baseYaw;
      let targetHipRoll = leg.baseHipRoll;
      let targetKneeRoll = leg.baseKneeRoll;

      if (isMoving) {
        const s = Math.sin(this.walkCycle + leg.phaseOffset);
        const lift = Math.max(0, Math.cos(this.walkCycle + leg.phaseOffset));
        targetYaw += s * 0.24 * leg.side;
        targetHipRoll += lift * 0.28 * leg.side;
        targetKneeRoll -= lift * 0.22 * leg.side;
      } else if (isCrouched) {
        targetHipRoll += 0.34 * leg.side;
        targetKneeRoll -= 0.45 * leg.side;
      } else if (isAirborne) {
        targetHipRoll -= 0.28 * leg.side;
        targetKneeRoll += 0.32 * leg.side;
      } else if (isReared && i < 4) {
        // Front 4 legs lift up while spider rears up to spit lava
        targetHipRoll += 0.55 * leg.side;
        targetKneeRoll += 0.25 * leg.side;
      }

      leg.hipPivot.rotation.y = THREE.MathUtils.lerp(leg.hipPivot.rotation.y, targetYaw, blend);
      leg.hipPivot.rotation.z = THREE.MathUtils.lerp(leg.hipPivot.rotation.z, targetHipRoll, blend);
      leg.kneePivot.rotation.z = THREE.MathUtils.lerp(leg.kneePivot.rotation.z, targetKneeRoll, blend);
    }

    // Flowing hair locks gentle sway
    const hairTime = performance.now() * 0.003;
    for (let i = 0; i < this.hairLocks.length; i++) {
      const lock = this.hairLocks[i];
      lock.pivot.rotation.x = lock.baseRx + Math.sin(hairTime + i * 0.8) * 0.06;
      lock.pivot.rotation.z = lock.baseRz + Math.cos(hairTime + i * 0.7) * 0.04;
    }

    // Glint, slash trail & chaos aura meshes
    this.swordGlintMesh.visible = glintOpacity > 0.02;
    this.swordGlintMat.opacity = glintOpacity;
    this.swordGlintMesh.scale.setScalar(glintScale);

    this.slashTrailMesh.visible = trailOpacity > 0.02;
    this.slashTrailMat.opacity = trailOpacity;
    this.slashTrailMesh.rotation.z = trailRotZ;

    this.chaosAuraMesh.visible = auraOpacity > 0.02;
    this.chaosAuraMat.opacity = auraOpacity;
    this.chaosAuraMesh.scale.setScalar(auraScale);
  }

  private animateDead(): void {
    this.position.y = Math.max(0, this.position.y - 8 * 0.016);
    const p = Math.min(1, this.stateTimer / 1.5);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.position.y = -eased * 0.55;
    this.bodyPivot.rotation.z = eased * 0.28;
    this.bodyPivot.rotation.x = eased * 0.16;
    this.humanTorsoPivot.rotation.x = 0.06 + eased * 1.15;
    this.humanHeadPivot.rotation.x = eased * 0.42;
    this.rightShoulderPivot.rotation.x = -0.25 + eased * 0.9;

    for (const leg of this.spiderLegs) {
      leg.hipPivot.rotation.z = THREE.MathUtils.lerp(
        leg.baseHipRoll,
        leg.baseHipRoll + 0.45 * leg.side,
        eased
      );
      leg.kneePivot.rotation.z = THREE.MathUtils.lerp(
        leg.baseKneeRoll,
        leg.baseKneeRoll - 0.65 * leg.side,
        eased
      );
    }

    this.magmaMat.emissiveIntensity = Math.max(0, 1.5 * (1 - p));
    this.spiderEyeMat.emissiveIntensity = Math.max(0, 2.2 * (1 - p));
    this.spiderMouthMat.emissiveIntensity = 0;
    this.furyswordMat.emissiveIntensity = Math.max(0, 1.85 * (1 - p));
    this.setCarapaceEmissive(0x000000, 0);
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.shockwaveMesh);
    for (const pool of this.lavaPools) {
      scene.remove(pool.mesh);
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
