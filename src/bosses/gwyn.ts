import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type GwynState =
  | 'opening_wait'
  | 'chase'
  | 'opening_leap'
  | 'fast_combo'
  | 'guard_break_kick'
  | 'flame_grab_lunge'
  | 'recover'
  | 'dead';

type AttackKind =
  | 'opening_leap'
  | 'fast_combo'
  | 'guard_break_kick'
  | 'flame_grab_lunge';

const CHASE_SPEED_P1 = 5.4;
const CHASE_SPEED_P2 = 6.5;
const TURN_SPEED_P1 = 4.2;
const TURN_SPEED_P2 = 5.4;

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
 * Gwyn, Lord of Cinder (Gwyn, Señor de la Ceniza) boss implementation.
 * ~3.15 units tall regal tragic hollow king wielding the blazing Great Lord Greatsword.
 * Opens combat with his iconic leap slam and pressures relentlessly in Phase 2.
 */
export class GwynLordOfCinder implements IBoss {
  public readonly id = 'gwyn' as const;
  public readonly name = 'Gwyn, Señor de la Ceniza';
  public readonly arenaTheme = 'kiln' as const;
  public readonly group: THREE.Group;
  public readonly maxHp = 1120;

  public hp = 1120;
  public phase: 1 | 2 = 1;
  public isDead = false;

  private readonly position: THREE.Vector3;
  private readonly radius = 1.05;
  private rotationY = 0;
  private state: GwynState = 'opening_wait';
  private activeHitbox: AttackHitbox;

  // Rig pivots
  private bodyPivot: THREE.Group;
  private torsoGroup: THREE.Group;
  private headGroup: THREE.Group;
  private capePivot: THREE.Group;
  private leftLegPivot: THREE.Group;
  private rightLegPivot: THREE.Group;
  private leftArmPivot: THREE.Group;
  private rightArmPivot: THREE.Group;
  private swordPivot: THREE.Group;
  private swordTipAnchor: THREE.Object3D;

  // Visual FX meshes & materials
  private bodyMaterials: THREE.MeshStandardMaterial[] = [];
  private eyeMat: THREE.MeshStandardMaterial;
  private capeEmberMat: THREE.MeshStandardMaterial;
  private swordBladeMat: THREE.MeshStandardMaterial;
  private flameMaterials: THREE.MeshBasicMaterial[] = [];
  private flameMeshes: THREE.Mesh[] = [];
  private emberGlintMesh: THREE.Mesh;
  private emberGlintMat: THREE.MeshBasicMaterial;
  private grabGlowMesh: THREE.Mesh;
  private grabGlowMat: THREE.MeshBasicMaterial;
  private grabHaloMesh: THREE.Mesh;
  private grabHaloMat: THREE.MeshBasicMaterial;

  // World-space shockwave ring
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.48;
  private shockwaveMaxRadius = 2.6;

  // Combat & AI timers
  private stateTimer = 0;
  private recoverDuration = 0.72;
  private walkCycle = 0;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private leapCooldown = 0;
  private grabCooldown = 2.2;
  private kickCooldown = 1.4;
  private chaseMinTimer = 0.25;
  private lastAttack: AttackKind | null = null;
  private repeatCount = 0;

  // Sub-attack state & triggers
  private comboHasFinisher = true;
  private comboHit2IdAssigned = false;
  private comboHit3IdAssigned = false;
  private event1Fired = false;
  private event2Fired = false;
  private event3Fired = false;
  private trailTimer = 0;

