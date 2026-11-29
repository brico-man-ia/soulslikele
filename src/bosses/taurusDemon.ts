import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type TaurusState =
  | 'idle'
  | 'chase'
  | 'overhead_chop'
  | 'cleave_sweep'
  | 'leaping_slam'
  | 'double_chop'
  | 'recover'
  | 'dead';

type AttackKind = 'overhead_chop' | 'cleave_sweep' | 'leaping_slam' | 'double_chop';

const CHASE_SPEED_P1 = 4.0;
const CHASE_SPEED_P2 = 4.8;
const TURN_SPEED_P1 = 2.6;
const TURN_SPEED_P2 = 3.2;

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
 * Taurus Demon (Demonio de Tauro) boss implementation.
 * ~5.0 units tall minotaur wielding an enormous Demon's Greataxe.
 */
export class TaurusDemon implements IBoss {
  public readonly id = 'taurus_demon' as const;
  public readonly name = 'Demonio de Tauro';
  public readonly arenaTheme = 'rampart' as const;
  public readonly group: THREE.Group;
  public readonly maxHp = 950;

  public hp = 950;
  public phase: 1 | 2 = 1;
  public isDead = false;

  private readonly position: THREE.Vector3;
  private readonly radius = 1.55;
  private rotationY = 0;
  private state: TaurusState = 'idle';
  private activeHitbox: AttackHitbox;

  // Rig pivots
  private bodyPivot: THREE.Group;
  private torsoGroup: THREE.Group;
  private headGroup: THREE.Group;
  private leftLegPivot: THREE.Group;
  private rightLegPivot: THREE.Group;
  private leftArmPivot: THREE.Group;
  private rightArmPivot: THREE.Group;
  private axePivot: THREE.Group;

  // Visual FX meshes & materials
  private furHideMaterials: THREE.MeshStandardMaterial[] = [];
  private eyeMat: THREE.MeshStandardMaterial;
  private axeEmberMat: THREE.MeshStandardMaterial;
  private emberGlintMesh: THREE.Mesh;
  private emberGlintMat: THREE.MeshBasicMaterial;
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.5;
  private shockwaveMaxRadius = 3.2;

  // AI & state timers
  private stateTimer = 0;
  private recoverDuration = 0.78;
  private walkCycle = 0;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private leapCooldown = 2.0;
  private chaseMinTimer = 0;
  private lastAttack: AttackKind | null = null;
  private repeatCount = 0;

