import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type NitoState =
  | 'idle'
  | 'chase'
  | 'gravelord_sword_dance'
  | 'miasma_aoe'
  | 'cleave_sweep'
  | 'overhead_chop'
  | 'recover'
  | 'dead';

type AttackKind =
  | 'gravelord_sword_dance'
  | 'miasma_aoe'
  | 'cleave_sweep'
  | 'overhead_chop';

const CHASE_SPEED_P1 = 2.55;
const CHASE_SPEED_P2 = 3.05;
const TURN_SPEED_P1 = 2.0;
const TURN_SPEED_P2 = 2.5;

const ARENA_CLAMP_X = 13.5;
const ARENA_CLAMP_Z = 16.5;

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
 * Gravelord Nito (Nito, el Rey del Cementerio) boss implementation.
 * ~4.8 units tall skeletal amalgam of fused bones, skulls, and necrotic cloak.
 * Signature moves: Gravelord Sword Dance (ground-erupting spectral sword spike)
 * and Dark Miasma AoE close-range punish.
 */
export class GravelordNito implements IBoss {
  public readonly id = 'nito' as const;
  public readonly name = 'Nito, el Rey del Cementerio';
  public readonly arenaTheme = 'tomb' as const;
  public readonly group: THREE.Group;
  public readonly maxHp = 1100;

  public hp = 1100;
  public phase: 1 | 2 = 1;
  public isDead = false;

  private readonly position: THREE.Vector3;
  private readonly radius = 1.75;
  private rotationY = 0;
  private state: NitoState = 'idle';
  private activeHitbox: AttackHitbox;

  // Rig pivots
  private bodyPivot: THREE.Group;
  private torsoGroup: THREE.Group;
  private headGroup: THREE.Group;
  private leftArmPivot: THREE.Group;
  private rightArmPivot: THREE.Group;
  private swordPivot: THREE.Group;
  private swordTipAnchor: THREE.Object3D;

  // Visual materials & FX meshes
  private boneMaterials: THREE.MeshStandardMaterial[] = [];
  private cloakMaterials: THREE.MeshStandardMaterial[] = [];
  private coreMat: THREE.MeshStandardMaterial;
  private eyeMat: THREE.MeshStandardMaterial;
  private swordEdgeMat: THREE.MeshStandardMaterial;
  private glintMesh: THREE.Mesh;
  private glintMat: THREE.MeshBasicMaterial;

  // World-space Spectral Gravelord Floor Spike FX
  private warningRingMesh: THREE.Mesh;
  private warningRingMat: THREE.MeshBasicMaterial;
  private warningInnerMat: THREE.MeshBasicMaterial;
  private floorSpikeMesh: THREE.Mesh;
  private floorSpikeMat: THREE.MeshStandardMaterial;
  private floorSpikeEdgeMat: THREE.MeshBasicMaterial;
  private readonly spikePos = new THREE.Vector3();
  private spikeTargetLocked = false;

  // World-space Dark Miasma / Slam shockwave ring
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveOuterMat: THREE.MeshBasicMaterial;
  private shockwaveInnerMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.75;
  private shockwaveMaxRadius = 4.8;

  // Combat & AI state
  private stateTimer = 0;
  private recoverDuration = 0.78;
  private floatCycle = 0;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private swordDanceCooldown = 1.8;
  private miasmaCooldown = 2.0;
  private chaseMinTimer = 0;
  private lastAttack: AttackKind | null = null;
  private repeatCount = 0;
  private event1Fired = false;
  private event2Fired = false;
  private event3Fired = false;