  // Scratch vectors
  private readonly leapStartPos = new THREE.Vector3();
  private readonly leapEndPos = new THREE.Vector3();
  private readonly swordWorldPos = new THREE.Vector3();
  private readonly grabWorldPos = new THREE.Vector3();
  private readonly lockOnPos = new THREE.Vector3();
  private readonly impactPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.activeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.45,
      damage: 24,
      staminaDamage: 28,
      knockback: 6.0,
      hitId: 0,
    };

    // Materials: charred iron-gold royal regalia, hollow ash flesh, wild silver mane
    const charredIronMat = new THREE.MeshStandardMaterial({
      color: 0x201c1a,
      roughness: 0.62,
      metalness: 0.68,
      flatShading: true,
    });
    const tarnishedGoldMat = new THREE.MeshStandardMaterial({
      color: 0x9c7b3e,
      roughness: 0.44,
      metalness: 0.82,
      flatShading: true,
    });
    const royalTunicMat = new THREE.MeshStandardMaterial({
      color: 0x3b1f1b,
      roughness: 0.86,
      metalness: 0.1,
      flatShading: true,
    });
    const tatteredAshClothMat = new THREE.MeshStandardMaterial({
      color: 0x282120,
      roughness: 0.92,
      metalness: 0.05,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const hollowSkinMat = new THREE.MeshStandardMaterial({
      color: 0x6e6760,
      roughness: 0.85,
      metalness: 0.08,
      flatShading: true,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: 0xd0d6de,
      roughness: 0.72,
      metalness: 0.14,
      flatShading: true,
    });

    this.bodyMaterials.push(
      charredIronMat,
      tarnishedGoldMat,
      royalTunicMat,
      tatteredAshClothMat,
      hollowSkinMat,
      hairMat
    );

    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xff8822,
      emissive: new THREE.Color(0xff5a12),
      emissiveIntensity: 2.2,
      roughness: 0.25,
    });

    this.capeEmberMat = new THREE.MeshStandardMaterial({
      color: 0xb8360b,
      emissive: new THREE.Color(0xff4a0a),
      emissiveIntensity: 1.2,
      roughness: 0.6,
      side: THREE.DoubleSide,
    });

    this.swordBladeMat = new THREE.MeshStandardMaterial({
      color: 0xc2b8a3,
      emissive: new THREE.Color(0xff520e),
      emissiveIntensity: 0.95,
      roughness: 0.28,
      metalness: 0.88,
      flatShading: true,
    });

    // Root body pivot
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // Legs (pivots at hip y = 1.18, boots reach y = 0)
    const buildLeg = (isLeft: boolean): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(isLeft ? 0.2 : -0.2, 1.18, 0);

      // Upper thigh armored plate
      const thigh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.145, 0.12, 0.56, 7),
        charredIronMat
      );
      thigh.position.y = -0.28;
      thigh.castShadow = true;
      pivot.add(thigh);

      // Tarnished gold knee guard
      const knee = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.115, 0),
        tarnishedGoldMat
      );
      knee.position.set(0, -0.56, 0.06);
      knee.scale.set(0.9, 1.1, 0.8);
      pivot.add(knee);

      // Lower greave
      const shin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.095, 0.52, 7),
        charredIronMat
      );
      shin.position.y = -0.84;
      shin.castShadow = true;
      pivot.add(shin);

      // Greave gold trim
      const shinTrim = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.42, 0.04),
        tarnishedGoldMat
      );
      shinTrim.position.set(0, -0.84, 0.095);
      pivot.add(shinTrim);

      // Sabaton boot resting on ground (bottom at y = -1.18)
      const boot = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.14, 0.34),
        charredIronMat
      );
      boot.position.set(0, -1.11, 0.06);
      boot.castShadow = true;
      pivot.add(boot);

      return pivot;
    };

    this.leftLegPivot = buildLeg(true);
    this.rightLegPivot = buildLeg(false);
    this.bodyPivot.add(this.leftLegPivot);
    this.bodyPivot.add(this.rightLegPivot);

    // Torso (y = 1.18)
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 1.18, 0);
    this.bodyPivot.add(this.torsoGroup);

    // Pelvis & royal waist belt
    const pelvis = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.25, 0.26, 8),
      royalTunicMat
    );
    pelvis.position.y = 0.08;
    pelvis.castShadow = true;
    this.torsoGroup.add(pelvis);

    const waistBelt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.305, 0.305, 0.09, 10),
      tarnishedGoldMat
    );
    waistBelt.position.y = 0.18;
    this.torsoGroup.add(waistBelt);

    const beltBuckle = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.09, 0),
      tarnishedGoldMat
    );
    beltBuckle.position.set(0, 0.18, 0.29);
    beltBuckle.scale.set(1.1, 1.2, 0.5);
    this.torsoGroup.add(beltBuckle);

    // Tattered royal tunic skirt strips hanging around legs
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + 0.3;
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(0.24, 0.62),
        i % 2 === 0 ? royalTunicMat : tatteredAshClothMat
      );
      strip.position.set(Math.sin(angle) * 0.28, -0.18, Math.cos(angle) * 0.25);
      strip.rotation.y = angle;
      strip.rotation.x = 0.12;
      this.torsoGroup.add(strip);
    }

    // Athletic hollow chest & charred iron-gold tunic torso
    const abdomen = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.27, 0.42, 8),
      royalTunicMat
    );
    abdomen.position.y = 0.42;
    abdomen.castShadow = true;
    this.torsoGroup.add(abdomen);

    const chest = new THREE.Mesh(
      new THREE.CylinderGeometry(0.41, 0.31, 0.48, 8),
      charredIronMat
    );
    chest.position.y = 0.82;
    chest.scale.set(1.06, 1, 0.78);
    chest.castShadow = true;
    this.torsoGroup.add(chest);

    // Gold royal chest filigree & collar
    const chestCross = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.08, 0.54),
      tarnishedGoldMat
    );
    chestCross.position.y = 0.94;
    this.torsoGroup.add(chestCross);

    const chestMedallion = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      tarnishedGoldMat
    );
    chestMedallion.position.set(0, 0.84, 0.32);
    chestMedallion.scale.set(0.9, 1.25, 0.45);
    this.torsoGroup.add(chestMedallion);

    // Royal mantle / fur-ash shoulder drape
    const collarMantle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.48, 0.18, 9),
      tatteredAshClothMat
    );
    collarMantle.position.y = 1.07;
    collarMantle.scale.set(1.12, 1, 0.84);
    this.torsoGroup.add(collarMantle);

    // Tattered flowing ember-edged cape
    this.capePivot = new THREE.Group();
    this.capePivot.position.set(0, 1.04, -0.22);
    this.torsoGroup.add(this.capePivot);

    const capeConfigs = [
      { x: 0, rotY: 0, w: 0.54, h: 1.75, tiltX: -0.14 },
      { x: -0.26, rotY: -0.22, w: 0.36, h: 1.62, tiltX: -0.18 },
      { x: 0.26, rotY: 0.22, w: 0.36, h: 1.62, tiltX: -0.18 },
    ];
    for (const cfg of capeConfigs) {
      const panelGroup = new THREE.Group();
      panelGroup.position.set(cfg.x, 0, 0);
      panelGroup.rotation.set(cfg.tiltX, cfg.rotY, 0);

      const cloth = new THREE.Mesh(
        new THREE.PlaneGeometry(cfg.w, cfg.h, 2, 4),
        tatteredAshClothMat
      );
      cloth.position.y = -cfg.h * 0.5;
      cloth.castShadow = true;
      panelGroup.add(cloth);

      // Glowing cinder/ember edge strip along the tattered bottom hem
      const emberHem = new THREE.Mesh(
        new THREE.PlaneGeometry(cfg.w * 0.96, 0.12),
        this.capeEmberMat
      );
      emberHem.position.set(0, -cfg.h + 0.06, 0.008);
      panelGroup.add(emberHem);

      this.capePivot.add(panelGroup);
    }

    // Neck + Head Group (neck/head center at torso y = 1.26 -> world y = 2.44)
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.14, 0.2, 7),
      hollowSkinMat
    );
    neck.position.y = 1.14;
    this.torsoGroup.add(neck);

    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.32, 0.02);
    this.torsoGroup.add(this.headGroup);

    // Sunken hollow face / skull
    const skull = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.21, 0),
      hollowSkinMat
    );
    skull.scale.set(0.86, 1.12, 0.94);
    skull.castShadow = true;
    this.headGroup.add(skull);

    // Gaunt brow ridge & cheekbones
    const brow = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.06, 0.14),
      hollowSkinMat
    );
    brow.position.set(0, 0.07, 0.13);
    this.headGroup.add(brow);

    // Deep eye sockets + faint glowing ember eyes
    const socketMat = charredIronMat;
    for (const side of [-1, 1]) {
      const socket = new THREE.Mesh(
        new THREE.BoxGeometry(0.075, 0.055, 0.06),
        socketMat
      );
      socket.position.set(side * 0.065, 0.025, 0.16);
      this.headGroup.add(socket);

      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 6, 6),
        this.eyeMat
      );
      eye.position.set(side * 0.065, 0.025, 0.185);
      this.headGroup.add(eye);
    }

    // Wild silver-white mane fanning behind & around face
    const maneConfigs = [
      { x: 0, y: 0.04, z: -0.18, rx: 0.35, ry: 0, rz: 0, r: 0.14, h: 0.62 },
      { x: -0.16, y: 0.02, z: -0.11, rx: 0.25, ry: 0, rz: 0.38, r: 0.12, h: 0.56 },
      { x: 0.16, y: 0.02, z: -0.11, rx: 0.25, ry: 0, rz: -0.38, r: 0.12, h: 0.56 },
      { x: -0.2, y: -0.05, z: 0.01, rx: 0.1, ry: 0, rz: 0.48, r: 0.1, h: 0.48 },
      { x: 0.2, y: -0.05, z: 0.01, rx: 0.1, ry: 0, rz: -0.48, r: 0.1, h: 0.48 },
      { x: 0, y: 0.15, z: -0.14, rx: 0.65, ry: 0, rz: 0, r: 0.13, h: 0.42 },
    ];
    for (const m of maneConfigs) {
      const lock = new THREE.Mesh(
        new THREE.ConeGeometry(m.r, m.h, 5),
        hairMat
      );
      lock.position.set(m.x, m.y - m.h * 0.25, m.z);
      lock.rotation.set(m.rx + Math.PI, m.ry, m.rz);
      this.headGroup.add(lock);
    }

    // Long silver-white royal beard
    const beardCenter = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.46, 5),
      hairMat
    );
    beardCenter.position.set(0, -0.26, 0.14);
    beardCenter.rotation.x = Math.PI - 0.14;
    this.headGroup.add(beardCenter);

    for (const side of [-1, 1]) {
      const whisker = new THREE.Mesh(
        new THREE.ConeGeometry(0.075, 0.34, 5),
        hairMat
      );
      whisker.position.set(side * 0.08, -0.21, 0.12);
      whisker.rotation.set(Math.PI - 0.12, 0, side * 0.18);
      this.headGroup.add(whisker);
    }

    // Spiky tarnished-gold Crown of the Great Lord (top spikes reach ~3.15 world height)
    const crownGroup = new THREE.Group();
    crownGroup.position.set(0, 0.18, 0);
    this.headGroup.add(crownGroup);

    const crownBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.205, 0.19, 0.1, 8),
      tarnishedGoldMat
    );
    crownGroup.add(crownBand);

    const numSpikes = 7;
    for (let i = 0; i < numSpikes; i++) {
      const angle = (i / numSpikes) * Math.PI * 2;
      const isFront = Math.cos(angle) > 0.5;
      const spikeH = isFront ? 0.44 : 0.36;
      const spike = new THREE.Mesh(
        new THREE.ConeGeometry(0.048, spikeH, 4),
        tarnishedGoldMat
      );
      spike.position.set(
        Math.sin(angle) * 0.175,
        0.05 + spikeH * 0.5,
        Math.cos(angle) * 0.175
      );
      spike.rotation.z = -Math.sin(angle) * 0.16;
      spike.rotation.x = Math.cos(angle) * 0.16;
      crownGroup.add(spike);
    }

    // Left Arm (with fiery grab palm glow!)
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(0.46, 0.98, 0);
    this.torsoGroup.add(this.leftArmPivot);

    const buildArmDetails = (pivot: THREE.Group, isLeft: boolean): void => {
      const sideSign = isLeft ? 1 : -1;
      const pauldron = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.18, 0),
        tarnishedGoldMat
      );
      pauldron.position.set(sideSign * 0.04, 0.04, 0);
      pauldron.scale.set(1.15, 0.85, 1.05);
      pauldron.castShadow = true;
      pivot.add(pauldron);

      const upperArm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.088, 0.44, 7),
        charredIronMat
      );
      upperArm.position.y = -0.22;
      upperArm.castShadow = true;
      pivot.add(upperArm);

      const forearm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.078, 0.42, 7),
        tarnishedGoldMat
      );
      forearm.position.y = -0.62;
      forearm.castShadow = true;
      pivot.add(forearm);

      const gauntlet = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.17, 0.16),
        charredIronMat
      );
      gauntlet.position.y = -0.85;
      pivot.add(gauntlet);
    };

    buildArmDetails(this.leftArmPivot, true);

    // Left palm grabGlowMesh + outer halo
    this.grabGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff9224,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.grabGlowMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 1),
      this.grabGlowMat
    );
    this.grabGlowMesh.position.set(0, -0.88, 0.08);
    this.grabGlowMesh.visible = false;
    this.leftArmPivot.add(this.grabGlowMesh);

    this.grabHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff4500,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.grabHaloMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.42, 16),
      this.grabHaloMat
    );
    this.grabHaloMesh.position.set(0, -0.88, 0.12);
    this.grabHaloMesh.visible = false;
    this.leftArmPivot.add(this.grabHaloMesh);

    // Right Arm + Great Lord Greatsword
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(-0.46, 0.98, 0);
    this.torsoGroup.add(this.rightArmPivot);

    buildArmDetails(this.rightArmPivot, false);

    this.swordPivot = new THREE.Group();
    this.swordPivot.position.set(0, -0.85, 0.04);
    this.rightArmPivot.add(this.swordPivot);

    // Greatsword pommel, hilt & crossguard (blade extends along +Z)
    const pommel = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.085, 0),
      tarnishedGoldMat
    );
    pommel.position.z = -0.28;
    this.swordPivot.add(pommel);

    const hilt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.42, 6),
      charredIronMat
    );
    hilt.rotation.x = Math.PI / 2;
    hilt.position.z = -0.06;
    this.swordPivot.add(hilt);

    const guard = new THREE.Mesh(
      new THREE.BoxGeometry(0.64, 0.08, 0.09),
      tarnishedGoldMat
    );
    guard.position.z = 0.16;
    this.swordPivot.add(guard);

    // Broad Great Lord Greatsword blade
    const bladeMain = new THREE.Mesh(
      new THREE.BoxGeometry(0.17, 0.04, 1.85),
      this.swordBladeMat
    );
    bladeMain.position.z = 1.12;
    bladeMain.castShadow = true;
    this.swordPivot.add(bladeMain);

    const bladeTip = new THREE.Mesh(
      new THREE.ConeGeometry(0.1, 0.46, 4),
      this.swordBladeMat
    );
    bladeTip.rotation.x = Math.PI / 2;
    bladeTip.rotation.y = Math.PI / 4;
    bladeTip.scale.set(1.2, 1.0, 0.4);
    bladeTip.position.z = 2.26;
    this.swordPivot.add(bladeTip);

    // Blazing flame meshes wreathing the Great Lord Greatsword
    const flameSpecs = [
      { z: 0.58, scaleX: 0.2, scaleY: 0.24, scaleZ: 0.55, color: 0xff6a00 },
      { z: 1.02, scaleX: 0.24, scaleY: 0.3, scaleZ: 0.68, color: 0xff9d1a },
      { z: 1.48, scaleX: 0.22, scaleY: 0.28, scaleZ: 0.65, color: 0xff5a00 },
      { z: 1.92, scaleX: 0.18, scaleY: 0.24, scaleZ: 0.56, color: 0xffb830 },
      { z: 2.24, scaleX: 0.14, scaleY: 0.18, scaleZ: 0.45, color: 0xff7b14 },
    ];
    for (const spec of flameSpecs) {
      const fMat = new THREE.MeshBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const fMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), fMat);
      fMesh.position.set(0, 0.03, spec.z);
      fMesh.scale.set(spec.scaleX, spec.scaleY, spec.scaleZ);
      this.swordPivot.add(fMesh);
      this.flameMaterials.push(fMat);
      this.flameMeshes.push(fMesh);
    }

    this.swordTipAnchor = new THREE.Object3D();
    this.swordTipAnchor.position.set(0, 0, 1.85);
    this.swordPivot.add(this.swordTipAnchor);

    this.emberGlintMat = new THREE.MeshBasicMaterial({
      color: 0xffcc55,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.emberGlintMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      this.emberGlintMat
    );
    this.emberGlintMesh.position.set(0, 0, 2.15);
    this.emberGlintMesh.visible = false;
    this.swordPivot.add(this.emberGlintMesh);

    // World-space fiery shockwave ring
    const shockGeo = new THREE.RingGeometry(0.45, 1.0, 28);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xff6e18,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.Mesh(shockGeo, this.shockwaveMat);
    this.shockwaveMesh.rotation.x = -Math.PI / 2;
    this.shockwaveMesh.visible = false;
    scene.add(this.shockwaveMesh);

    scene.add(this.group);
    this.reset();
  }

  public getTargets(): BossTarget[] {
    this.lockOnPos.set(this.position.x, this.position.y + 2.0, this.position.z);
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

    this.position.set(0, 0, -11);
    this.rotationY = 0;
    this.group.rotation.y = 0;
    this.group.position.copy(this.position);

    // Starts the fight with iconic opening leap after 0.35s
    this.state = 'opening_wait';
    this.stateTimer = 0;
    this.walkCycle = 0;
    this.hitFlashTimer = 0;
    this.leapCooldown = 0;
    this.grabCooldown = 2.2;
    this.kickCooldown = 1.4;
    this.chaseMinTimer = 0.25;
    this.lastAttack = null;
    this.repeatCount = 0;

    this.comboHasFinisher = true;
    this.comboHit2IdAssigned = false;
    this.comboHit3IdAssigned = false;
    this.event1Fired = false;
    this.event2Fired = false;
    this.event3Fired = false;
    this.trailTimer = 0;

    this.activeHitbox.active = false;
    this.activeHitbox.hitId = 0;
    this.activeHitbox.isShockwave = false;

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;
    this.emberGlintMesh.visible = false;
    this.emberGlintMat.opacity = 0;
    this.grabGlowMesh.visible = false;
    this.grabGlowMat.opacity = 0;
    this.grabHaloMesh.visible = false;
    this.grabHaloMat.opacity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0, 0, 0);
    this.capePivot.rotation.set(0, 0, 0);
    this.leftLegPivot.rotation.set(0, 0, 0);
    this.rightLegPivot.rotation.set(0, 0, 0);
    this.leftArmPivot.rotation.set(-0.22, 0, 0.16);
    this.rightArmPivot.rotation.set(-0.38, 0, -0.12);
    this.swordPivot.rotation.set(0.18, 0, 0);

    this.eyeMat.emissiveIntensity = 2.2;
    this.capeEmberMat.emissiveIntensity = 1.2;
    this.swordBladeMat.emissiveIntensity = 0.95;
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
      this.emberGlintMesh.visible = false;
      this.grabGlowMesh.visible = false;
      this.grabHaloMesh.visible = false;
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
        new THREE.Vector3(this.position.x, 1.8, this.position.z),
        0xff5511,
        30,
        7.5
      );
    }

    if (this.leapCooldown > 0) {
      this.leapCooldown = Math.max(0, this.leapCooldown - clampedDt);
    }
    if (this.grabCooldown > 0) {
      this.grabCooldown = Math.max(0, this.grabCooldown - clampedDt);
    }
    if (this.kickCooldown > 0) {
      this.kickCooldown = Math.max(0, this.kickCooldown - clampedDt);
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));

    const recoverScale = this.phase === 2 ? 0.82 : 1.0;
    let useSwordWorldHitbox = false;
    let emitSwordEmbers = false;

    switch (this.state) {
      case 'opening_wait': {
        this.activeHitbox.active = false;
        this.stateTimer += clampedDt;
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, 7.0 * clampedDt);
        if (this.stateTimer >= 0.35) {
          this.startAttack('opening_leap');
        }
        break;
      }

      case 'chase': {
        this.activeHitbox.active = false;
        this.stateTimer += clampedDt;
        this.chaseMinTimer = Math.max(0, this.chaseMinTimer - clampedDt);

        const turnRate = this.phase === 2 ? TURN_SPEED_P2 : TURN_SPEED_P1;
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, turnRate * clampedDt);

        if (dist > 2.35) {
          const moveSpeed = this.phase === 2 ? CHASE_SPEED_P2 : CHASE_SPEED_P1;
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * moveSpeed * clampedDt;
          this.position.z += fwdZ * moveSpeed * clampedDt;
          this.walkCycle += clampedDt * (this.phase === 2 ? 7.6 : 6.4);
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'opening_leap': {
        // Crouch: 0.00..0.32s (locks target, NO hitbox)
        // Airborne lunge: 0.32..0.76s (y arcs to 3.6, trailing fire particles, NO hitbox)
        // Flaming impact: 0.76..0.92s (hitbox active 0.76..0.90s at ~2.4 ahead)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.32) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 6.0 * clampedDt);
          this.leapStartPos.set(this.position.x, 0, this.position.z);

          const dirX = dist > 0.01 ? dx / dist : Math.sin(this.rotationY);
          const dirZ = dist > 0.01 ? dz / dist : Math.cos(this.rotationY);
          const leapDist = THREE.MathUtils.clamp(dist - 2.1, 2.2, 13.5);
          this.leapEndPos.set(
            this.leapStartPos.x + dirX * leapDist,
            0,
            this.leapStartPos.z + dirZ * leapDist
          );
          this.position.y = 0;
        } else if (t < 0.76) {
          if (!this.event1Fired) {
            this.event1Fired = true;
            sound.playSwordSwing(true);
          }
          const p = (t - 0.32) / 0.44;
          this.position.x = THREE.MathUtils.lerp(this.leapStartPos.x, this.leapEndPos.x, p);
          this.position.z = THREE.MathUtils.lerp(this.leapStartPos.z, this.leapEndPos.z, p);
          this.position.y = Math.sin(p * Math.PI) * 3.6;

          this.trailTimer += clampedDt;
          if (this.trailTimer >= 0.045) {
            this.trailTimer = 0;
            this.swordTipAnchor.getWorldPosition(this.swordWorldPos);
            onParticle?.(this.swordWorldPos.clone(), 0xff7a1a, 4, 3.2);
          }
        } else {
          this.position.y = 0;
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        this.impactPos.set(
          this.position.x + fwdX * 2.4,
          0.1,
          this.position.z + fwdZ * 2.4
        );

        if (!this.event2Fired && t >= 0.76) {
          this.event2Fired = true;
          this.position.y = 0;
          sound.playBossSlam();
          this.spawnShockwave(this.impactPos, 2.6, 0.48);
          onShockwave?.(this.impactPos.clone(), 2.6, 0.85);
          onParticle?.(this.impactPos.clone(), 0xff6a1a, 28, 7.5);
        }

        const hitActive = t >= 0.76 && t <= 0.90;
        this.activeHitbox.active = hitActive;
        if (hitActive) {
          this.activeHitbox.origin.set(this.impactPos.x, 0.85, this.impactPos.z);
          this.activeHitbox.radius = 2.1;
          this.activeHitbox.damage = 36;
          this.activeHitbox.staminaDamage = 42;
          this.activeHitbox.knockback = 8.5;
          this.activeHitbox.isShockwave = true;
        }

        if (t >= 0.92) {
          this.position.y = 0;
          this.leapCooldown = this.phase === 2 ? 2.4 : 3.8;
          this.enterRecover(0.75 * recoverScale);
        }
        break;
      }

      case 'fast_combo': {
        // Slash 1: windup 0.00..0.46s, swing 0.46..0.70s (hitbox 0.49..0.68s)
        // Slash 2: coil 0.70..0.90s (new hitId), reverse swing 0.90..1.14s (hitbox 0.93..1.12s)
        // Finisher (always P2, 60% P1): raise 1.14..1.44s (new hitId), heavy cleave 1.44..1.66s (hitbox 1.48..1.64s)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.42) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 4.8 * clampedDt);
        } else if (t >= 0.70 && t < 0.88) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 5.2 * clampedDt);
        } else if (this.comboHasFinisher && t >= 1.14 && t < 1.40) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 5.4 * clampedDt);
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);

        if ((t >= 0.46 && t < 0.68) || (t >= 0.90 && t < 1.12)) {
          this.position.x += fwdX * 4.4 * clampedDt;
          this.position.z += fwdZ * 4.4 * clampedDt;
        } else if (this.comboHasFinisher && t >= 1.44 && t < 1.64) {
          this.position.x += fwdX * 5.2 * clampedDt;
          this.position.z += fwdZ * 5.2 * clampedDt;
        }

        if (!this.event1Fired && t >= 0.46) {
          this.event1Fired = true;
          sound.playSwordSwing(false);
        }

        if (t >= 0.70 && !this.comboHit2IdAssigned) {
          this.comboHit2IdAssigned = true;
          this.activeHitbox.hitId = ++this.hitIdCounter;
        }
        if (!this.event2Fired && t >= 0.90) {
          this.event2Fired = true;
          sound.playSwordSwing(false);
        }

        if (this.comboHasFinisher && t >= 1.14 && !this.comboHit3IdAssigned) {
          this.comboHit3IdAssigned = true;
          this.activeHitbox.hitId = ++this.hitIdCounter;
        }
        if (this.comboHasFinisher && !this.event3Fired && t >= 1.44) {
          this.event3Fired = true;
          sound.playSwordSwing(true);
          this.swordTipAnchor.getWorldPosition(this.swordWorldPos);
          onParticle?.(this.swordWorldPos.clone(), 0xff6214, 16, 6.2);
        }

        const hit1 = t >= 0.49 && t <= 0.68;
        const hit2 = t >= 0.93 && t <= 1.12;
        const hit3 = this.comboHasFinisher && t >= 1.48 && t <= 1.64;

        this.activeHitbox.active = hit1 || hit2 || hit3;
        if (hit1) {
          useSwordWorldHitbox = true;
          emitSwordEmbers = true;
          this.activeHitbox.radius = 1.45;
          this.activeHitbox.damage = 24;
          this.activeHitbox.staminaDamage = 28;
          this.activeHitbox.knockback = 5.5;
          this.activeHitbox.isShockwave = false;
        } else if (hit2) {
          useSwordWorldHitbox = true;
          emitSwordEmbers = true;
          this.activeHitbox.radius = 1.5;
          this.activeHitbox.damage = 26;
          this.activeHitbox.staminaDamage = 30;
          this.activeHitbox.knockback = 6.0;
          this.activeHitbox.isShockwave = false;
        } else if (hit3) {
          useSwordWorldHitbox = true;
          emitSwordEmbers = true;
          this.activeHitbox.radius = 1.65;
          this.activeHitbox.damage = 34;
          this.activeHitbox.staminaDamage = 40;
          this.activeHitbox.knockback = 8.0;
          this.activeHitbox.isShockwave = false;
        }

        if (!this.comboHasFinisher && t >= 1.16) {
          this.enterRecover(0.72 * recoverScale);
        } else if (this.comboHasFinisher && t >= 1.70) {
          this.enterRecover(0.72 * recoverScale);
        }
        break;
      }

      case 'guard_break_kick': {
        // Windup 0.00..0.36s -> swift front kick 0.36..0.52s (hitbox active 0.38..0.50s)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.30) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 5.2 * clampedDt);
        }
        if (t >= 0.36 && t <= 0.50) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 2.4 * clampedDt;
          this.position.z += fwdZ * 2.4 * clampedDt;
        }

        if (!this.event1Fired && t >= 0.36) {
          this.event1Fired = true;
          sound.playSwordSwing(false);
        }

        const hitActive = t >= 0.38 && t <= 0.50;
        this.activeHitbox.active = hitActive;
        if (hitActive) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.activeHitbox.origin.set(
            this.position.x + fwdX * 1.7,
            0.9,
            this.position.z + fwdZ * 1.7
          );
          this.activeHitbox.radius = 1.3;
          this.activeHitbox.damage = 14;
          this.activeHitbox.staminaDamage = 78;
          this.activeHitbox.knockback = 8.0;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 0.54) {
          this.kickCooldown = this.phase === 2 ? 1.8 : 2.5;
          this.enterRecover(0.55 * recoverScale);
        }
        break;
      }

      case 'flame_grab_lunge': {
        // Telegraph 0.00..0.68s (glowing orange left palm + flame particles, NO hitbox)
        // Lunge 0.68..0.92s (hitbox active 0.72..0.90s at ~1.9 ahead)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.54) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 4.8 * clampedDt);
        }

        if (t < 0.68) {
          this.trailTimer += clampedDt;
          if (this.trailTimer >= 0.08) {
            this.trailTimer = 0;
            this.grabGlowMesh.getWorldPosition(this.grabWorldPos);
            onParticle?.(this.grabWorldPos.clone(), 0xff8c1a, 3, 2.2);
          }
        } else if (t < 0.88) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 14.5 * clampedDt;
          this.position.z += fwdZ * 14.5 * clampedDt;
        }

        if (!this.event1Fired && t >= 0.68) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        const hitActive = t >= 0.72 && t <= 0.90;
        this.activeHitbox.active = hitActive;
        if (hitActive) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.activeHitbox.origin.set(
            this.position.x + fwdX * 1.9,
            1.1,
            this.position.z + fwdZ * 1.9
          );
          this.activeHitbox.radius = 1.45;
          this.activeHitbox.damage = 44;
          this.activeHitbox.staminaDamage = 55;
          this.activeHitbox.knockback = 10.0;
          this.activeHitbox.isShockwave = false;

          if (!this.event2Fired) {
            this.event2Fired = true;
            onParticle?.(this.activeHitbox.origin.clone(), 0xff5500, 24, 7.2);
          }
        }

        if (t >= 0.94) {
          this.grabCooldown = this.phase === 2 ? 3.2 : 4.8;
          this.enterRecover(0.95 * recoverScale);
        }
        break;
      }

      case 'recover': {
        this.activeHitbox.active = false;
        this.stateTimer += clampedDt;
        // Gwyn stays menacingly squared up during recovery
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.0 * clampedDt);
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.14 : 0.28;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;
    this.updateVisuals(clampedDt);
    this.group.updateMatrixWorld(true);

    if (useSwordWorldHitbox && this.activeHitbox.active) {
      this.swordTipAnchor.getWorldPosition(this.swordWorldPos);
      this.activeHitbox.origin.copy(this.swordWorldPos);
    }

    if (emitSwordEmbers) {
      this.trailTimer += clampedDt;
      if (this.trailTimer >= 0.032) {
        this.trailTimer = 0;
        this.swordTipAnchor.getWorldPosition(this.swordWorldPos);
        onParticle?.(this.swordWorldPos.clone(), 0xff7b1c, 3, 3.6);
      }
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
      this.grabGlowMesh.visible = false;
      this.grabHaloMesh.visible = false;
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

    if (dist >= 7.0 && dist <= 15.0 && angleDiff < 1.25 && this.leapCooldown <= 0) {
      chosen = 'opening_leap';
    } else if (dist < 3.4 && this.kickCooldown <= 0 && Math.random() < (this.phase === 2 ? 0.32 : 0.26)) {
      chosen = 'guard_break_kick';
    } else if (
      dist >= 2.8 &&
      dist <= 6.2 &&
      angleDiff < 1.0 &&
      this.grabCooldown <= 0 &&
      Math.random() < (this.phase === 2 ? 0.34 : 0.25)
    ) {
      chosen = 'flame_grab_lunge';
    } else if (dist <= 4.4) {
      chosen = 'fast_combo';
    } else if (dist < 7.0 && this.grabCooldown <= 0 && angleDiff < 0.9 && Math.random() < 0.35) {
      chosen = 'flame_grab_lunge';
    }

    if (chosen) {
      if (chosen === this.lastAttack && this.repeatCount >= 2 && chosen !== 'fast_combo') {
        chosen = 'fast_combo';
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

  private startAttack(kind: AttackKind): void {
    this.state = kind;
    this.stateTimer = 0;
    this.comboHasFinisher = this.phase === 2 || Math.random() < 0.6;
    this.comboHit2IdAssigned = false;
    this.comboHit3IdAssigned = false;
    this.event1Fired = false;
    this.event2Fired = false;
    this.event3Fired = false;
    this.trailTimer = 0;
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
    this.shockwaveMesh.scale.set(0.35, 0.35, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMat.opacity = 0.94;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveActive) return;
    this.shockwaveTimer += dt;
    const p = Math.min(1, this.shockwaveTimer / this.shockwaveDuration);
    const eased = 1 - Math.pow(1 - p, 2);
    const radiusScale = 0.35 + eased * (this.shockwaveMaxRadius - 0.35);
    this.shockwaveMesh.scale.set(radiusScale, radiusScale, 1);
    this.shockwaveMat.opacity = (1 - p) * 0.94;
    if (p >= 1) {
      this.shockwaveActive = false;
      this.shockwaveMesh.visible = false;
    }
  }

  private setBodyEmissive(colorHex: number, intensity: number): void {
    for (const mat of this.bodyMaterials) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity;
    }
  }

  private updateVisuals(dt: number): void {
    const nowSec = performance.now() * 0.001;

    // Hit flash & Phase 2 cinder heat
    if (this.hitFlashTimer > 0) {
      this.setBodyEmissive(0xffaa66, 0.85);
    } else if (this.phase === 2) {
      this.setBodyEmissive(0x4d1404, 0.25 + Math.sin(nowSec * 8.0) * 0.1);
    } else {
      this.setBodyEmissive(0x000000, 0);
    }

    this.eyeMat.emissiveIntensity = this.phase === 2 ? 4.4 : 2.2;
    this.capeEmberMat.emissiveIntensity =
      (this.phase === 2 ? 2.4 : 1.2) + Math.sin(nowSec * 9.0) * 0.35;
    this.swordBladeMat.emissiveIntensity =
      (this.phase === 2 ? 1.85 : 0.95) + Math.sin(nowSec * 14.0) * 0.25;

    // Flicker Great Lord Greatsword flames (hotter & larger in Phase 2)
    const phaseFlameBoost = this.phase === 2 ? 1.38 : 1.0;
    for (let i = 0; i < this.flameMeshes.length; i++) {
      const fMesh = this.flameMeshes[i];
      const fMat = this.flameMaterials[i];
      const flicker = Math.sin(nowSec * (17 + i * 3.7) + i * 1.4);
      const scaleJitter = (1.0 + flicker * 0.24) * phaseFlameBoost;
      fMesh.scale.y = (0.2 + (i % 2) * 0.08) * scaleJitter;
      fMesh.scale.x = (0.16 + (i === 1 ? 0.07 : 0.02)) * (1.0 + flicker * 0.15) * phaseFlameBoost;
      fMesh.rotation.z = flicker * 0.35;
      fMat.opacity = Math.min(0.95, (this.phase === 2 ? 0.78 : 0.56) + flicker * 0.16);
    }

    // Default tragic poised king stance
    let bodyY = 0;
    let torsoRotX = 0.12;
    let torsoRotY = 0;
    let capeRotX = 0.12 + Math.sin(nowSec * 3.5) * 0.04;
    let leftLegRot = 0;
    let rightLegRot = 0;
    let leftArmRotX = -0.22;
    let leftArmRotY = 0;
    let leftArmRotZ = 0.16;
    let rightArmRotX = -0.38;
    let rightArmRotY = 0;
    let rightArmRotZ = -0.12;
    let swordRotX = 0.18;
    let swordRotY = 0;
    let swordRotZ = 0;
    let glintOpacity = 0;
    let glintScale = 0.9;
    let grabGlowOpacity = this.phase === 2 ? 0.14 : 0;
    let grabGlowScale = 0.75;

    const t = this.stateTimer;

    if (this.state === 'opening_wait') {
      torsoRotX = 0.16;
      rightArmRotX = -0.45;
      swordRotX = 0.12;
      glintOpacity = 0.35;
    } else if (this.state === 'chase') {
      const stride = Math.sin(this.walkCycle);
      leftLegRot = stride * 0.52;
      rightLegRot = -stride * 0.52;
      bodyY = Math.abs(stride) * 0.06;
      torsoRotX = 0.18 + Math.abs(stride) * 0.05;
      torsoRotY = stride * 0.09;
      capeRotX = 0.38 + Math.abs(stride) * 0.16;
      leftArmRotX = -0.26 - stride * 0.32;
      rightArmRotX = -0.42 + stride * 0.16;
      swordRotX = 0.22;
    } else if (this.state === 'opening_leap') {
      if (t < 0.32) {
        const p = t / 0.32;
        bodyY = -0.36 * p;
        torsoRotX = THREE.MathUtils.lerp(0.14, 0.44, p);
        leftLegRot = -0.46 * p;
        rightLegRot = -0.46 * p;
        rightArmRotX = THREE.MathUtils.lerp(-0.38, -2.1, p);
        leftArmRotX = THREE.MathUtils.lerp(-0.22, -1.1, p);
        swordRotX = THREE.MathUtils.lerp(0.18, -0.15, p);
        capeRotX = 0.42 * p;
        glintOpacity = 0.45 + p * 0.5;
        glintScale = 1.0 + p * 0.5;
      } else if (t < 0.76) {
        const p = (t - 0.32) / 0.44;
        bodyY = 0;
        torsoRotX = THREE.MathUtils.lerp(-0.22, 0.24, p);
        leftLegRot = 0.48;
        rightLegRot = -0.32;
        rightArmRotX = THREE.MathUtils.lerp(-2.75, -2.92, p);
        leftArmRotX = -1.45;
        swordRotX = -0.22;
        capeRotX = 0.85;
        glintOpacity = 0.85 + Math.sin(p * Math.PI * 4) * 0.15;
        glintScale = 1.3;
      } else {
        const p = Math.min(1, (t - 0.76) / 0.1);
        bodyY = -0.18 * (1 - p * 0.35);
        torsoRotX = 0.56;
        leftLegRot = -0.25;
        rightLegRot = -0.25;
        rightArmRotX = THREE.MathUtils.lerp(-2.85, -0.34, p);
        leftArmRotX = -0.5;
        swordRotX = THREE.MathUtils.lerp(-0.22, 0.64, p);
        capeRotX = 0.35;
        glintOpacity = (1 - p) * 0.6;
      }
    } else if (this.state === 'fast_combo') {
      if (t < 0.46) {
        // Slash 1 windup: pull greatsword back right
        const p = t / 0.46;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotY = THREE.MathUtils.lerp(0, -0.95, ease);
        torsoRotX = 0.18;
        rightArmRotX = THREE.MathUtils.lerp(-0.38, -1.38, ease);
        rightArmRotY = THREE.MathUtils.lerp(0, -1.15, ease);
        swordRotZ = 1.35 * ease;
        glintOpacity = Math.sin(p * Math.PI) * 0.85;
      } else if (t < 0.70) {
        // Slash 1 horizontal sweep (right-to-left)
        const p = (t - 0.46) / 0.24;
        torsoRotY = THREE.MathUtils.lerp(-0.95, 1.05, p);
        torsoRotX = 0.22;
        rightArmRotX = -1.42;
        rightArmRotY = THREE.MathUtils.lerp(-1.15, 1.45, p);
        swordRotZ = 1.38;
        capeRotX = 0.42;
        glintOpacity = 0.7;
      } else if (t < 0.90) {
        // Slash 2 coil on left side
        const p = (t - 0.70) / 0.20;
        torsoRotY = THREE.MathUtils.lerp(1.05, 1.18, p);
        torsoRotX = 0.2;
        rightArmRotX = -1.42;
        rightArmRotY = THREE.MathUtils.lerp(1.45, 1.62, p);
        swordRotZ = THREE.MathUtils.lerp(1.38, -1.35, p);
        glintOpacity = 0.5;
      } else if (t < 1.14) {
        // Slash 2 reverse sweep (left-to-right)
        const p = (t - 0.90) / 0.24;
        torsoRotY = THREE.MathUtils.lerp(1.18, -1.0, p);
        torsoRotX = 0.24;
        rightArmRotX = -1.44;
        rightArmRotY = THREE.MathUtils.lerp(1.62, -1.25, p);
        swordRotZ = -1.38;
        capeRotX = 0.46;
        glintOpacity = 0.75;
      } else if (this.comboHasFinisher && t < 1.44) {
        // Finisher raise overhead
        const p = (t - 1.14) / 0.30;
        torsoRotY = THREE.MathUtils.lerp(-1.0, 0, p);
        torsoRotX = THREE.MathUtils.lerp(0.24, -0.24, p);
        rightArmRotX = THREE.MathUtils.lerp(-1.44, -2.84, p);
        rightArmRotY = THREE.MathUtils.lerp(-1.25, 0, p);
        swordRotZ = THREE.MathUtils.lerp(-1.38, 0, p);
        swordRotX = THREE.MathUtils.lerp(0.18, -0.22, p);
        glintOpacity = Math.sin(p * Math.PI) * 0.95;
        glintScale = 1.0 + p * 0.6;
      } else if (this.comboHasFinisher && t < 1.66) {
        // Finisher heavy flaming cleave
        const p = (t - 1.44) / 0.22;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(-0.24, 0.54, ease);
        rightArmRotX = THREE.MathUtils.lerp(-2.84, -0.34, ease);
        swordRotX = THREE.MathUtils.lerp(-0.22, 0.56, ease);
        capeRotX = 0.52;
        glintOpacity = 0.85;
      } else {
        torsoRotX = 0.48;
        rightArmRotX = -0.34;
        swordRotX = 0.52;
      }
    } else if (this.state === 'guard_break_kick') {
      if (t < 0.36) {
        // Chamber right leg back
        const p = t / 0.36;
        torsoRotX = THREE.MathUtils.lerp(0.12, -0.14, p);
        rightLegRot = THREE.MathUtils.lerp(0, 0.65, p);
        leftArmRotX = -0.45;
        rightArmRotX = -0.55;
      } else if (t < 0.52) {
        // Swift front kick!
        const p = (t - 0.36) / 0.16;
        const snap = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(-0.14, -0.24, snap);
        rightLegRot = THREE.MathUtils.lerp(0.65, -1.45, snap);
        leftLegRot = 0.2;
        leftArmRotX = 0.3;
        rightArmRotX = -0.25;
      } else {
        torsoRotX = 0.08;
        rightLegRot = -0.4;
      }
    } else if (this.state === 'flame_grab_lunge') {
      if (t < 0.68) {
        // Telegraph: pull blazing left palm back
        const p = t / 0.68;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotY = THREE.MathUtils.lerp(0, 0.65, ease);
        torsoRotX = THREE.MathUtils.lerp(0.12, 0.28, ease);
        leftArmRotX = THREE.MathUtils.lerp(-0.22, 0.65, ease);
        leftArmRotY = THREE.MathUtils.lerp(0, 0.45, ease);
        leftArmRotZ = THREE.MathUtils.lerp(0.16, 0.42, ease);
        rightArmRotX = THREE.MathUtils.lerp(-0.38, 0.15, ease);
        swordRotX = 0.4;
        grabGlowOpacity = 0.25 + p * 0.72;
        grabGlowScale = 0.8 + p * 0.75;
      } else if (t < 0.92) {
        // Dart forward thrusting flaming left palm!
        const p = (t - 0.68) / 0.24;
        const thrust = Math.min(1, p * 1.8);
        torsoRotY = THREE.MathUtils.lerp(0.65, -0.42, thrust);
        torsoRotX = 0.38;
        leftArmRotX = THREE.MathUtils.lerp(0.65, -1.58, thrust);
        leftArmRotY = THREE.MathUtils.lerp(0.45, -0.22, thrust);
        leftArmRotZ = 0.08;
        rightArmRotX = 0.22;
        capeRotX = 0.85;
        grabGlowOpacity = 0.95;
        grabGlowScale = 1.65;
      } else {
        torsoRotX = 0.34;
        leftArmRotX = -1.45;
        grabGlowOpacity = 0.35;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      torsoRotX = THREE.MathUtils.lerp(0.32, 0.12, p);
      rightArmRotX = THREE.MathUtils.lerp(-0.52, -0.38, p);
      swordRotX = THREE.MathUtils.lerp(0.42, 0.18, p);
    }

    const isAttacking =
      this.state === 'opening_leap' ||
      this.state === 'fast_combo' ||
      this.state === 'guard_break_kick' ||
      this.state === 'flame_grab_lunge';

    // Fast blend during attacks so swordTipAnchor world pos stays tightly synced with hitboxes
    const blend = isAttacking ? Math.min(1, dt * 34) : Math.min(1, dt * 14);

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, torsoRotX, blend);
    this.torsoGroup.rotation.y = THREE.MathUtils.lerp(this.torsoGroup.rotation.y, torsoRotY, blend);
    this.capePivot.rotation.x = THREE.MathUtils.lerp(this.capePivot.rotation.x, capeRotX, blend);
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
    this.swordPivot.rotation.set(
      THREE.MathUtils.lerp(this.swordPivot.rotation.x, swordRotX, blend),
      THREE.MathUtils.lerp(this.swordPivot.rotation.y, swordRotY, blend),
      THREE.MathUtils.lerp(this.swordPivot.rotation.z, swordRotZ, blend)
    );

    this.emberGlintMesh.visible = glintOpacity > 0.02;
    this.emberGlintMat.opacity = glintOpacity;
    this.emberGlintMesh.scale.setScalar(glintScale);

    this.grabGlowMesh.visible = grabGlowOpacity > 0.02;
    this.grabGlowMat.opacity = grabGlowOpacity;
    this.grabGlowMesh.scale.setScalar(grabGlowScale);
    this.grabGlowMesh.rotation.y = nowSec * 6.0;

    this.grabHaloMesh.visible = grabGlowOpacity > 0.15;
    this.grabHaloMat.opacity = grabGlowOpacity * 0.72;
    this.grabHaloMesh.scale.setScalar(grabGlowScale * 1.15);
    this.grabHaloMesh.rotation.z = -nowSec * 4.5;
  }

  private animateDead(): void {
    this.position.y = Math.max(0, this.position.y - 8 * 0.016);
    const p = Math.min(1, this.stateTimer / 1.4);
    const eased = 1 - Math.pow(1 - p, 2);

    // Lord of Cinder collapses to his knees then falls onto the ash
    this.bodyPivot.rotation.x = eased * (Math.PI * 0.46);
    this.bodyPivot.rotation.z = eased * -0.18;
    this.bodyPivot.position.y = eased * 0.32;
    this.leftArmPivot.rotation.set(-0.4, 0, 0.55 * eased);
    this.rightArmPivot.rotation.set(-0.4, 0, -0.55 * eased);
    this.eyeMat.emissiveIntensity = Math.max(0, 2.2 * (1 - p));
    this.capeEmberMat.emissiveIntensity = Math.max(0, 1.2 * (1 - p));
    this.swordBladeMat.emissiveIntensity = Math.max(0, 0.9 * (1 - p));
    for (const fMat of this.flameMaterials) {
      fMat.opacity = Math.max(0, 0.6 * (1 - p));
    }
    this.setBodyEmissive(0x000000, 0);
  }
}