  // Attack sub-event & leap trajectory state
  private comboHit2IdAssigned = false;
  private event1Fired = false;
  private event2Fired = false;
  private readonly leapStartPos = new THREE.Vector3();
  private readonly leapEndPos = new THREE.Vector3();
  private readonly axeWorldPos = new THREE.Vector3();
  private readonly lockOnPos = new THREE.Vector3();
  private readonly impactPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.activeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.95,
      damage: 38,
      staminaDamage: 44,
      knockback: 8.0,
      hitId: 0,
    };

    // Core Materials
    const hideMat = new THREE.MeshStandardMaterial({
      color: 0x35251d,
      roughness: 0.88,
      metalness: 0.06,
    });
    const darkHideMat = new THREE.MeshStandardMaterial({
      color: 0x241914,
      roughness: 0.92,
      metalness: 0.05,
    });
    const maneFurMat = new THREE.MeshStandardMaterial({
      color: 0x1b1513,
      roughness: 0.96,
      metalness: 0.02,
    });
    const muscleLightMat = new THREE.MeshStandardMaterial({
      color: 0x453127,
      roughness: 0.85,
      metalness: 0.06,
    });
    this.furHideMaterials.push(hideMat, darkHideMat, maneFurMat, muscleLightMat);

    const hornMat = new THREE.MeshStandardMaterial({
      color: 0xd6c8aa,
      roughness: 0.52,
      metalness: 0.08,
    });
    const hoofMat = new THREE.MeshStandardMaterial({
      color: 0x151314,
      roughness: 0.48,
      metalness: 0.25,
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x291c15,
      roughness: 0.9,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0x8a6d3b,
      roughness: 0.42,
      metalness: 0.72,
    });
    const darkIronMat = new THREE.MeshStandardMaterial({
      color: 0x2c2a2e,
      roughness: 0.58,
      metalness: 0.7,
    });
    const stoneIronBladeMat = new THREE.MeshStandardMaterial({
      color: 0x3f3c42,
      roughness: 0.68,
      metalness: 0.55,
    });

    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xff5511,
      emissive: new THREE.Color(0xff3b08),
      emissiveIntensity: 2.6,
      roughness: 0.2,
    });

    this.axeEmberMat = new THREE.MeshStandardMaterial({
      color: 0x4a2016,
      emissive: new THREE.Color(0xff4d0a),
      emissiveIntensity: 0.3,
      roughness: 0.5,
      metalness: 0.45,
    });

    // Root body pivot for death fall & crouch
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // ========================
    // DIGITIGRADE HOOVED LEGS
    // ========================
    const buildLeg = (side: -1 | 1): THREE.Group => {
      const legPivot = new THREE.Group();
      legPivot.position.set(side * 0.74, 2.18, -0.1);

      // Thick upper thigh
      const thigh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.36, 1.05, 8),
        hideMat
      );
      thigh.position.set(0, -0.46, 0.08);
      thigh.rotation.x = -0.22;
      thigh.castShadow = true;
      legPivot.add(thigh);

      // Shaggy thigh fur tuft
      const thighTuft = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 0.62, 5),
        maneFurMat
      );
      thighTuft.position.set(side * 0.16, -0.58, -0.12);
      thighTuft.rotation.x = Math.PI + 0.3;
      thighTuft.rotation.z = side * -0.2;
      legPivot.add(thighTuft);

      // Knee / hock joint
      const knee = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.32, 0),
        darkHideMat
      );
      knee.position.set(0, -0.96, 0.2);
      legPivot.add(knee);

      // Reverse-angled lower shin (digitigrade)
      const shin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.31, 0.22, 0.92, 7),
        darkHideMat
      );
      shin.position.set(0, -1.38, 0.02);
      shin.rotation.x = 0.34;
      shin.castShadow = true;
      legPivot.add(shin);

      // Pastern / ankle
      const pastern = new THREE.Mesh(
        new THREE.CylinderGeometry(0.2, 0.27, 0.46, 7),
        hideMat
      );
      pastern.position.set(0, -1.86, -0.06);
      pastern.rotation.x = -0.25;
      pastern.castShadow = true;
      legPivot.add(pastern);

      // Fetlock fur tuft
      const ankleTuft = new THREE.Mesh(
        new THREE.ConeGeometry(0.22, 0.42, 5),
        maneFurMat
      );
      ankleTuft.position.set(0, -1.82, -0.24);
      ankleTuft.rotation.x = Math.PI + 0.25;
      legPivot.add(ankleTuft);

      // Cloven hooves at y = -2.18 (world y = 0)
      for (const toeSide of [-1, 1] as const) {
        const hoof = new THREE.Mesh(
          new THREE.BoxGeometry(0.21, 0.24, 0.44),
          hoofMat
        );
        hoof.position.set(toeSide * 0.12, -2.06, 0.08);
        hoof.castShadow = true;
        legPivot.add(hoof);
      }

      return legPivot;
    };

    this.leftLegPivot = buildLeg(-1);
    this.rightLegPivot = buildLeg(1);
    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    // ========================
    // MUSCULAR HUNCHED TORSO
    // ========================
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 2.15, 0);
    this.bodyPivot.add(this.torsoGroup);

    // Pelvis & iron/leather belt
    const pelvis = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.84, 0),
      darkHideMat
    );
    pelvis.scale.set(1.16, 0.78, 0.92);
    pelvis.position.set(0, 0.12, 0);
    pelvis.castShadow = true;
    this.torsoGroup.add(pelvis);

    const belt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.92, 0.96, 0.26, 9),
      leatherMat
    );
    belt.scale.set(1.14, 1, 0.9);
    belt.position.set(0, 0.16, 0);
    this.torsoGroup.add(belt);

    const buckle = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.34, 0.16),
      darkIronMat
    );
    buckle.position.set(0, 0.16, 0.88);
    this.torsoGroup.add(buckle);

    // Loincloth strips front & back
    const loinFront = new THREE.Mesh(
      new THREE.PlaneGeometry(0.75, 1.05),
      leatherMat
    );
    loinFront.position.set(0, -0.36, 0.82);
    loinFront.rotation.x = -0.14;
    this.torsoGroup.add(loinFront);

    const loinBack = new THREE.Mesh(
      new THREE.PlaneGeometry(0.82, 0.95),
      leatherMat
    );
    loinBack.position.set(0, -0.35, -0.78);
    loinBack.rotation.x = 0.16;
    this.torsoGroup.add(loinBack);

    // Thick waist / abs
    const abdomen = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.82, 0.9, 8),
      muscleLightMat
    );
    abdomen.scale.set(1.1, 1, 0.88);
    abdomen.position.set(0, 0.62, 0.08);
    abdomen.rotation.x = 0.15;
    abdomen.castShadow = true;
    this.torsoGroup.add(abdomen);

    // Massive broad chest / ribcage hunched forward
    const chest = new THREE.Mesh(
      new THREE.DodecahedronGeometry(1.18, 1),
      hideMat
    );
    chest.scale.set(1.32, 1.05, 0.98);
    chest.position.set(0, 1.32, 0.22);
    chest.castShadow = true;
    this.torsoGroup.add(chest);

    // Pectoral slabs
    for (const side of [-1, 1] as const) {
      const pec = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.56, 0),
        muscleLightMat
      );
      pec.scale.set(1.15, 0.85, 0.72);
      pec.position.set(side * 0.56, 1.32, 0.92);
      this.torsoGroup.add(pec);
    }

    // Powerful bull hunchback hump behind neck & upper spine
    const hunch = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.95, 0),
      darkHideMat
    );
    hunch.scale.set(1.12, 0.95, 1.02);
    hunch.position.set(0, 1.78, -0.22);
    hunch.castShadow = true;
    this.torsoGroup.add(hunch);

    // Shaggy dark mane / fur tuft meshes across shoulders & upper back
    const maneClusters: Array<{
      pos: [number, number, number];
      rot: [number, number, number];
      scale: [number, number, number];
    }> = [
      { pos: [0, 2.35, -0.18], rot: [-0.45, 0, 0], scale: [1.3, 1.25, 1.2] },
      { pos: [-0.62, 2.18, -0.08], rot: [-0.35, 0, 0.48], scale: [1.1, 1.15, 1.0] },
      { pos: [0.62, 2.18, -0.08], rot: [-0.35, 0, -0.48], scale: [1.1, 1.15, 1.0] },
      { pos: [-1.15, 1.92, 0.08], rot: [-0.15, 0, 0.82], scale: [1.0, 1.1, 0.95] },
      { pos: [1.15, 1.92, 0.08], rot: [-0.15, 0, -0.82], scale: [1.0, 1.1, 0.95] },
      { pos: [0, 1.92, -0.78], rot: [-0.95, 0, 0], scale: [1.2, 1.2, 1.1] },
      { pos: [-0.52, 1.55, -0.82], rot: [-1.1, 0, 0.35], scale: [0.95, 1.05, 0.9] },
      { pos: [0.52, 1.55, -0.82], rot: [-1.1, 0, -0.35], scale: [0.95, 1.05, 0.9] },
      { pos: [0, 1.28, -0.85], rot: [-1.25, 0, 0], scale: [1.0, 1.0, 0.9] },
    ];
    for (const m of maneClusters) {
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.92, 5), maneFurMat);
      tuft.position.set(...m.pos);
      tuft.rotation.set(...m.rot);
      tuft.scale.set(...m.scale);
      tuft.castShadow = true;
      this.torsoGroup.add(tuft);
    }

    // ========================
    // BULL / MINOTAUR HEAD
    // ========================
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.82, 0.78);
    this.torsoGroup.add(this.headGroup);

    // Thick bull neck connecting head to hunched chest
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.54, 0.74, 0.78, 7),
      darkHideMat
    );
    neck.position.set(0, 0.02, -0.22);
    neck.rotation.x = 0.72;
    this.headGroup.add(neck);

    // Cranium
    const cranium = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.58, 0),
      hideMat
    );
    cranium.scale.set(1.06, 0.92, 1.12);
    cranium.position.set(0, 0.14, 0.14);
    cranium.castShadow = true;
    this.headGroup.add(cranium);

    // Heavy brow ridge
    const brow = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.22, 0.42),
      darkHideMat
    );
    brow.position.set(0, 0.3, 0.5);
    brow.rotation.x = 0.2;
    this.headGroup.add(brow);

    // Elongated bull snout / muzzle
    const snoutUpper = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.42, 0.86),
      darkHideMat
    );
    snoutUpper.position.set(0, -0.02, 0.68);
    snoutUpper.rotation.x = 0.22;
    snoutUpper.castShadow = true;
    this.headGroup.add(snoutUpper);

    const snoutTip = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.32, 0),
      maneFurMat
    );
    snoutTip.scale.set(1.12, 0.82, 0.92);
    snoutTip.position.set(0, -0.1, 1.06);
    this.headGroup.add(snoutTip);

    // Lower jaw + tusks
    const lowerJaw = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.22, 0.72),
      hideMat
    );
    lowerJaw.position.set(0, -0.26, 0.58);
    lowerJaw.rotation.x = 0.25;
    this.headGroup.add(lowerJaw);

    for (const side of [-1, 1] as const) {
      const tusk = new THREE.Mesh(
        new THREE.ConeGeometry(0.06, 0.22, 5),
        hornMat
      );
      tusk.position.set(side * 0.2, -0.14, 0.88);
      tusk.rotation.x = 0.35;
      this.headGroup.add(tusk);
    }

    // Brass nose ring
    const noseRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.15, 0.032, 6, 12),
      brassMat
    );
    noseRing.position.set(0, -0.24, 1.12);
    noseRing.rotation.x = 0.35;
    this.headGroup.add(noseRing);

    // Fiery glowing orange-red eyes
    for (const side of [-1, 1] as const) {
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 8, 8),
        this.eyeMat
      );
      eye.scale.set(1.1, 0.85, 1.2);
      eye.position.set(side * 0.28, 0.16, 0.6);
      this.headGroup.add(eye);

      // Pointed bull ears
      const ear = new THREE.Mesh(
        new THREE.ConeGeometry(0.14, 0.42, 5),
        darkHideMat
      );
      ear.position.set(side * 0.62, 0.14, 0.05);
      ear.rotation.z = side * -1.15;
      ear.rotation.y = side * 0.3;
      this.headGroup.add(ear);
    }

    // Massive curved ivory/bone horns sweeping outward & upward (~5.0 world height at tips)
    for (const side of [-1, 1] as const) {
      const hornRoot = new THREE.Group();
      hornRoot.position.set(side * 0.46, 0.36, 0.18);
      this.headGroup.add(hornRoot);

      // Segment 1: sweeps outward & slightly back
      const seg1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.22, 0.62, 7),
        hornMat
      );
      seg1.position.set(side * 0.26, 0.12, -0.02);
      seg1.rotation.z = side * -1.18;
      seg1.rotation.y = side * -0.18;
      seg1.castShadow = true;
      hornRoot.add(seg1);

      // Segment 2: sweeps upward & outward
      const seg2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.16, 0.62, 7),
        hornMat
      );
      seg2.position.set(side * 0.66, 0.44, 0.08);
      seg2.rotation.z = side * -0.52;
      seg2.rotation.x = 0.28;
      seg2.castShadow = true;
      hornRoot.add(seg2);

      // Segment 3: sharp ivory tip curving upward & forward
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.11, 0.56, 7),
        hornMat
      );
      tip.position.set(side * 0.78, 0.92, 0.28);
      tip.rotation.z = side * 0.18;
      tip.rotation.x = 0.48;
      tip.castShadow = true;
      hornRoot.add(tip);
    }

    // ========================
    // ARMS & SHAGGY FOREARMS
    // ========================
    const buildArm = (side: -1 | 1): THREE.Group => {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 1.48, 1.48, 0.24);

      // Massive deltoid
      const shoulder = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.56, 0),
        hideMat
      );
      shoulder.scale.set(1.05, 1.0, 1.0);
      shoulder.castShadow = true;
      armPivot.add(shoulder);

      // Upper arm
      const upperArm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.34, 1.02, 7),
        muscleLightMat
      );
      upperArm.position.set(0, -0.52, 0);
      upperArm.castShadow = true;
      armPivot.add(upperArm);

      // Elbow joint
      const elbow = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.36, 0),
        darkHideMat
      );
      elbow.position.set(0, -1.02, -0.04);
      armPivot.add(elbow);

      // Thick shaggy forearm
      const forearm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.3, 1.08, 7),
        darkHideMat
      );
      forearm.position.set(0, -1.56, 0.08);
      forearm.rotation.x = -0.18;
      forearm.castShadow = true;
      armPivot.add(forearm);

      // Fur tufts along outer forearm
      for (let i = 0; i < 3; i++) {
        const armTuft = new THREE.Mesh(
          new THREE.ConeGeometry(0.18, 0.48, 5),
          maneFurMat
        );
        armTuft.position.set(side * 0.3, -1.25 - i * 0.26, -0.05);
        armTuft.rotation.z = side * -1.0;
        armTuft.rotation.x = 0.4;
        armPivot.add(armTuft);
      }

      // Iron wrist bracer
      const bracer = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.31, 0.28, 7),
        darkIronMat
      );
      bracer.position.set(0, -1.92, 0.14);
      bracer.rotation.x = -0.18;
      armPivot.add(bracer);

      // Heavy clawed fist
      const fist = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.33, 0),
        hideMat
      );
      fist.scale.set(1.0, 1.1, 1.1);
      fist.position.set(0, -2.14, 0.18);
      fist.castShadow = true;
      armPivot.add(fist);

      return armPivot;
    };

    this.leftArmPivot = buildArm(-1);
    this.rightArmPivot = buildArm(1);
    this.torsoGroup.add(this.leftArmPivot, this.rightArmPivot);

    // ========================
    // ENORMOUS DEMON'S GREATAXE
    // ========================
    this.axePivot = new THREE.Group();
    this.axePivot.position.set(0, -2.12, 0.18);
    this.rightArmPivot.add(this.axePivot);

    // Long dark iron/bone handle extending along +Z
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.105, 4.1, 8),
      darkIronMat
    );
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0, 0, 1.35);
    handle.castShadow = true;
    this.axePivot.add(handle);

    // Bone pommel & iron grip rings
    const pommel = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.2, 0),
      hornMat
    );
    pommel.position.set(0, 0, -0.72);
    this.axePivot.add(pommel);

    for (const gz of [-0.15, 0.45, 2.25]) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.13, 0.14, 8),
        brassMat
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0, gz);
      this.axePivot.add(ring);
    }

    // Central axe head socket collar
    const socket = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.56, 0.72),
      darkIronMat
    );
    socket.position.set(0, 0, 2.95);
    socket.castShadow = true;
    this.axePivot.add(socket);

    // Double-notched jagged Demon's Greataxe blade (extruded 2D profile oriented in Y-Z plane)
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0.0, 0.25);
    bladeShape.lineTo(0.45, 0.55);
    bladeShape.lineTo(0.88, 1.25); // upper forward horn tip
    bladeShape.lineTo(0.68, 0.75); // upper notch inward
    bladeShape.lineTo(0.96, 0.42); // central jagged tooth
    bladeShape.lineTo(0.7, 0.02);  // lower notch inward
    bladeShape.lineTo(0.98, -0.62); // lower leading edge
    bladeShape.lineTo(0.55, -1.32); // massive lower crescent tip
    bladeShape.lineTo(0.12, -0.72);
    bladeShape.lineTo(-0.08, -0.25);
    bladeShape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.05,
      bevelSegments: 1,
    });
    // Center thickness on X, orient shape X along +Z and shape Y along -Y (blade hangs down from shaft)
    bladeGeo.translate(0, 0, -0.09);
    bladeGeo.rotateY(-Math.PI / 2);

    const axeBlade = new THREE.Mesh(bladeGeo, stoneIronBladeMat);
    axeBlade.position.set(0, -0.1, 2.8);
    axeBlade.castShadow = true;
    this.axePivot.add(axeBlade);

    // Jagged back-poll spike on opposite side of axe head
    const backSpike = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.72, 5),
      darkIronMat
    );
    backSpike.position.set(0, 0.46, 2.96);
    this.axePivot.add(backSpike);

    // Glowing ember core embedded in the Greataxe head
    const axeEmberCore = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.32, 0),
      this.axeEmberMat
    );
    axeEmberCore.scale.set(0.65, 1.45, 1.25);
    axeEmberCore.position.set(0, -0.28, 3.18);
    this.axePivot.add(axeEmberCore);

    // Telegraph ember glint mesh at the axe head (also tracks exact 3D weapon world pos!)
    this.emberGlintMat = new THREE.MeshBasicMaterial({
      color: 0xff7718,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.emberGlintMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.95, 1),
      this.emberGlintMat
    );
    this.emberGlintMesh.position.set(0, -0.32, 3.35);
    this.emberGlintMesh.visible = false;
    this.axePivot.add(this.emberGlintMesh);

    // World-space shockwave ring mesh added directly to scene
    const shockGeo = new THREE.RingGeometry(0.65, 1.0, 32);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xff6a14,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shockwaveMesh = new THREE.Mesh(shockGeo, this.shockwaveMat);
    this.shockwaveMesh.rotation.x = -Math.PI / 2;
    this.shockwaveMesh.visible = false;
    scene.add(this.shockwaveMesh);

    scene.add(this.group);
    this.reset();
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
    this.walkCycle = 0;
    this.hitFlashTimer = 0;
    this.leapCooldown = 2.0;
    this.chaseMinTimer = 0.45;
    this.lastAttack = null;
    this.repeatCount = 0;
    this.comboHit2IdAssigned = false;
    this.event1Fired = false;
    this.event2Fired = false;

    this.activeHitbox.active = false;
    this.activeHitbox.hitId = 0;
    this.activeHitbox.isShockwave = false;

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;
    this.emberGlintMesh.visible = false;
    this.emberGlintMat.opacity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0, 0, 0);
    this.leftLegPivot.rotation.set(0, 0, 0);
    this.rightLegPivot.rotation.set(0, 0, 0);
    this.leftArmPivot.rotation.set(-0.25, 0, 0.22);
    this.rightArmPivot.rotation.set(-0.35, 0, -0.18);
    this.axePivot.rotation.set(0.32, 0, 0);

    this.eyeMat.emissiveIntensity = 2.6;
    this.axeEmberMat.emissiveIntensity = 0.3;
    this.setHideEmissive(0x000000, 0);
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
      this.emberGlintMesh.visible = false;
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
        new THREE.Vector3(this.position.x, 2.4, this.position.z),
        0xff5511,
        24,
        6.5
      );
    }

    if (this.leapCooldown > 0) {
      this.leapCooldown = Math.max(0, this.leapCooldown - clampedDt);
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));

    const recoverScale = this.phase === 2 ? 0.82 : 1.0;
    let useAxeWorldHitbox = false;

    switch (this.state) {
      case 'idle': {
        this.activeHitbox.active = false;
        this.state = 'chase';
        this.stateTimer = 0;
        break;
      }

      case 'chase': {
        this.activeHitbox.active = false;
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
          this.walkCycle += clampedDt * (this.phase === 2 ? 5.6 : 4.7);
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'overhead_chop': {
        // Windup: 0.00..0.72s (NO hitbox)
        // Downswing: 0.72..0.88s (NO hitbox until 0.87s)
        // Impact & active hitbox ONLY at 0.87..1.00s
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.54) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.5 * clampedDt);
        }
        if (t >= 0.72 && t <= 0.88) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 3.2 * clampedDt;
          this.position.z += fwdZ * 3.2 * clampedDt;
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        this.impactPos.set(
          this.position.x + fwdX * 3.2,
          0.1,
          this.position.z + fwdZ * 3.2
        );

        if (!this.event1Fired && t >= 0.87) {
          this.event1Fired = true;
          sound.playBossSlam();
          this.spawnShockwave(this.impactPos, 2.5, 0.44);
          onShockwave?.(this.impactPos.clone(), 2.5, 0.75);
          onParticle?.(this.impactPos.clone(), 0xc49566, 16, 5.2);
        }

        const active = t >= 0.87 && t <= 1.00;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.impactPos.x, 0.85, this.impactPos.z);
          this.activeHitbox.radius = 1.95;
          this.activeHitbox.damage = 38;
          this.activeHitbox.staminaDamage = 44;
          this.activeHitbox.knockback = 8.0;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.06) {
          this.enterRecover(0.78 * recoverScale);
        }
        break;
      }

      case 'cleave_sweep': {
        // Windup: 0.00..0.68s (NO hitbox)
        // Horizontal cleave: 0.68..0.96s (hitbox active 0.72..0.94s at axe head world pos)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.48) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.5 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.68) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        const active = t >= 0.72 && t <= 0.94;
        this.activeHitbox.active = active;
        if (active) {
          useAxeWorldHitbox = true;
          this.activeHitbox.radius = 1.55;
          this.activeHitbox.damage = 30;
          this.activeHitbox.staminaDamage = 34;
          this.activeHitbox.knockback = 7.0;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.02) {
          this.enterRecover(0.68 * recoverScale);
        }
        break;
      }

      case 'leaping_slam': {
        // Crouch telegraph: 0.00..0.42s (locks target direction, NO hitbox)
        // Airborne leap: 0.42..0.92s (arcs up to y = 3.2, NO hitbox)
        // Ground impact: 0.92..1.08s (hitbox active 0.92..1.06s)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.42) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 4.2 * clampedDt);
          this.leapStartPos.set(this.position.x, 0, this.position.z);

          const targetDist = Math.hypot(playerPos.x - this.position.x, playerPos.z - this.position.z);
          const dirX = targetDist > 0.01 ? (playerPos.x - this.position.x) / targetDist : Math.sin(this.rotationY);
          const dirZ = targetDist > 0.01 ? (playerPos.z - this.position.z) / targetDist : Math.cos(this.rotationY);
          const leapDist = THREE.MathUtils.clamp(targetDist - 1.2, 2.8, 11.0);
          this.leapEndPos.set(
            this.leapStartPos.x + dirX * leapDist,
            0,
            this.leapStartPos.z + dirZ * leapDist
          );
          this.position.y = 0;
        } else if (t < 0.92) {
          if (!this.event1Fired) {
            this.event1Fired = true;
            sound.playSwordSwing(true);
          }
          const p = (t - 0.42) / 0.50;
          this.position.x = THREE.MathUtils.lerp(this.leapStartPos.x, this.leapEndPos.x, p);
          this.position.z = THREE.MathUtils.lerp(this.leapStartPos.z, this.leapEndPos.z, p);
          this.position.y = Math.sin(p * Math.PI) * 3.2;
        } else {
          this.position.y = 0;
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        this.impactPos.set(
          this.position.x + fwdX * 1.4,
          0.1,
          this.position.z + fwdZ * 1.4
        );

        if (!this.event2Fired && t >= 0.92) {
          this.event2Fired = true;
          this.position.y = 0;
          sound.playBossSlam();
          this.spawnShockwave(this.impactPos, 3.2, 0.55);
          onShockwave?.(this.impactPos.clone(), 3.2, 0.9);
          onParticle?.(this.impactPos.clone(), 0xff7722, 24, 7.0);
        }

        const active = t >= 0.92 && t <= 1.06;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.impactPos.x, 0.75, this.impactPos.z);
          this.activeHitbox.radius = 2.8;
          this.activeHitbox.damage = 42;
          this.activeHitbox.staminaDamage = 48;
          this.activeHitbox.knockback = 10.0;
          this.activeHitbox.isShockwave = true;
        }

        if (t >= 1.08) {
          this.position.y = 0;
          this.leapCooldown = this.phase === 2 ? 2.6 : 4.5;
          this.enterRecover(1.0 * recoverScale);
        }
        break;
      }

      case 'double_chop': {
        // Hit 1 (cleave): windup 0.00..0.68s, swing 0.68..0.96s, hitbox active 0.70..0.92s (axe world pos)
        // Pivot & raise: 0.96..1.38s (new hitId), downswing 1.38..1.48s
        // Hit 2 (overhead slam): active 1.48..1.62s
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.48) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.5 * clampedDt);
        } else if (t >= 0.96 && t < 1.34) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.8 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.68) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        if (t >= 0.98 && !this.comboHit2IdAssigned) {
          this.comboHit2IdAssigned = true;
          this.activeHitbox.hitId = ++this.hitIdCounter;
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        this.impactPos.set(
          this.position.x + fwdX * 3.2,
          0.1,
          this.position.z + fwdZ * 3.2
        );

        if (!this.event2Fired && t >= 1.48) {
          this.event2Fired = true;
          sound.playBossSlam();
          this.spawnShockwave(this.impactPos, 2.6, 0.45);
          onShockwave?.(this.impactPos.clone(), 2.6, 0.8);
          onParticle?.(this.impactPos.clone(), 0xc49566, 18, 5.5);
        }

        const hit1Active = t >= 0.70 && t <= 0.92;
        const hit2Active = t >= 1.48 && t <= 1.62;
        this.activeHitbox.active = hit1Active || hit2Active;

        if (hit1Active) {
          useAxeWorldHitbox = true;
          this.activeHitbox.radius = 1.55;
          this.activeHitbox.damage = 28;
          this.activeHitbox.staminaDamage = 32;
          this.activeHitbox.knockback = 6.0;
          this.activeHitbox.isShockwave = false;
        } else if (hit2Active) {
          this.activeHitbox.origin.set(this.impactPos.x, 0.85, this.impactPos.z);
          this.activeHitbox.radius = 2.05;
          this.activeHitbox.damage = 38;
          this.activeHitbox.staminaDamage = 44;
          this.activeHitbox.knockback = 8.5;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.68) {
          this.enterRecover(0.88 * recoverScale);
        }
        break;
      }

      case 'recover': {
        this.activeHitbox.active = false;
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.22 : 0.40;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;
    this.updateVisuals(clampedDt);
    this.group.updateMatrixWorld(true);

    // Sync axe-head world-space hitbox AFTER updating animation & world matrices
    if (useAxeWorldHitbox && this.activeHitbox.active) {
      this.emberGlintMesh.getWorldPosition(this.axeWorldPos);
      this.activeHitbox.origin.set(this.axeWorldPos.x, 1.0, this.axeWorldPos.z);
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
      this.emberGlintMesh.visible = false;
      return true;
    }

    return false;
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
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
    disposeObject(this.shockwaveMesh);
  }

  private trySelectAttack(dist: number, angleDiff: number): void {
    let chosen: AttackKind | null = null;

    if (dist >= 6.0 && dist <= 13.5 && angleDiff < 1.25 && this.leapCooldown <= 0) {
      chosen = 'leaping_slam';
    } else if (
      dist >= 4.2 &&
      dist < 6.0 &&
      this.leapCooldown <= 0 &&
      Math.random() < (this.phase === 2 ? 0.36 : 0.18)
    ) {
      chosen = 'leaping_slam';
    } else if (dist < 6.2) {
      const doubleChance = this.phase === 2 ? 0.48 : 0.30;
      const roll = Math.random();
      if (roll < doubleChance) {
        chosen = 'double_chop';
      } else if (roll < doubleChance + (1 - doubleChance) * 0.5) {
        chosen = 'cleave_sweep';
      } else {
        chosen = 'overhead_chop';
      }

      if (chosen === this.lastAttack && this.repeatCount >= 2) {
        chosen = chosen === 'cleave_sweep' ? 'overhead_chop' : 'cleave_sweep';
      }
    } else if (dist < 7.0 && angleDiff < 1.1) {
      chosen = 'overhead_chop';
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
    this.comboHit2IdAssigned = false;
    this.event1Fired = false;
    this.event2Fired = false;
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

  private spawnShockwave(pos: THREE.Vector3, maxRadius: number, duration: number): void {
    this.shockwaveActive = true;
    this.shockwaveTimer = 0;
    this.shockwaveDuration = duration;
    this.shockwaveMaxRadius = maxRadius;
    this.shockwaveMesh.position.set(pos.x, 0.08, pos.z);
    this.shockwaveMesh.scale.set(0.4, 0.4, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMat.opacity = 0.92;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveActive) return;
    this.shockwaveTimer += dt;
    const p = Math.min(1, this.shockwaveTimer / this.shockwaveDuration);
    const eased = 1 - Math.pow(1 - p, 2);
    const radiusScale = 0.4 + eased * (this.shockwaveMaxRadius - 0.4);
    this.shockwaveMesh.scale.set(radiusScale, radiusScale, 1);
    this.shockwaveMat.opacity = (1 - p) * 0.92;
    if (p >= 1) {
      this.shockwaveActive = false;
      this.shockwaveMesh.visible = false;
    }
  }

  private setHideEmissive(colorHex: number, intensity: number): void {
    for (const mat of this.furHideMaterials) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity;
    }
  }

  private updateVisuals(dt: number): void {
    // Hit flash & Phase 2 glowing aura
    if (this.hitFlashTimer > 0) {
      this.setHideEmissive(0xffaa66, 0.9);
    } else if (this.phase === 2) {
      this.setHideEmissive(0x4a1204, 0.28 + Math.sin(performance.now() * 0.009) * 0.12);
    } else {
      this.setHideEmissive(0x000000, 0);
    }

    this.eyeMat.emissiveIntensity = this.phase === 2 ? 4.8 : 2.6;
    this.axeEmberMat.emissiveIntensity = this.phase === 2 ? 1.45 : 0.3;

    // Default neutral hunched minotaur pose
    let bodyY = 0;
    let torsoRotX = 0.14;
    let torsoRotY = 0;
    let leftLegRot = 0;
    let rightLegRot = 0;
    let leftArmRotX = -0.25;
    let leftArmRotY = 0;
    let leftArmRotZ = 0.24;
    let rightArmRotX = -0.35;
    let rightArmRotY = 0;
    let rightArmRotZ = -0.2;
    let axeRotX = 0.32;
    let axeRotZ = 0;
    let glintOpacity = 0;
    let glintScale = 0.85;

    const t = this.stateTimer;

    if (this.state === 'chase') {
      const stride = Math.sin(this.walkCycle);
      leftLegRot = stride * 0.44;
      rightLegRot = -stride * 0.44;
      bodyY = Math.abs(stride) * 0.07;
      torsoRotX = 0.18 + Math.abs(stride) * 0.06;
      torsoRotY = stride * 0.08;
      leftArmRotX = -0.28 - stride * 0.28;
      rightArmRotX = -0.38 + stride * 0.18;
    } else if (this.state === 'overhead_chop') {
      if (t < 0.72) {
        // Windup 0.00..0.72s: lift Greataxe high overhead, ember glint pulses
        const p = t / 0.72;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(0.14, -0.24, ease);
        rightArmRotX = THREE.MathUtils.lerp(-0.35, -2.88, ease);
        rightArmRotZ = THREE.MathUtils.lerp(-0.2, 0.24, ease);
        leftArmRotX = THREE.MathUtils.lerp(-0.25, -1.65, ease);
        axeRotX = THREE.MathUtils.lerp(0.32, -0.18, ease);
        glintOpacity = (0.45 + 0.55 * Math.sin(p * Math.PI * 3)) * Math.sin(p * Math.PI);
        glintScale = 0.95 + p * 0.7;
      } else if (t < 0.88) {
        // Fast downswing 0.72..0.88s
        const p = (t - 0.72) / 0.16;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(-0.24, 0.52, ease);
        rightArmRotX = THREE.MathUtils.lerp(-2.88, -0.32, ease);
        rightArmRotZ = -0.04;
        leftArmRotX = THREE.MathUtils.lerp(-1.65, -0.45, ease);
        axeRotX = THREE.MathUtils.lerp(-0.18, 0.74, ease);
        glintOpacity = 0.75;
      } else {
        // Axe buried in the rampart stone during impact
        torsoRotX = 0.52;
        rightArmRotX = -0.32;
        rightArmRotZ = -0.04;
        leftArmRotX = -0.45;
        axeRotX = 0.74;
        glintOpacity = 0;
      }
    } else if (this.state === 'cleave_sweep') {
      if (t < 0.68) {
        // Windup 0.00..0.68s: pull Greataxe back to right side
        const p = t / 0.68;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotY = THREE.MathUtils.lerp(0, -1.0, ease);
        rightArmRotX = -1.25;
        rightArmRotY = THREE.MathUtils.lerp(0, -1.25, ease);
        rightArmRotZ = -0.45;
        axeRotZ = 0.8;
        glintOpacity = Math.sin(p * Math.PI) * 0.9;
        glintScale = 0.85 + p * 0.65;
      } else {
        // Fast horizontal cleave 0.68..0.96s
        const p = Math.min(1, (t - 0.68) / 0.28);
        torsoRotY = THREE.MathUtils.lerp(-1.0, 1.15, p);
        rightArmRotX = -1.35;
        rightArmRotY = THREE.MathUtils.lerp(-1.25, 1.7, p);
        rightArmRotZ = -0.25;
        axeRotZ = 1.28;
        glintOpacity = (1 - p) * 0.55;
      }
    } else if (this.state === 'leaping_slam') {
      if (t < 0.42) {
        // Crouch telegraph 0.00..0.42s
        const p = t / 0.42;
        bodyY = -0.42 * p;
        torsoRotX = THREE.MathUtils.lerp(0.14, 0.42, p);
        leftLegRot = -0.45 * p;
        rightLegRot = -0.45 * p;
        rightArmRotX = THREE.MathUtils.lerp(-0.35, -2.15, p);
        leftArmRotX = THREE.MathUtils.lerp(-0.25, -1.2, p);
        axeRotX = THREE.MathUtils.lerp(0.32, -0.1, p);
        glintOpacity = p * 0.9;
        glintScale = 0.9 + p * 0.55;
      } else if (t < 0.92) {
        // Airborne leap 0.42..0.92s: axe raised high overhead
        const p = (t - 0.42) / 0.50;
        bodyY = 0;
        torsoRotX = THREE.MathUtils.lerp(-0.18, 0.16, p);
        leftLegRot = 0.42;
        rightLegRot = -0.28;
        rightArmRotX = THREE.MathUtils.lerp(-2.75, -2.95, p);
        leftArmRotX = -1.75;
        axeRotX = -0.25;
        glintOpacity = 0.85 + Math.sin(p * Math.PI * 4) * 0.15;
        glintScale = 1.25;
      } else {
        // Ground impact slam 0.92..1.08s
        const p = Math.min(1, (t - 0.92) / 0.08);
        bodyY = -0.18 * (1 - p * 0.4);
        torsoRotX = 0.58;
        leftLegRot = -0.25;
        rightLegRot = -0.25;
        rightArmRotX = THREE.MathUtils.lerp(-2.85, -0.32, p);
        leftArmRotX = -0.6;
        axeRotX = THREE.MathUtils.lerp(-0.25, 0.78, p);
        glintOpacity = (1 - p) * 0.5;
      }
    } else if (this.state === 'double_chop') {
      if (t < 0.68) {
        // Windup for cleave
        const p = t / 0.68;
        torsoRotY = THREE.MathUtils.lerp(0, -1.0, p);
        rightArmRotX = -1.25;
        rightArmRotY = THREE.MathUtils.lerp(0, -1.25, p);
        axeRotZ = 0.82;
        glintOpacity = Math.sin(p * Math.PI) * 0.85;
      } else if (t < 0.96) {
        // Horizontal cleave
        const p = (t - 0.68) / 0.28;
        torsoRotY = THREE.MathUtils.lerp(-1.0, 1.1, p);
        rightArmRotX = -1.35;
        rightArmRotY = THREE.MathUtils.lerp(-1.25, 1.65, p);
        axeRotZ = 1.25;
      } else if (t < 1.38) {
        // Quick pivot & overhead raise
        const p = (t - 0.96) / 0.42;
        torsoRotY = THREE.MathUtils.lerp(1.1, 0, p);
        torsoRotX = THREE.MathUtils.lerp(0.14, -0.26, p);
        rightArmRotX = THREE.MathUtils.lerp(-1.35, -2.88, p);
        rightArmRotY = THREE.MathUtils.lerp(1.65, 0, p);
        axeRotZ = THREE.MathUtils.lerp(1.25, 0, p);
        axeRotX = -0.18;
        glintOpacity = Math.sin(p * Math.PI) * 0.95;
        glintScale = 1.0 + p * 0.7;
      } else if (t < 1.48) {
        // Fast overhead downswing
        const p = (t - 1.38) / 0.10;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(-0.26, 0.52, ease);
        rightArmRotX = THREE.MathUtils.lerp(-2.88, -0.32, ease);
        axeRotX = THREE.MathUtils.lerp(-0.18, 0.74, ease);
      } else {
        // Planted impact
        torsoRotX = 0.52;
        rightArmRotX = -0.32;
        axeRotX = 0.74;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      torsoRotX = THREE.MathUtils.lerp(0.45, 0.14, p);
      rightArmRotX = THREE.MathUtils.lerp(-0.55, -0.35, p);
      axeRotX = THREE.MathUtils.lerp(0.62, 0.32, p);
    }

    const isAttacking =
      this.state === 'overhead_chop' ||
      this.state === 'cleave_sweep' ||
      this.state === 'leaping_slam' ||
      this.state === 'double_chop';

    // Fast blend (dt * 32) during attacks so weapon world pos stays synced with hitboxes
    const blend = isAttacking ? Math.min(1, dt * 32) : Math.min(1, dt * 12);

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, torsoRotX, blend);
    this.torsoGroup.rotation.y = THREE.MathUtils.lerp(this.torsoGroup.rotation.y, torsoRotY, blend);
    this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, leftLegRot, blend);
    this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, rightLegRot, blend);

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
    this.axePivot.rotation.set(
      THREE.MathUtils.lerp(this.axePivot.rotation.x, axeRotX, blend),
      0,
      THREE.MathUtils.lerp(this.axePivot.rotation.z, axeRotZ, blend)
    );

    this.emberGlintMesh.visible = glintOpacity > 0.02;
    this.emberGlintMat.opacity = glintOpacity;
    this.emberGlintMesh.scale.setScalar(glintScale);
  }

  private animateDead(): void {
    this.position.y = Math.max(0, this.position.y - 8 * 0.016);
    const p = Math.min(1, this.stateTimer / 1.45);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.rotation.x = eased * (Math.PI * 0.46);
    this.bodyPivot.rotation.z = eased * 0.24;
    this.bodyPivot.position.y = eased * 0.55;
    this.leftArmPivot.rotation.set(-0.6, 0, 0.72 * eased);
    this.rightArmPivot.rotation.set(-0.6, 0, -0.72 * eased);
    this.eyeMat.emissiveIntensity = Math.max(0, 2.6 * (1 - p));
    this.axeEmberMat.emissiveIntensity = Math.max(0, 0.6 * (1 - p));
    this.setHideEmissive(0x000000, 0);
  }
}