  // Scratch vectors
  private readonly swordWorldPos = new THREE.Vector3();
  private readonly lockOnPos = new THREE.Vector3();
  private readonly impactPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.activeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.65,
      damage: 32,
      staminaDamage: 36,
      knockback: 7.5,
      hitId: 0,
    };

    // --- MATERIALS ---
    const ivoryMat = new THREE.MeshStandardMaterial({
      color: 0xd6ccb8,
      roughness: 0.76,
      metalness: 0.08,
      flatShading: true,
    });
    const agedBoneMat = new THREE.MeshStandardMaterial({
      color: 0xb0a38d,
      roughness: 0.84,
      metalness: 0.08,
      flatShading: true,
    });
    const darkBoneMat = new THREE.MeshStandardMaterial({
      color: 0x5c554b,
      roughness: 0.82,
      metalness: 0.16,
      flatShading: true,
    });
    const hornMat = new THREE.MeshStandardMaterial({
      color: 0x2a2724,
      roughness: 0.62,
      metalness: 0.22,
      flatShading: true,
    });
    this.boneMaterials.push(ivoryMat, agedBoneMat, darkBoneMat, hornMat);

    const cloakMainMat = new THREE.MeshStandardMaterial({
      color: 0x15171a,
      roughness: 0.94,
      metalness: 0.04,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const cloakRagMat = new THREE.MeshStandardMaterial({
      color: 0x1e2226,
      roughness: 0.9,
      metalness: 0.06,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    this.cloakMaterials.push(cloakMainMat, cloakRagMat);

    this.coreMat = new THREE.MeshStandardMaterial({
      color: 0x1b5e47,
      emissive: 0x38e59b,
      emissiveIntensity: 1.45,
      roughness: 0.45,
      metalness: 0.1,
      flatShading: true,
    });

    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xb8ffdf,
      emissive: 0x66ffaa,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });

    const swordBladeMat = new THREE.MeshStandardMaterial({
      color: 0x3b3833,
      roughness: 0.58,
      metalness: 0.42,
      flatShading: true,
    });
    this.boneMaterials.push(swordBladeMat);

    this.swordEdgeMat = new THREE.MeshStandardMaterial({
      color: 0x3b7a5e,
      emissive: 0x4ef2a1,
      emissiveIntensity: 0.65,
      roughness: 0.35,
      metalness: 0.45,
      flatShading: true,
    });

    // --- PROCEDURAL LOW-POLY SKELETAL AMALGAM (~4.8 UNITS TALL) ---
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // Lower necrotic cloak mound draping to the tomb floor
    const cloakBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.02, 1.72, 2.25, 11, 2, true),
      cloakMainMat
    );
    cloakBase.position.y = 1.12;
    cloakBase.castShadow = true;
    cloakBase.receiveShadow = true;
    this.bodyPivot.add(cloakBase);

    const cloakInner = new THREE.Mesh(
      new THREE.ConeGeometry(1.48, 2.3, 9),
      cloakMainMat
    );
    cloakInner.position.y = 1.15;
    cloakInner.castShadow = true;
    this.bodyPivot.add(cloakInner);

    // Tattered necrotic cloak strips draping around the base
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * Math.PI * 2;
      const rag = new THREE.Mesh(
        new THREE.ConeGeometry(0.46, 1.95 + (i % 3) * 0.25, 4),
        i % 2 === 0 ? cloakRagMat : cloakMainMat
      );
      rag.position.set(Math.sin(angle) * 1.18, 0.96, Math.cos(angle) * 1.18);
      rag.rotation.x = Math.cos(angle) * 0.22;
      rag.rotation.z = -Math.sin(angle) * 0.22;
      rag.rotation.y = angle;
      rag.castShadow = true;
      this.bodyPivot.add(rag);
    }

    // Mound of fused lower skulls & bone ribs emerging from the cloak
    for (let i = 0; i < 9; i++) {
      const angle = (i / 9) * Math.PI * 2 + 0.2;
      const dist = 0.92 + (i % 2) * 0.22;
      const y = 0.52 + (i % 3) * 0.42;
      const miniSkull = this.createMiniSkull(
        i % 2 === 0 ? ivoryMat : agedBoneMat,
        cloakMainMat
      );
      miniSkull.position.set(Math.sin(angle) * dist, y, Math.cos(angle) * dist);
      miniSkull.rotation.set(
        ((i % 3) - 1) * 0.35,
        angle + (i % 2) * 0.4,
        ((i % 2) - 0.5) * 0.3
      );
      miniSkull.scale.setScalar(0.82 + (i % 3) * 0.14);
      this.bodyPivot.add(miniSkull);
    }

    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + 0.4;
      const boneShard = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.11, 0.95, 5),
        i % 2 === 0 ? agedBoneMat : darkBoneMat
      );
      boneShard.position.set(
        Math.sin(angle) * 1.05,
        1.15 + (i % 2) * 0.35,
        Math.cos(angle) * 1.05
      );
      boneShard.rotation.set(Math.cos(angle) * 0.55, angle, -Math.sin(angle) * 0.55);
      boneShard.castShadow = true;
      this.bodyPivot.add(boneShard);
    }

    // --- UPPER TORSO & RIB AMALGAM ---
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 2.15, 0);
    this.bodyPivot.add(this.torsoGroup);

    // Eerie glowing necrotic green-teal inner core
    const innerCore = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.76, 1),
      this.coreMat
    );
    innerCore.position.set(0, 0.68, 0.04);
    innerCore.scale.set(1.05, 1.25, 0.92);
    this.torsoGroup.add(innerCore);

    const upperCore = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.48, 0),
      this.coreMat
    );
    upperCore.position.set(0, 1.18, 0.08);
    this.torsoGroup.add(upperCore);

    // Hunched vertebral spine column
    for (let i = 0; i < 6; i++) {
      const vertebra = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.24 - i * 0.015, 0),
        i % 2 === 0 ? ivoryMat : agedBoneMat
      );
      vertebra.position.set(0, 0.08 + i * 0.28, -0.36 + i * 0.05);
      vertebra.castShadow = true;
      this.torsoGroup.add(vertebra);

      const spineSpike = new THREE.Mesh(
        new THREE.ConeGeometry(0.09, 0.42, 4),
        darkBoneMat
      );
      spineSpike.position.set(0, 0.1 + i * 0.28, -0.58 + i * 0.05);
      spineSpike.rotation.x = -Math.PI * 0.42;
      this.torsoGroup.add(spineSpike);
    }

    // Sternum & fused ribcage arches wrapping the glowing core
    const sternum = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 1.12, 0.22),
      ivoryMat
    );
    sternum.position.set(0, 0.72, 0.74);
    sternum.castShadow = true;
    this.torsoGroup.add(sternum);

    for (let r = 0; r < 5; r++) {
      const y = 0.26 + r * 0.23;
      const spread = 0.78 + Math.sin((r / 4) * Math.PI) * 0.24;
      for (const side of [-1, 1]) {
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(0.76, 0.12, 0.16),
          r % 2 === 0 ? ivoryMat : agedBoneMat
        );
        rib.position.set(side * (spread * 0.56), y, 0.36);
        rib.rotation.y = side * -0.55;
        rib.rotation.z = side * -0.18;
        rib.castShadow = true;
        this.torsoGroup.add(rib);

        const ribBack = new THREE.Mesh(
          new THREE.BoxGeometry(0.66, 0.11, 0.14),
          agedBoneMat
        );
        ribBack.position.set(side * (spread * 0.68), y + 0.04, -0.14);
        ribBack.rotation.y = side * 0.52;
        ribBack.rotation.z = side * 0.12;
        ribBack.castShadow = true;
        this.torsoGroup.add(ribBack);
      }
    }

    // Massive bone collar & tattered mantle shoulders
    const shoulderMantle = new THREE.Mesh(
      new THREE.CylinderGeometry(1.26, 1.48, 0.62, 10, 1, true),
      cloakRagMat
    );
    shoulderMantle.position.set(0, 1.24, -0.04);
    shoulderMantle.castShadow = true;
    this.torsoGroup.add(shoulderMantle);

    // Fused skulls embedded into Nito's shoulder mounds
    const shoulderSkulls: Array<[number, number, number, number]> = [
      [-1.08, 1.42, 0.18, 1.05],
      [1.08, 1.44, 0.16, 1.05],
      [-0.78, 1.48, -0.35, 0.92],
      [0.78, 1.48, -0.35, 0.92],
      [-0.54, 1.36, 0.54, 0.85],
      [0.54, 1.36, 0.54, 0.85],
    ];
    for (const [sx, sy, sz, sc] of shoulderSkulls) {
      const sk = this.createMiniSkull(ivoryMat, cloakMainMat);
      sk.position.set(sx, sy, sz);
      sk.rotation.y = Math.atan2(sx, sz);
      sk.scale.setScalar(sc);
      this.torsoGroup.add(sk);
    }

    // --- LARGE HORNED GRAVELORD SKULL HEAD (~4.8 units tall at horn tips) ---
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.62, 0.24);
    this.torsoGroup.add(this.headGroup);

    // Tattered cowl framing the skull
    const hood = new THREE.Mesh(
      new THREE.ConeGeometry(0.76, 1.05, 7),
      cloakMainMat
    );
    hood.position.set(0, 0.26, -0.2);
    hood.rotation.x = 0.34;
    hood.castShadow = true;
    this.headGroup.add(hood);

    const cranium = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.48, 0),
      ivoryMat
    );
    cranium.position.set(0, 0.3, 0.08);
    cranium.scale.set(0.95, 1.08, 1.12);
    cranium.castShadow = true;
    this.headGroup.add(cranium);

    const brow = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.16, 0.3),
      agedBoneMat
    );
    brow.position.set(0, 0.42, 0.4);
    brow.rotation.x = 0.16;
    this.headGroup.add(brow);

    for (const side of [-1, 1]) {
      const socket = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, 0.17, 0.14),
        cloakMainMat
      );
      socket.position.set(side * 0.18, 0.28, 0.46);
      this.headGroup.add(socket);

      const eye = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.068, 0),
        this.eyeMat
      );
      eye.position.set(side * 0.18, 0.28, 0.51);
      this.headGroup.add(eye);

      const cheek = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.22, 0.28),
        agedBoneMat
      );
      cheek.position.set(side * 0.24, 0.14, 0.36);
      cheek.rotation.y = side * 0.3;
      this.headGroup.add(cheek);

      // Sweeping curved Gravelord horns (tips reach ~4.84 world Y)
      const hornLower = new THREE.Mesh(
        new THREE.ConeGeometry(0.11, 0.62, 5),
        hornMat
      );
      hornLower.position.set(side * 0.44, 0.64, 0.02);
      hornLower.rotation.z = side * -0.58;
      hornLower.rotation.x = -0.18;
      hornLower.castShadow = true;
      this.headGroup.add(hornLower);

      const hornTip = new THREE.Mesh(
        new THREE.ConeGeometry(0.065, 0.56, 5),
        hornMat
      );
      hornTip.position.set(side * 0.58, 1.02, 0.1);
      hornTip.rotation.z = side * -0.14;
      hornTip.rotation.x = 0.24;
      hornTip.castShadow = true;
      this.headGroup.add(hornTip);
    }

    const nasalCavity = new THREE.Mesh(
      new THREE.ConeGeometry(0.08, 0.18, 3),
      cloakMainMat
    );
    nasalCavity.position.set(0, 0.18, 0.52);
    nasalCavity.rotation.x = Math.PI * 0.5;
    this.headGroup.add(nasalCavity);

    const jaw = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.2, 0.44),
      agedBoneMat
    );
    jaw.position.set(0, -0.02, 0.26);
    jaw.rotation.x = 0.16;
    this.headGroup.add(jaw);

    for (let t = -2; t <= 2; t++) {
      const tooth = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, 0.11, 0.06),
        ivoryMat
      );
      tooth.position.set(t * 0.08, 0.08, 0.47);
      this.headGroup.add(tooth);
    }

    // --- LEFT SKELETAL CLAW ARM ---
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-1.26, 1.24, 0.06);
    this.torsoGroup.add(this.leftArmPivot);

    const leftPauldron = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.42, 0),
      agedBoneMat
    );
    leftPauldron.castShadow = true;
    this.leftArmPivot.add(leftPauldron);

    const leftHumerus = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.12, 0.92, 6),
      ivoryMat
    );
    leftHumerus.position.set(-0.06, -0.48, 0);
    leftHumerus.castShadow = true;
    this.leftArmPivot.add(leftHumerus);

    const leftForearm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.09, 0.92, 6),
      agedBoneMat
    );
    leftForearm.position.set(-0.08, -1.24, 0.26);
    leftForearm.rotation.x = -0.58;
    leftForearm.castShadow = true;
    this.leftArmPivot.add(leftForearm);

    const leftSleeve = new THREE.Mesh(
      new THREE.ConeGeometry(0.38, 1.05, 5, 1, true),
      cloakMainMat
    );
    leftSleeve.position.set(-0.1, -0.82, 0.06);
    this.leftArmPivot.add(leftSleeve);

    for (let c = -1; c <= 1; c++) {
      const claw = new THREE.Mesh(
        new THREE.ConeGeometry(0.045, 0.46, 4),
        darkBoneMat
      );
      claw.position.set(-0.08 + c * 0.1, -1.72, 0.56);
      claw.rotation.x = Math.PI * 0.72;
      this.leftArmPivot.add(claw);
    }

    // --- RIGHT SKELETAL ARM & GRAVELORD SWORD ---
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(1.28, 1.24, 0.06);
    this.torsoGroup.add(this.rightArmPivot);

    const rightPauldron = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.46, 0),
      agedBoneMat
    );
    rightPauldron.castShadow = true;
    this.rightArmPivot.add(rightPauldron);

    const rightHumerus = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.13, 0.94, 6),
      ivoryMat
    );
    rightHumerus.position.set(0.06, -0.48, 0);
    rightHumerus.castShadow = true;
    this.rightArmPivot.add(rightHumerus);

    const rightForearm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.1, 0.94, 6),
      agedBoneMat
    );
    rightForearm.position.set(0.08, -1.24, 0.22);
    rightForearm.rotation.x = -0.48;
    rightForearm.castShadow = true;
    this.rightArmPivot.add(rightForearm);

    const rightSleeve = new THREE.Mesh(
      new THREE.ConeGeometry(0.4, 1.0, 5, 1, true),
      cloakMainMat
    );
    rightSleeve.position.set(0.1, -0.8, 0.05);
    this.rightArmPivot.add(rightSleeve);

    // Gravelord Sword pivot at right skeletal hand
    this.swordPivot = new THREE.Group();
    this.swordPivot.position.set(0.08, -1.62, 0.42);
    this.rightArmPivot.add(this.swordPivot);

    const hilt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.075, 0.76, 6),
      darkBoneMat
    );
    hilt.position.y = -0.14;
    this.swordPivot.add(hilt);

    const pommel = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.14, 0),
      ivoryMat
    );
    pommel.position.y = -0.54;
    this.swordPivot.add(pommel);

    // Jagged rib-like bone crossguard
    const guard = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.14, 0.2),
      ivoryMat
    );
    guard.position.y = 0.24;
    guard.castShadow = true;
    this.swordPivot.add(guard);

    for (const side of [-1, 1]) {
      const guardFang = new THREE.Mesh(
        new THREE.ConeGeometry(0.07, 0.34, 4),
        agedBoneMat
      );
      guardFang.position.set(side * 0.36, 0.34, 0);
      guardFang.rotation.z = side * -0.45;
      this.swordPivot.add(guardFang);
    }

    // Jagged curved Gravelord Sword blade (lower + curved upper segment)
    const lowerBlade = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 1.55, 0.32),
      swordBladeMat
    );
    lowerBlade.position.set(0, 1.05, 0.03);
    lowerBlade.rotation.x = 0.06;
    lowerBlade.castShadow = true;
    this.swordPivot.add(lowerBlade);

    const upperBlade = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 1.55, 4),
      swordBladeMat
    );
    upperBlade.position.set(0, 2.48, 0.22);
    upperBlade.rotation.x = 0.18;
    upperBlade.scale.set(0.65, 1.0, 1.25);
    upperBlade.castShadow = true;
    this.swordPivot.add(upperBlade);

    // Sickly necrotic green cutting edge along the curved front
    const lowerEdge = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 1.55, 0.12),
      this.swordEdgeMat
    );
    lowerEdge.position.set(0, 1.05, 0.2);
    lowerEdge.rotation.x = 0.06;
    this.swordPivot.add(lowerEdge);

    const upperEdge = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 1.28, 0.11),
      this.swordEdgeMat
    );
    upperEdge.position.set(0, 2.38, 0.35);
    upperEdge.rotation.x = 0.24;
    this.swordPivot.add(upperEdge);

    // Serrated dorsal bone teeth on back of blade
    for (let s = 0; s < 5; s++) {
      const serration = new THREE.Mesh(
        new THREE.ConeGeometry(0.06, 0.28, 4),
        ivoryMat
      );
      serration.position.set(0, 0.65 + s * 0.42, -0.15 + s * 0.02);
      serration.rotation.x = -Math.PI * 0.38;
      this.swordPivot.add(serration);
    }

    // Sword tip anchor & glint
    this.swordTipAnchor = new THREE.Object3D();
    this.swordTipAnchor.position.set(0, 3.12, 0.36);
    this.swordPivot.add(this.swordTipAnchor);

    this.glintMat = new THREE.MeshBasicMaterial({
      color: 0x88ffbb,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glintMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.4, 0),
      this.glintMat
    );
    this.glintMesh.position.copy(this.swordTipAnchor.position);
    this.glintMesh.visible = false;
    this.swordPivot.add(this.glintMesh);

    // --- WORLD-SPACE SPECTRAL GRAVELORD FLOOR SPIKE FX ---
    const warningGeo = new THREE.RingGeometry(1.52, 1.95, 36);
    this.warningRingMat = new THREE.MeshBasicMaterial({
      color: 0x66ffaa,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.warningRingMesh = new THREE.Mesh(warningGeo, this.warningRingMat);
    this.warningRingMesh.rotation.x = -Math.PI / 2;
    this.warningRingMesh.visible = false;

    this.warningInnerMat = new THREE.MeshBasicMaterial({
      color: 0x38e59b,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const warningInner = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.65, 6),
      this.warningInnerMat
    );
    warningInner.position.z = 0.01;
    this.warningRingMesh.add(warningInner);
    scene.add(this.warningRingMesh);

    // Huge jagged spectral Gravelord sword erupting straight out of the tomb floor
    this.floorSpikeMat = new THREE.MeshStandardMaterial({
      color: 0x164a36,
      emissive: 0x38e59b,
      emissiveIntensity: 1.65,
      transparent: true,
      opacity: 0.92,
      roughness: 0.3,
      metalness: 0.25,
      flatShading: true,
    });
    this.floorSpikeEdgeMat = new THREE.MeshBasicMaterial({
      color: 0x88ffcb,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const spikeBladeGeo = new THREE.ConeGeometry(0.62, 4.35, 5);
    this.floorSpikeMesh = new THREE.Mesh(spikeBladeGeo, this.floorSpikeMat);
    this.floorSpikeMesh.scale.set(0.45, 1.0, 1.15);
    this.floorSpikeMesh.position.set(0, -4.2, 0);
    this.floorSpikeMesh.visible = false;

    const spikeInnerBlade = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 4.5, 4),
      this.floorSpikeEdgeMat
    );
    spikeInnerBlade.position.y = 0.1;
    this.floorSpikeMesh.add(spikeInnerBlade);

    // Jagged spectral bone-barbs protruding along the erupting sword
    for (let b = 0; b < 4; b++) {
      const barb = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 1.05, 4),
        this.floorSpikeMat
      );
      barb.position.set(0, -1.0 + b * 0.72, (b % 2 === 0 ? 1 : -1) * 0.42);
      barb.rotation.x = (b % 2 === 0 ? 1 : -1) * 0.48;
      this.floorSpikeMesh.add(barb);
    }
    scene.add(this.floorSpikeMesh);

    // --- WORLD-SPACE SHOCKWAVE RING (DARK MIASMA & OVERHEAD CHOP) ---
    const shockGeo = new THREE.RingGeometry(0.55, 1.0, 36);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0x4b1278,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.Mesh(shockGeo, this.shockwaveMat);
    this.shockwaveMesh.rotation.x = -Math.PI / 2;
    this.shockwaveMesh.visible = false;

    this.shockwaveOuterMat = new THREE.MeshBasicMaterial({
      color: 0x13041f,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const shockOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.84, 1.08, 36),
      this.shockwaveOuterMat
    );
    shockOuter.position.z = 0.005;
    this.shockwaveMesh.add(shockOuter);

    this.shockwaveInnerMat = new THREE.MeshBasicMaterial({
      color: 0x9d4edd,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const shockInner = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.64, 36),
      this.shockwaveInnerMat
    );
    shockInner.position.z = 0.01;
    this.shockwaveMesh.add(shockInner);
    scene.add(this.shockwaveMesh);

    scene.add(this.group);
    this.reset();
  }

  private createMiniSkull(
    boneMat: THREE.Material,
    darkMat: THREE.Material
  ): THREE.Group {
    const skull = new THREE.Group();
    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), boneMat);
    head.castShadow = true;
    skull.add(head);

    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.2), boneMat);
    jaw.position.set(0, -0.15, 0.08);
    skull.add(jaw);

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 0.06), darkMat);
      eye.position.set(side * 0.08, 0.02, 0.21);
      skull.add(eye);
    }
    return skull;
  }

  public getTargets(): BossTarget[] {
    this.lockOnPos.set(this.position.x, this.position.y + 2.7, this.position.z);
    return [
      {
        id: this.id,
        position: this.position,
        radius: this.radius,
        lockOnPoint: this.lockOnPos.clone(),
        isAlive: !this.isDead,
      },
    ];
  }

  public getActiveHitboxes(): AttackHitbox[] {
    return this.activeHitbox.active ? [this.activeHitbox] : [];
  }

  public resolveArenaCollision(
    resolveCircle: (pos: THREE.Vector3, radius: number) => void
  ): void {
    resolveCircle(this.position, this.radius);
    this.group.position.x = this.position.x;
    this.group.position.z = this.position.z;
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.phase = 1;
    this.phase2Triggered = false;
    this.isDead = false;

    this.position.set(0, 0, -10);
    this.rotationY = 0;
    this.group.rotation.y = 0;
    this.group.position.copy(this.position);

    this.state = 'chase';
    this.stateTimer = 0;
    this.recoverDuration = 0.78;
    this.floatCycle = 0;
    this.hitFlashTimer = 0;
    this.swordDanceCooldown = 1.8;
    this.miasmaCooldown = 2.0;
    this.chaseMinTimer = 0.45;
    this.lastAttack = null;
    this.repeatCount = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.event3Fired = false;
    this.spikeTargetLocked = false;

    this.activeHitbox.active = false;
    this.activeHitbox.hitId = 0;
    this.activeHitbox.isShockwave = false;

    this.warningRingMesh.visible = false;
    this.warningRingMat.opacity = 0;
    this.warningInnerMat.opacity = 0;

    this.floorSpikeMesh.visible = false;
    this.floorSpikeMesh.position.set(0, -4.2, 0);

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;
    this.shockwaveOuterMat.opacity = 0;
    this.shockwaveInnerMat.opacity = 0;

    this.glintMesh.visible = false;
    this.glintMat.opacity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0.14, 0, 0);
    this.headGroup.rotation.set(-0.08, 0, 0);
    this.leftArmPivot.rotation.set(-0.26, 0, 0.16);
    this.rightArmPivot.rotation.set(-0.22, 0, -0.14);
    this.swordPivot.rotation.set(1.45, 0, 0);

    this.coreMat.emissive.setHex(0x38e59b);
    this.coreMat.emissiveIntensity = 1.45;
    this.eyeMat.emissive.setHex(0x66ffaa);
    this.eyeMat.emissiveIntensity = 2.2;
    this.swordEdgeMat.emissive.setHex(0x4ef2a1);
    this.swordEdgeMat.emissiveIntensity = 0.65;
    this.setBodyEmissive(0x000000, 0);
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

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - clampedDt);
    }

    if (this.isDead || this.state === 'dead') {
      this.isDead = true;
      this.state = 'dead';
      this.activeHitbox.active = false;
      this.warningRingMesh.visible = false;
      this.floorSpikeMesh.visible = false;
      this.glintMesh.visible = false;
      this.stateTimer += clampedDt;
      this.animateDead();
      this.group.rotation.y = this.rotationY;
      this.group.updateMatrixWorld(true);
      return;
    }

    // Phase 2 transition at <= 50% HP
    if (!this.phase2Triggered && this.hp <= this.maxHp * 0.5) {
      this.phase2Triggered = true;
      this.phase = 2;
      sound.playBossRoar();
      onParticle?.(
        new THREE.Vector3(this.position.x, 2.8, this.position.z),
        0x52ffb8,
        28,
        6.5
      );
    }

    if (this.swordDanceCooldown > 0) {
      this.swordDanceCooldown = Math.max(0, this.swordDanceCooldown - clampedDt);
    }
    if (this.miasmaCooldown > 0) {
      this.miasmaCooldown = Math.max(0, this.miasmaCooldown - clampedDt);
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));

    const recoverScale = this.phase === 2 ? 0.84 : 1.0;
    let useSwordWorldHitbox = false;

    switch (this.state) {
      case 'idle': {
        this.activeHitbox.active = false;
        this.state = 'chase';
        this.stateTimer = 0;
        break;
      }

      case 'chase': {
        this.activeHitbox.active = false;
        this.warningRingMesh.visible = false;
        this.floorSpikeMesh.visible = false;
        this.stateTimer += clampedDt;
        this.chaseMinTimer = Math.max(0, this.chaseMinTimer - clampedDt);

        const turnRate = this.phase === 2 ? TURN_SPEED_P2 : TURN_SPEED_P1;
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, turnRate * clampedDt);

        if (dist > 3.1) {
          const moveSpeed = this.phase === 2 ? CHASE_SPEED_P2 : CHASE_SPEED_P1;
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * moveSpeed * clampedDt;
          this.position.z += fwdZ * moveSpeed * clampedDt;
          this.floatCycle += clampedDt * (this.phase === 2 ? 4.4 : 3.6);
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'gravelord_sword_dance': {
        // Telegraph 0.00..0.95s (plunge sword into floor, roar at 0.10s, lock playerPos at 0.45s, NO hitbox)
        // Eruption 0.95..1.20s (floorSpikeMesh erupts, hitbox active 0.95..1.16s at spikePos)
        // Recede 1.20..1.45s -> Recovery 0.78s
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.42) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.6 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.10) {
          this.event1Fired = true;
          sound.playBossRoar();
        }

        if (!this.spikeTargetLocked && t >= 0.45) {
          this.spikeTargetLocked = true;
          const clampedX = Math.max(-ARENA_CLAMP_X, Math.min(ARENA_CLAMP_X, playerPos.x));
          const clampedZ = Math.max(-ARENA_CLAMP_Z, Math.min(ARENA_CLAMP_Z, playerPos.z));
          this.spikePos.set(clampedX, 0, clampedZ);
          this.warningRingMesh.position.set(this.spikePos.x, 0.06, this.spikePos.z);
          this.warningRingMesh.scale.setScalar(1.0);
          this.warningRingMesh.visible = true;
          this.floorSpikeMesh.position.set(this.spikePos.x, -4.2, this.spikePos.z);
          this.floorSpikeMesh.rotation.y = this.rotationY + 0.35;
        }

        if (this.spikeTargetLocked && t < 1.18) {
          const pulse = 0.94 + Math.sin(t * 24) * 0.08;
          this.warningRingMesh.scale.setScalar(pulse);
          if (t < 0.95) {
            const p = (t - 0.45) / 0.5;
            this.warningRingMat.opacity = 0.42 + p * 0.5;
            this.warningInnerMat.opacity = 0.3 + p * 0.55;
            this.warningRingMesh.rotation.z = t * 1.8;
          } else {
            const fade = Math.max(0, 1 - (t - 0.95) / 0.23);
            this.warningRingMat.opacity = 0.85 * fade;
            this.warningInnerMat.opacity = 0.75 * fade;
          }
        } else if (t >= 1.18) {
          this.warningRingMesh.visible = false;
        }

        if (!this.event2Fired && t >= 0.95) {
          this.event2Fired = true;
          sound.playBossSlam();
          onParticle?.(
            new THREE.Vector3(this.spikePos.x, 0.4, this.spikePos.z),
            0x66ffaa,
            22,
            6.0
          );
          onShockwave?.(this.spikePos.clone(), 2.2, 0.7);
        }

        // Animate floorSpikeMesh eruption (0.95..1.20s) and recede (1.20..1.45s)
        if (t >= 0.95 && t <= 1.45) {
          this.floorSpikeMesh.visible = true;
          let spikeY = -4.2;
          if (t < 1.05) {
            const up = (t - 0.95) / 0.1;
            const easeOut = 1 - Math.pow(1 - up, 3);
            spikeY = THREE.MathUtils.lerp(-2.5, 1.55, easeOut);
          } else if (t < 1.20) {
            spikeY = 1.55;
          } else {
            const down = (t - 1.20) / 0.25;
            spikeY = THREE.MathUtils.lerp(1.55, -2.6, down * down);
          }
          this.floorSpikeMesh.position.set(this.spikePos.x, spikeY, this.spikePos.z);
        } else {
          this.floorSpikeMesh.visible = false;
        }

        const active = t >= 0.95 && t <= 1.16;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.spikePos.x, 1.0, this.spikePos.z);
          this.activeHitbox.radius = 1.95;
          this.activeHitbox.damage = 38;
          this.activeHitbox.staminaDamage = 40;
          this.activeHitbox.knockback = 8.5;
          this.activeHitbox.isShockwave = true;
        }

        if (t >= 1.45) {
          this.floorSpikeMesh.visible = false;
          this.warningRingMesh.visible = false;
          this.swordDanceCooldown = this.phase === 2 ? 2.6 : 4.6;
          this.enterRecover(0.78 * recoverScale);
        }
        break;
      }

      case 'miasma_aoe': {
        // Telegraph 0.00..1.08s: Nito hunches inward channeling dark purple-black death aura (NO hitbox)
        // Detonation 1.08..1.28s: massive Dark Miasma shockwave, hitbox active 1.08..1.26s
        // Recovery 1.1s (big punish window)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (!this.event1Fired && t >= 0.18) {
          this.event1Fired = true;
          onParticle?.(
            new THREE.Vector3(this.position.x, 1.9, this.position.z),
            0x6a1b9a,
            14,
            3.2
          );
        }
        if (!this.event2Fired && t >= 0.65) {
          this.event2Fired = true;
          onParticle?.(
            new THREE.Vector3(this.position.x, 1.7, this.position.z),
            0x2d0a4e,
            18,
            3.8
          );
        }

        if (!this.event3Fired && t >= 1.08) {
          this.event3Fired = true;
          sound.playBossRoar();
          sound.playBossSlam();
          this.impactPos.set(this.position.x, 0.1, this.position.z);
          this.spawnShockwave(this.impactPos, 4.8, 0.8, true);
          onShockwave?.(this.impactPos.clone(), 4.8, 1.0);
          onParticle?.(
            new THREE.Vector3(this.position.x, 1.1, this.position.z),
            0x7b2cbf,
            26,
            7.4
          );
          onParticle?.(
            new THREE.Vector3(this.position.x, 0.8, this.position.z),
            0x180624,
            18,
            5.6
          );
        }

        const active = t >= 1.08 && t <= 1.26;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.position.x, 0.9, this.position.z);
          this.activeHitbox.radius = 4.6;
          this.activeHitbox.damage = 44;
          this.activeHitbox.staminaDamage = 52;
          this.activeHitbox.knockback = 10.0;
          this.activeHitbox.isShockwave = true;
        }

        if (t >= 1.28) {
          this.miasmaCooldown = this.phase === 2 ? 3.4 : 4.5;
          this.enterRecover(1.1 * recoverScale);
        }
        break;
      }

      case 'cleave_sweep': {
        // Windup 0.00..0.72s (NO hitbox)
        // Wide heavy sweep 0.72..1.02s (hitbox active 0.76..1.00s synced to swordTipAnchor)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.52) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.5 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.72) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        const active = t >= 0.76 && t <= 1.00;
        this.activeHitbox.active = active;
        if (active) {
          useSwordWorldHitbox = true;
          this.activeHitbox.radius = 1.65;
          this.activeHitbox.damage = 32;
          this.activeHitbox.staminaDamage = 36;
          this.activeHitbox.knockback = 7.8;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.02) {
          this.enterRecover(0.78 * recoverScale);
        }
        break;
      }

      case 'overhead_chop': {
        // Windup 0.00..0.80s -> downswing 0.80..0.96s -> impact hitbox ONLY at 0.95..1.08s
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.58) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.4 * clampedDt);
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        this.impactPos.set(
          this.position.x + fwdX * 3.2,
          0.1,
          this.position.z + fwdZ * 3.2
        );

        if (!this.event1Fired && t >= 0.95) {
          this.event1Fired = true;
          sound.playBossSlam();
          this.spawnShockwave(this.impactPos, 2.5, 0.45, false);
          onShockwave?.(this.impactPos.clone(), 2.5, 0.8);
          onParticle?.(this.impactPos.clone(), 0x76e8aa, 18, 5.6);
        }

        const active = t >= 0.95 && t <= 1.08;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.impactPos.x, 0.9, this.impactPos.z);
          this.activeHitbox.radius = 2.0;
          this.activeHitbox.damage = 36;
          this.activeHitbox.staminaDamage = 42;
          this.activeHitbox.knockback = 8.6;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.10) {
          this.enterRecover(0.84 * recoverScale);
        }
        break;
      }

      case 'recover': {
        this.activeHitbox.active = false;
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.2 : 0.32;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;
    this.updateVisuals(clampedDt);
    this.group.updateMatrixWorld(true);

    // Sync melee hitbox strictly to Gravelord Sword tip anchor during cleave_sweep active window
    if (useSwordWorldHitbox && this.activeHitbox.active) {
      this.swordTipAnchor.getWorldPosition(this.swordWorldPos);
      this.activeHitbox.origin.set(this.swordWorldPos.x, 1.05, this.swordWorldPos.z);
    }
  }

  public takeDamage(amount: number, isHeavy: boolean, _targetId?: string): boolean {
    if (this.isDead || this.state === 'dead') return false;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = isHeavy ? 0.18 : 0.11;

    if (this.hp <= 0) {
      this.hp = 0;
      this.isDead = true;
      this.state = 'dead';
      this.stateTimer = 0;
      this.activeHitbox.active = false;
      this.warningRingMesh.visible = false;
      this.floorSpikeMesh.visible = false;
      this.glintMesh.visible = false;
      return true;
    }

    return false;
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.warningRingMesh);
    scene.remove(this.floorSpikeMesh);
    scene.remove(this.shockwaveMesh);

    const disposeObject = (root: THREE.Object3D): void => {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            for (const mat of obj.material) mat.dispose();
          } else {
            obj.material.dispose();
          }
        }
      });
    };

    disposeObject(this.group);
    disposeObject(this.warningRingMesh);
    disposeObject(this.floorSpikeMesh);
    disposeObject(this.shockwaveMesh);
  }

  private trySelectAttack(dist: number, angleDiff: number): void {
    let chosen: AttackKind | null = null;
    const danceBias = this.phase === 2 ? 0.56 : 0.36;

    if (dist < 4.5) {
      if (this.miasmaCooldown <= 0 && this.lastAttack !== 'miasma_aoe' && Math.random() < 0.52) {
        chosen = 'miasma_aoe';
      } else if (
        dist >= 3.5 &&
        this.swordDanceCooldown <= 0 &&
        this.lastAttack !== 'gravelord_sword_dance' &&
        Math.random() < danceBias * 0.7
      ) {
        chosen = 'gravelord_sword_dance';
      } else {
        chosen = Math.random() < 0.55 ? 'cleave_sweep' : 'overhead_chop';
      }
    } else if (dist < 6.4) {
      if (
        this.swordDanceCooldown <= 0 &&
        this.lastAttack !== 'gravelord_sword_dance' &&
        Math.random() < danceBias
      ) {
        chosen = 'gravelord_sword_dance';
      } else {
        chosen = Math.random() < 0.54 ? 'cleave_sweep' : 'overhead_chop';
      }
    } else if (dist <= 16.0 && this.swordDanceCooldown <= 0 && angleDiff < 1.35) {
      chosen = 'gravelord_sword_dance';
    }

    if (chosen && chosen === this.lastAttack && this.repeatCount >= 2) {
      if (chosen === 'cleave_sweep') {
        chosen = 'overhead_chop';
      } else if (chosen === 'overhead_chop') {
        chosen = 'cleave_sweep';
      } else if (dist < 6.4) {
        chosen = Math.random() < 0.5 ? 'cleave_sweep' : 'overhead_chop';
      } else {
        chosen = null;
      }
    }

    if (chosen) {
      if (chosen === this.lastAttack) {
        this.repeatCount += 1;
      } else {
        this.lastAttack = chosen;
        this.repeatCount = 1;
      }
      this.startAttack(chosen);
    }
  }

  private startAttack(kind: AttackKind): void {
    this.state = kind;
    this.stateTimer = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.event3Fired = false;
    this.spikeTargetLocked = false;
    this.activeHitbox.active = false;
    this.activeHitbox.hitId = ++this.hitIdCounter;
    this.activeHitbox.isShockwave = false;
  }

  private enterRecover(duration: number): void {
    this.state = 'recover';
    this.stateTimer = 0;
    this.recoverDuration = duration;
    this.activeHitbox.active = false;
    this.activeHitbox.isShockwave = false;
  }

  private spawnShockwave(
    pos: THREE.Vector3,
    maxRadius: number,
    duration: number,
    isMiasma: boolean
  ): void {
    this.shockwaveActive = true;
    this.shockwaveTimer = 0;
    this.shockwaveDuration = duration;
    this.shockwaveMaxRadius = maxRadius;

    if (isMiasma) {
      this.shockwaveMat.color.setHex(0x4b1278);
      this.shockwaveOuterMat.color.setHex(0x12031c);
      this.shockwaveInnerMat.color.setHex(0xa855f7);
    } else {
      this.shockwaveMat.color.setHex(0x52d694);
      this.shockwaveOuterMat.color.setHex(0x1c3d2d);
      this.shockwaveInnerMat.color.setHex(0xb8ffdf);
    }

    this.shockwaveMesh.position.set(pos.x, 0.08, pos.z);
    this.shockwaveMesh.scale.set(0.4, 0.4, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMat.opacity = 0.88;
    this.shockwaveOuterMat.opacity = 0.82;
    this.shockwaveInnerMat.opacity = 0.72;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveActive) return;
    this.shockwaveTimer += dt;
    const p = Math.min(1, this.shockwaveTimer / this.shockwaveDuration);
    const eased = 1 - Math.pow(1 - p, 2);
    const radiusScale = 0.4 + eased * (this.shockwaveMaxRadius - 0.4);
    this.shockwaveMesh.scale.set(radiusScale, radiusScale, 1);
    const fade = 1 - p;
    this.shockwaveMat.opacity = fade * 0.88;
    this.shockwaveOuterMat.opacity = fade * 0.82;
    this.shockwaveInnerMat.opacity = fade * 0.72;
    if (p >= 1) {
      this.shockwaveActive = false;
      this.shockwaveMesh.visible = false;
    }
  }

  private setBodyEmissive(colorHex: number, intensity: number): void {
    for (const mat of this.boneMaterials) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity;
    }
    for (const mat of this.cloakMaterials) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity * 0.65;
    }
  }

  private updateVisuals(dt: number): void {
    const nowPulse = Math.sin(performance.now() * 0.0055);
    let coreColorHex = 0x38e59b;
    let coreIntensity = this.phase === 2 ? 2.65 + nowPulse * 0.4 : 1.45 + nowPulse * 0.2;
    let eyeColorHex = 0x66ffaa;
    let eyeIntensity = this.phase === 2 ? 3.2 : 2.2;
    let swordGlowIntensity = this.phase === 2 ? 1.1 : 0.65;

    if (this.hitFlashTimer > 0) {
      this.setBodyEmissive(0xbbe8d0, 0.82);
    } else if (this.phase === 2) {
      this.setBodyEmissive(0x0d422d, 0.28 + nowPulse * 0.1);
    } else {
      this.setBodyEmissive(0x000000, 0);
    }

    // Default towering hunched posture
    let bodyY = 0;
    let bodyRotX = 0;
    let torsoRotX = 0.14;
    let torsoRotY = 0;
    let headRotX = -0.08;
    let leftArmRotX = -0.26;
    let leftArmRotY = 0;
    let leftArmRotZ = 0.16;
    let rightArmRotX = -0.22;
    let rightArmRotY = 0;
    let rightArmRotZ = -0.14;
    let swordRotX = 1.45;
    let swordRotZ = 0;
    let glintOpacity = 0;
    let glintScale = 0.85;
    let glintColor = 0x88ffbb;

    const t = this.stateTimer;

    if (this.state === 'chase') {
      const sway = Math.sin(this.floatCycle);
      bodyY = Math.abs(sway) * 0.05;
      torsoRotX = 0.14 + Math.abs(sway) * 0.04;
      torsoRotY = sway * 0.07;
      leftArmRotX = -0.26 - sway * 0.18;
      rightArmRotX = -0.22 + sway * 0.12;
      headRotX = -0.08 + Math.sin(this.floatCycle * 0.5) * 0.04;
    } else if (this.state === 'gravelord_sword_dance') {
      if (t < 0.35) {
        // Plunge sword straight down into the tomb floor
        const p = t / 0.35;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(0.14, 0.38, ease);
        headRotX = THREE.MathUtils.lerp(-0.08, 0.25, ease);
        rightArmRotX = THREE.MathUtils.lerp(-0.22, 0.18, ease);
        rightArmRotZ = THREE.MathUtils.lerp(-0.14, 0.16, ease);
        swordRotX = THREE.MathUtils.lerp(1.45, 2.75, ease);
        leftArmRotX = THREE.MathUtils.lerp(-0.26, -0.58, ease);
        swordGlowIntensity = 1.2 + p * 1.4;
      } else if (t < 0.95) {
        // Hold blade impaled, channeling spectral necrotic energy
        const p = (t - 0.35) / 0.6;
        const tremor = Math.sin(t * 28) * 0.025;
        torsoRotX = 0.38 + tremor;
        headRotX = 0.25;
        rightArmRotX = 0.18;
        rightArmRotZ = 0.16;
        swordRotX = 2.75;
        leftArmRotX = -0.62 - p * 0.35;
        leftArmRotZ = 0.24 + p * 0.2;
        swordGlowIntensity = 2.5 + Math.sin(t * 22) * 0.6;
        coreIntensity = 3.2;
        glintOpacity = 0.45 + p * 0.5;
        glintScale = 0.9 + p * 0.8;
      } else if (t < 1.20) {
        // Wrench upward as floorSpikeMesh erupts underneath the player
        const p = (t - 0.95) / 0.25;
        torsoRotX = THREE.MathUtils.lerp(0.38, -0.18, Math.min(1, p * 2.2));
        headRotX = -0.35;
        rightArmRotX = THREE.MathUtils.lerp(0.18, -0.55, p);
        swordRotX = THREE.MathUtils.lerp(2.75, 1.9, p);
        leftArmRotX = -1.45;
        leftArmRotZ = 0.52;
        swordGlowIntensity = 3.0 * (1 - p * 0.4);
        coreIntensity = 3.8;
        glintOpacity = 0.9 * (1 - p);
      } else {
        // Pull free as spike recedes
        const p = (t - 1.20) / 0.25;
        torsoRotX = THREE.MathUtils.lerp(-0.18, 0.14, p);
        rightArmRotX = THREE.MathUtils.lerp(-0.55, -0.22, p);
        swordRotX = THREE.MathUtils.lerp(1.9, 1.45, p);
        leftArmRotX = THREE.MathUtils.lerp(-1.45, -0.26, p);
        leftArmRotZ = THREE.MathUtils.lerp(0.52, 0.16, p);
      }
    } else if (this.state === 'miasma_aoe') {
      coreColorHex = 0x9d4edd;
      eyeColorHex = 0xc77dff;
      glintColor = 0xb5179e;
      if (t < 1.08) {
        // Hunch inward channeling dark purple-black death aura
        const p = t / 1.08;
        const ease = 1 - Math.pow(1 - p, 2);
        const shudder = p > 0.5 ? Math.sin(t * 30) * 0.03 * p : 0;
        bodyY = -0.32 * ease;
        torsoRotX = THREE.MathUtils.lerp(0.14, 0.52, ease) + shudder;
        headRotX = THREE.MathUtils.lerp(-0.08, 0.42, ease);
        leftArmRotX = THREE.MathUtils.lerp(-0.26, -0.82, ease);
        leftArmRotZ = THREE.MathUtils.lerp(0.16, -0.34, ease);
        rightArmRotX = THREE.MathUtils.lerp(-0.22, -0.78, ease);
        rightArmRotZ = THREE.MathUtils.lerp(-0.14, 0.34, ease);
        swordRotX = THREE.MathUtils.lerp(1.45, 0.95, ease);
        coreIntensity = 1.6 + p * 2.8;
        eyeIntensity = 2.4 + p * 2.0;
      } else {
        // Explosive Dark Miasma release
        const p = Math.min(1, (t - 1.08) / 0.2);
        bodyY = THREE.MathUtils.lerp(-0.32, 0.12, p);
        torsoRotX = THREE.MathUtils.lerp(0.52, -0.28, p);
        headRotX = -0.38;
        leftArmRotX = -0.65;
        leftArmRotZ = THREE.MathUtils.lerp(-0.34, 0.96, p);
        rightArmRotX = -0.6;
        rightArmRotZ = THREE.MathUtils.lerp(0.34, -0.96, p);
        swordRotX = 1.4;
        coreIntensity = 4.2 * (1 - p * 0.4);
      }
    } else if (this.state === 'cleave_sweep') {
      if (t < 0.72) {
        const p = t / 0.72;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotY = THREE.MathUtils.lerp(0, -1.08, ease);
        rightArmRotX = -1.24;
        rightArmRotY = THREE.MathUtils.lerp(0, -1.25, ease);
        rightArmRotZ = -0.45;
        swordRotX = 1.38;
        swordRotZ = 1.05;
        glintOpacity = Math.sin(p * Math.PI) * 0.85;
        glintScale = 0.85 + p * 0.6;
      } else {
        const p = Math.min(1, (t - 0.72) / 0.30);
        torsoRotY = THREE.MathUtils.lerp(-1.08, 1.16, p);
        rightArmRotX = -1.32;
        rightArmRotY = THREE.MathUtils.lerp(-1.25, 1.65, p);
        rightArmRotZ = -0.22;
        swordRotX = 1.4;
        swordRotZ = 1.25;
        glintOpacity = (1 - p) * 0.65;
      }
    } else if (this.state === 'overhead_chop') {
      if (t < 0.80) {
        const p = t / 0.80;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(0.14, -0.26, ease);
        rightArmRotX = THREE.MathUtils.lerp(-0.22, -2.85, ease);
        rightArmRotZ = THREE.MathUtils.lerp(-0.14, 0.18, ease);
        leftArmRotX = THREE.MathUtils.lerp(-0.26, -1.35, ease);
        swordRotX = THREE.MathUtils.lerp(1.45, 0.55, ease);
        glintOpacity = Math.sin(p * Math.PI) * 0.88;
        glintScale = 0.9 + p * 0.68;
      } else if (t < 0.96) {
        const p = (t - 0.80) / 0.16;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(-0.26, 0.48, ease);
        rightArmRotX = THREE.MathUtils.lerp(-2.85, -0.35, ease);
        rightArmRotZ = -0.04;
        leftArmRotX = THREE.MathUtils.lerp(-1.35, -0.45, ease);
        swordRotX = THREE.MathUtils.lerp(0.55, 1.98, ease);
        glintOpacity = 0.72;
      } else {
        torsoRotX = 0.48;
        rightArmRotX = -0.35;
        rightArmRotZ = -0.04;
        leftArmRotX = -0.45;
        swordRotX = 1.98;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      torsoRotX = THREE.MathUtils.lerp(0.32, 0.14, p);
      rightArmRotX = THREE.MathUtils.lerp(-0.45, -0.22, p);
      swordRotX = THREE.MathUtils.lerp(1.75, 1.45, p);
    }

    const isAttacking =
      this.state === 'gravelord_sword_dance' ||
      this.state === 'miasma_aoe' ||
      this.state === 'cleave_sweep' ||
      this.state === 'overhead_chop';

    const blend = isAttacking ? Math.min(1, dt * 30) : Math.min(1, dt * 10);

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, bodyRotX, blend);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, torsoRotX, blend);
    this.torsoGroup.rotation.y = THREE.MathUtils.lerp(this.torsoGroup.rotation.y, torsoRotY, blend);
    this.headGroup.rotation.x = THREE.MathUtils.lerp(this.headGroup.rotation.x, headRotX, blend);

    this.leftArmPivot.rotation.set(
      THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, leftArmRotX, blend),
      THREE.MathUtils.lerp(this.leftArmPivot.rotation.y, leftArmRotY, blend),
      THREE.MathUtils.lerp(this.leftArmPivot.rotation.z, leftArmRotZ, blend)
    );
    this.rightArmPivot.rotation.set(
      THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, rightArmRotX, blend),
      THREE.MathUtils.lerp(this.rightArmPivot.rotation.y, rightArmRotY, blend),
      THREE.MathUtils.lerp(this.rightArmPivot.rotation.z, rightArmRotZ, blend)
    );
    this.swordPivot.rotation.set(
      THREE.MathUtils.lerp(this.swordPivot.rotation.x, swordRotX, blend),
      0,
      THREE.MathUtils.lerp(this.swordPivot.rotation.z, swordRotZ, blend)
    );

    this.coreMat.emissive.setHex(coreColorHex);
    this.coreMat.emissiveIntensity = coreIntensity;
    this.eyeMat.emissive.setHex(eyeColorHex);
    this.eyeMat.emissiveIntensity = eyeIntensity;
    this.swordEdgeMat.emissiveIntensity = swordGlowIntensity;

    this.glintMesh.visible = glintOpacity > 0.02;
    this.glintMat.color.setHex(glintColor);
    this.glintMat.opacity = glintOpacity;
    this.glintMesh.scale.setScalar(glintScale);
  }

  private animateDead(): void {
    const p = Math.min(1, this.stateTimer / 1.5);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.rotation.x = eased * (Math.PI * 0.48);
    this.bodyPivot.rotation.z = eased * 0.14;
    this.bodyPivot.position.y = -eased * 0.45;
    this.torsoGroup.rotation.x = 0.25 * eased;
    this.leftArmPivot.rotation.set(-0.4, 0, 0.78 * eased);
    this.rightArmPivot.rotation.set(-0.4, 0, -0.78 * eased);

    this.coreMat.emissiveIntensity = Math.max(0, 1.5 * (1 - p));
    this.eyeMat.emissiveIntensity = Math.max(0, 2.2 * (1 - p));
    this.swordEdgeMat.emissiveIntensity = Math.max(0, 0.6 * (1 - p));
    this.setBodyEmissive(0x000000, 0);
  }
}
