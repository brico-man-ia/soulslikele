import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossHealthBar, BossTarget, IBoss } from '../types';

type GargoyleId = 'gargoyle_1' | 'gargoyle_2';

type GargoyleState =
  | 'idle'
  | 'swoop_in'
  | 'chase'
  | 'halberd_thrust'
  | 'spin_sweep'
  | 'aerial_dive'
  | 'fire_breath'
  | 'recover'
  | 'dead';

type Gargoyle1Attack = 'halberd_thrust' | 'spin_sweep' | 'aerial_dive';
type Gargoyle2Attack = 'fire_breath' | 'halberd_thrust';

interface GargoylePalette {
  stoneColor: number;
  trimColor: number;
  darkStoneColor: number;
  wingMembraneColor: number;
  eyeColor: number;
  eyeEmissive: number;
  weaponMetalColor: number;
  glintColor: number;
}

interface GargoyleRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  jawGroup: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  halberdPivot: THREE.Group;
  leftWingPivot: THREE.Group;
  rightWingPivot: THREE.Group;
  tailSegments: THREE.Group[];
  halberdTipMesh: THREE.Mesh;
  emberGlintMesh: THREE.Mesh;
  emberGlintMat: THREE.MeshBasicMaterial;
  mouthGlowMesh: THREE.Mesh;
  mouthGlowMat: THREE.MeshBasicMaterial;
  fireConeGroup: THREE.Group;
  fireConeMeshes: THREE.Mesh[];
  fireConeMat: THREE.MeshBasicMaterial;
  skinMaterials: THREE.MeshStandardMaterial[];
  eyeMat: THREE.MeshStandardMaterial;
  weaponEmberMat: THREE.MeshStandardMaterial;
  allMaterials: THREE.Material[];
  allGeometries: THREE.BufferGeometry[];
}

interface GargoyleUnit {
  id: GargoyleId;
  maxHp: number;
  hp: number;
  scale: number;
  radius: number;
  spawned: boolean;
  isAlive: boolean;
  state: GargoyleState;
  stateTimer: number;
  recoverDuration: number;
  chaseMinTimer: number;
  rotationY: number;
  walkCycle: number;
  hitFlashTimer: number;
  diveCooldown: number;
  lastAttack1: Gargoyle1Attack | null;
  repeatCount1: number;
  nextAttack2: Gargoyle2Attack;
  event1Fired: boolean;
  event2Fired: boolean;
  fireHitRefreshTimer: number;
  particleEmitTimer: number;
  swoopStartPos: THREE.Vector3;
  swoopTargetPos: THREE.Vector3;
  diveStartPos: THREE.Vector3;
  diveTargetPos: THREE.Vector3;
  spinBaseRotation: number;
  breathSweepAngle: number;
  activeHitbox: AttackHitbox;
  rig: GargoyleRig;
}

interface ShockwaveFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  timer: number;
  duration: number;
  maxRadius: number;
}

const G1_MAX_HP = 520;
const G2_MAX_HP = 360;
const PHASE2_G1_HP_THRESHOLD = 260;

const G1_PALETTE: GargoylePalette = {
  stoneColor: 0x6f6b61,
  trimColor: 0x8a7248,
  darkStoneColor: 0x45423c,
  wingMembraneColor: 0x524d45,
  eyeColor: 0xffc838,
  eyeEmissive: 0xff8800,
  weaponMetalColor: 0x7e6d4f,
  glintColor: 0xff9922,
};

const G2_PALETTE: GargoylePalette = {
  stoneColor: 0x453f3c,
  trimColor: 0x664938,
  darkStoneColor: 0x262221,
  wingMembraneColor: 0x352c29,
  eyeColor: 0xff6e22,
  eyeEmissive: 0xff3300,
  weaponMetalColor: 0x54443b,
  glintColor: 0xff5511,
};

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

export class BellGargoyles implements IBoss {
  public readonly id = 'bell_gargoyles' as const;
  public readonly name = 'Gárgolas de la Campana';
  public readonly arenaTheme = 'rooftop' as const;
  public readonly group: THREE.Group;
  public readonly maxHp = G1_MAX_HP + G2_MAX_HP;

  public hp = G1_MAX_HP + G2_MAX_HP;
  public phase: 1 | 2 = 1;
  public isDead = false;

  private phase2Triggered = false;
  private hitIdCounter = 1;
  private g1: GargoyleUnit;
  private g2: GargoyleUnit;
  private shockwave: ShockwaveFX;

  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpMouthPos = new THREE.Vector3();
  private readonly tmpParticlePos = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();

    const rig1 = this.buildGargoyleRig(G1_PALETTE, 1.0);
    const rig2 = this.buildGargoyleRig(G2_PALETTE, 0.91);

    this.g1 = this.createUnit('gargoyle_1', G1_MAX_HP, 1.0, rig1);
    this.g2 = this.createUnit('gargoyle_2', G2_MAX_HP, 0.91, rig2);

    this.group.add(this.g1.rig.root);
    this.group.add(this.g2.rig.root);

    // World-space shockwave ring mesh for aerial dive slam
    const shockGeo = new THREE.RingGeometry(0.6, 1.0, 32);
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xffaa44,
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

    this.shockwave = {
      mesh: shockMesh,
      mat: shockMat,
      active: false,
      timer: 0,
      duration: 0.48,
      maxRadius: 3.4,
    };

    scene.add(this.group);
    this.reset();
  }

  private createUnit(
    id: GargoyleId,
    maxHp: number,
    scale: number,
    rig: GargoyleRig
  ): GargoyleUnit {
    return {
      id,
      maxHp,
      hp: maxHp,
      scale,
      radius: 1.15,
      spawned: id === 'gargoyle_1',
      isAlive: true,
      state: 'chase',
      stateTimer: 0,
      recoverDuration: 0.75,
      chaseMinTimer: 0.4,
      rotationY: 0,
      walkCycle: 0,
      hitFlashTimer: 0,
      diveCooldown: 4.5,
      lastAttack1: null,
      repeatCount1: 0,
      nextAttack2: 'fire_breath',
      event1Fired: false,
      event2Fired: false,
      fireHitRefreshTimer: 0,
      particleEmitTimer: 0,
      swoopStartPos: new THREE.Vector3(),
      swoopTargetPos: new THREE.Vector3(),
      diveStartPos: new THREE.Vector3(),
      diveTargetPos: new THREE.Vector3(),
      spinBaseRotation: 0,
      breathSweepAngle: 0,
      activeHitbox: {
        active: false,
        origin: new THREE.Vector3(),
        radius: 1.35,
        damage: 26,
        staminaDamage: 28,
        knockback: 6.5,
        isShockwave: false,
        hitId: 0,
      },
      rig,
    };
  }

  private buildGargoyleRig(palette: GargoylePalette, scale: number): GargoyleRig {
    const allGeometries: THREE.BufferGeometry[] = [];
    const allMaterials: THREE.Material[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      allGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      allMaterials.push(m);
      return m;
    };

    const stoneMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: palette.stoneColor,
        roughness: 0.86,
        metalness: 0.12,
      })
    );
    const darkStoneMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: palette.darkStoneColor,
        roughness: 0.9,
        metalness: 0.1,
      })
    );
    const trimMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: palette.trimColor,
        roughness: 0.52,
        metalness: 0.58,
      })
    );
    const wingMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: palette.wingMembraneColor,
        roughness: 0.88,
        metalness: 0.08,
        side: THREE.DoubleSide,
      })
    );
    const weaponShaftMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b3129,
        roughness: 0.72,
        metalness: 0.35,
      })
    );
    const weaponEmberMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: palette.weaponMetalColor,
        emissive: palette.glintColor,
        emissiveIntensity: 0.15,
        roughness: 0.42,
        metalness: 0.75,
      })
    );
    const eyeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: palette.eyeColor,
        emissive: palette.eyeEmissive,
        emissiveIntensity: 2.3,
        roughness: 0.2,
      })
    );

    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    bodyPivot.scale.setScalar(scale);
    root.add(bodyPivot);

    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 1.48, 0);
    bodyPivot.add(torsoGroup);

    // Muscular stone torso + chest + hunched shoulders
    const pelvis = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.46, 0)), darkStoneMat);
    pelvis.position.set(0, -0.15, 0);
    pelvis.scale.set(1.05, 0.82, 0.9);
    pelvis.castShadow = true;
    torsoGroup.add(pelvis);

    const chest = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.64, 0)), stoneMat);
    chest.position.set(0, 0.42, 0.08);
    chest.scale.set(1.22, 1.12, 0.96);
    chest.castShadow = true;
    chest.receiveShadow = true;
    torsoGroup.add(chest);

    // Ribbed bronze-stone breastplate ridge
    const sternum = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.78, 0.24)), trimMat);
    sternum.position.set(0, 0.42, 0.56);
    sternum.castShadow = true;
    torsoGroup.add(sternum);

    // Hunched shoulder pauldrons
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.35, 0)), stoneMat);
      shoulder.position.set(side * 0.72, 0.78, 0.04);
      shoulder.scale.set(1.1, 0.9, 1.0);
      shoulder.castShadow = true;
      torsoGroup.add(shoulder);

      const shoulderSpike = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.11, 0.42, 5)), trimMat);
      shoulderSpike.position.set(side * 0.88, 1.02, -0.02);
      shoulderSpike.rotation.z = -side * 0.45;
      shoulderSpike.castShadow = true;
      torsoGroup.add(shoulderSpike);
    }

    // Head & horned gargoyle face
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.08, 0.26);
    torsoGroup.add(headGroup);

    const skull = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.38, 0)), stoneMat);
    skull.scale.set(0.95, 1.0, 1.15);
    skull.castShadow = true;
    headGroup.add(skull);

    const snout = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.34, 0.22, 0.42)), darkStoneMat);
    snout.position.set(0, -0.04, 0.34);
    snout.castShadow = true;
    headGroup.add(snout);

    // Articulated lower jaw (opens for roar & fire breath)
    const jawGroup = new THREE.Group();
    jawGroup.position.set(0, -0.14, 0.16);
    headGroup.add(jawGroup);

    const jawMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.12, 0.36)), darkStoneMat);
    jawMesh.position.set(0, -0.04, 0.18);
    jawGroup.add(jawMesh);

    // Glowing yellow/orange eyes
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.068, 0)), eyeMat);
      eye.position.set(side * 0.16, 0.08, 0.34);
      eye.scale.set(1.2, 0.75, 0.8);
      headGroup.add(eye);

      // Swept curved stone horns
      const hornLower = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.09, 0.46, 5)), trimMat);
      hornLower.position.set(side * 0.24, 0.32, -0.06);
      hornLower.rotation.set(-0.55, 0, -side * 0.42);
      hornLower.castShadow = true;
      headGroup.add(hornLower);

      const hornTip = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.055, 0.34, 5)), trimMat);
      hornTip.position.set(side * 0.38, 0.56, -0.24);
      hornTip.rotation.set(-0.95, 0, -side * 0.18);
      hornTip.castShadow = true;
      headGroup.add(hornTip);

      // Bat-like stone ears
      const ear = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.08, 0.32, 4)), stoneMat);
      ear.position.set(side * 0.32, 0.1, 0.02);
      ear.rotation.set(-0.2, 0, -side * 1.15);
      headGroup.add(ear);
    }

    // Mouth ember glow sphere (brightens during fire breath windup/active)
    const mouthGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff6611,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const mouthGlowMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.22, 8, 6)), mouthGlowMat);
    mouthGlowMesh.position.set(0, -0.1, 0.45);
    mouthGlowMesh.visible = false;
    headGroup.add(mouthGlowMesh);

    // Visual Fire Breath Cone attached to headGroup (aims along +Z from mouth)
    const fireConeGroup = new THREE.Group();
    fireConeGroup.position.set(0, -0.1, 0.48);
    fireConeGroup.visible = false;
    headGroup.add(fireConeGroup);

    const fireConeMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff5a14,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );

    const fireConeMeshes: THREE.Mesh[] = [];
    const coneSpecs = [
      { radius: 1.05, length: 4.5, offsetZ: 2.25, scaleXZ: 1.0 },
      { radius: 0.65, length: 3.6, offsetZ: 1.8, scaleXZ: 0.85 },
    ];
    for (const spec of coneSpecs) {
      const coneGeo = trackGeo(new THREE.ConeGeometry(spec.radius, spec.length, 10, 1, true));
      // Orient cone tip at mouth (z=0), expanding toward +Z
      coneGeo.rotateX(-Math.PI / 2);
      const coneMesh = new THREE.Mesh(coneGeo, fireConeMat);
      coneMesh.position.set(0, -0.18, spec.offsetZ);
      coneMesh.scale.set(spec.scaleXZ, spec.scaleXZ * 0.72, 1);
      fireConeGroup.add(coneMesh);
      fireConeMeshes.push(coneMesh);
    }

    // Large bat-like stone wings on back
    const leftWingPivot = new THREE.Group();
    leftWingPivot.position.set(-0.38, 0.76, -0.26);
    torsoGroup.add(leftWingPivot);

    const rightWingPivot = new THREE.Group();
    rightWingPivot.position.set(0.38, 0.76, -0.26);
    torsoGroup.add(rightWingPivot);

    const buildWing = (pivot: THREE.Group, side: number): void => {
      const upperArm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.08, 1.35, 6)), darkStoneMat);
      upperArm.rotation.z = side * -1.12;
      upperArm.position.set(side * 0.62, 0.35, -0.1);
      upperArm.castShadow = true;
      pivot.add(upperArm);

      const forearm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.045, 0.06, 1.45, 6)), darkStoneMat);
      forearm.rotation.z = side * -1.55;
      forearm.position.set(side * 1.68, 0.45, -0.18);
      forearm.castShadow = true;
      pivot.add(forearm);

      const wingTipSpike = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.07, 0.38, 4)), trimMat);
      wingTipSpike.rotation.z = side * -1.3;
      wingTipSpike.position.set(side * 2.45, 0.42, -0.18);
      pivot.add(wingTipSpike);

      // Low-poly jagged wing membrane panels
      const memInner = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.15, 1.15, 0.04)), wingMat);
      memInner.position.set(side * 0.78, -0.05, -0.14);
      memInner.rotation.z = side * 0.18;
      memInner.castShadow = true;
      pivot.add(memInner);

      const memOuter = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.85, 1.35, 4)), wingMat);
      memOuter.position.set(side * 1.72, -0.14, -0.18);
      memOuter.rotation.set(0, 0, side * -1.52);
      memOuter.scale.set(1.0, 1.0, 0.12);
      memOuter.castShadow = true;
      pivot.add(memOuter);
    };
    buildWing(leftWingPivot, -1);
    buildWing(rightWingPivot, 1);

    // Bronze-tipped articulated tail
    const tailSegments: THREE.Group[] = [];
    let tailParent: THREE.Group = torsoGroup;
    for (let i = 0; i < 4; i++) {
      const segPivot = new THREE.Group();
      if (i === 0) {
        segPivot.position.set(0, -0.16, -0.4);
      } else {
        segPivot.position.set(0, -0.05, -0.42);
      }
      const radiusTop = Math.max(0.045, 0.12 - i * 0.02);
      const segMesh = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(radiusTop * 0.85, radiusTop, 0.46, 6)),
        i === 3 ? trimMat : darkStoneMat
      );
      segMesh.rotation.x = Math.PI / 2 - 0.15;
      segMesh.position.set(0, -0.03, -0.21);
      segMesh.castShadow = true;
      segPivot.add(segMesh);

      if (i === 3) {
        // Bronze spear-spade tail tip
        const tailTip = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.14, 0.36, 4)), trimMat);
        tailTip.rotation.x = -Math.PI / 2;
        tailTip.position.set(0, -0.06, -0.52);
        tailTip.scale.set(1.2, 1.0, 0.45);
        segPivot.add(tailTip);
      }

      tailParent.add(segPivot);
      tailSegments.push(segPivot);
      tailParent = segPivot;
    }

    // Arms
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.76, 0.72, 0.06);
    torsoGroup.add(leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.76, 0.72, 0.06);
    torsoGroup.add(rightArmPivot);

    const buildArm = (pivot: THREE.Group): void => {
      const upper = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.13, 0.72, 6)), stoneMat);
      upper.position.set(0, -0.34, 0);
      upper.castShadow = true;
      pivot.add(upper);

      const forearm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.13, 0.11, 0.74, 6)), darkStoneMat);
      forearm.position.set(0, -0.92, 0.18);
      forearm.rotation.x = -0.45;
      forearm.castShadow = true;
      pivot.add(forearm);

      const fist = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.15, 0)), trimMat);
      fist.position.set(0, -1.24, 0.35);
      fist.castShadow = true;
      pivot.add(fist);
    };
    buildArm(leftArmPivot);
    buildArm(rightArmPivot);

    // Gargoyle Halberd in right hand
    const halberdPivot = new THREE.Group();
    halberdPivot.position.set(0, -1.24, 0.36);
    rightArmPivot.add(halberdPivot);

    // Long shaft extending along +Z (forward in hand space)
    const shaft = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.048, 0.055, 3.6, 7)), weaponShaftMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, 0, 1.45);
    shaft.castShadow = true;
    halberdPivot.add(shaft);

    // Pommel spike
    const pommel = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.09, 0.28, 5)), trimMat);
    pommel.rotation.x = -Math.PI / 2;
    pommel.position.set(0, 0, -0.42);
    halberdPivot.add(pommel);

    // Bronze collar at blade mount
    const collar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.24, 6)), trimMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0, 2.82);
    halberdPivot.add(collar);

    // Crescent axe blade
    const axeBlade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.82, 0.56)), weaponEmberMat);
    axeBlade.position.set(0, -0.34, 3.04);
    axeBlade.rotation.x = 0.18;
    axeBlade.castShadow = true;
    halberdPivot.add(axeBlade);

    // Back fluke / hook opposite blade
    const backHook = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.09, 0.38, 4)), trimMat);
    backHook.position.set(0, 0.22, 2.98);
    halberdPivot.add(backHook);

    // Spear tip at end of halberd
    const spearTip = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.11, 0.72, 4)), weaponEmberMat);
    spearTip.rotation.x = Math.PI / 2;
    spearTip.position.set(0, 0, 3.55);
    spearTip.castShadow = true;
    halberdPivot.add(spearTip);

    // Invisible/small tip locator & telegraph ember glint at halberd blade tip
    const emberGlintMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: palette.glintColor,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const emberGlintMesh = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.58, 1)), emberGlintMat);
    emberGlintMesh.position.set(0, -0.1, 3.35);
    emberGlintMesh.visible = false;
    halberdPivot.add(emberGlintMesh);

    const halberdTipMesh = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.05, 4, 4)),
      trackMat(new THREE.MeshBasicMaterial({ visible: false }))
    );
    halberdTipMesh.position.set(0, -0.1, 3.38);
    halberdPivot.add(halberdTipMesh);

    // Legs (digitigrade gargoyle stance)
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.36, 1.32, 0);
    bodyPivot.add(leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.36, 1.32, 0);
    bodyPivot.add(rightLegPivot);

    const buildLeg = (pivot: THREE.Group): void => {
      const thigh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.16, 0.68, 6)), stoneMat);
      thigh.position.set(0, -0.32, 0.08);
      thigh.rotation.x = -0.25;
      thigh.castShadow = true;
      pivot.add(thigh);

      const shin = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.12, 0.68, 6)), darkStoneMat);
      shin.position.set(0, -0.88, -0.02);
      shin.rotation.x = 0.25;
      shin.castShadow = true;
      pivot.add(shin);

      const foot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.14, 0.42)), trimMat);
      foot.position.set(0, -1.24, 0.12);
      foot.castShadow = true;
      pivot.add(foot);
    };
    buildLeg(leftLegPivot);
    buildLeg(rightLegPivot);

    return {
      root,
      bodyPivot,
      torsoGroup,
      headGroup,
      jawGroup,
      leftLegPivot,
      rightLegPivot,
      leftArmPivot,
      rightArmPivot,
      halberdPivot,
      leftWingPivot,
      rightWingPivot,
      tailSegments,
      halberdTipMesh,
      emberGlintMesh,
      emberGlintMat,
      mouthGlowMesh,
      mouthGlowMat,
      fireConeGroup,
      fireConeMeshes,
      fireConeMat,
      skinMaterials: [stoneMat, darkStoneMat],
      eyeMat,
      weaponEmberMat,
      allMaterials,
      allGeometries,
    };
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.phase = 1;
    this.isDead = false;
    this.phase2Triggered = false;

    this.resetUnit(this.g1, true, new THREE.Vector3(0, 0, -9), 0);
    this.resetUnit(this.g2, false, new THREE.Vector3(0, 14, -15), 0);

    this.shockwave.active = false;
    this.shockwave.mesh.visible = false;
    this.shockwave.mat.opacity = 0;

    this.group.updateMatrixWorld(true);
  }

  private resetUnit(
    g: GargoyleUnit,
    spawned: boolean,
    pos: THREE.Vector3,
    rotY: number
  ): void {
    g.hp = g.maxHp;
    g.spawned = spawned;
    g.isAlive = true;
    g.state = spawned ? 'chase' : 'idle';
    g.stateTimer = 0;
    g.recoverDuration = 0.72;
    g.chaseMinTimer = 0.42;
    g.rotationY = rotY;
    g.walkCycle = 0;
    g.hitFlashTimer = 0;
    g.diveCooldown = 4.0;
    g.lastAttack1 = null;
    g.repeatCount1 = 0;
    g.nextAttack2 = 'fire_breath';
    g.event1Fired = false;
    g.event2Fired = false;
    g.fireHitRefreshTimer = 0;
    g.particleEmitTimer = 0;
    g.breathSweepAngle = 0;

    g.activeHitbox.active = false;
    g.activeHitbox.hitId = 0;
    g.activeHitbox.isShockwave = false;

    g.rig.root.visible = spawned;
    g.rig.root.position.copy(pos);
    g.rig.root.rotation.set(0, rotY, 0);
    g.rig.bodyPivot.position.set(0, 0, 0);
    g.rig.bodyPivot.rotation.set(0, 0, 0);
    g.rig.torsoGroup.rotation.set(0, 0, 0);
    g.rig.headGroup.rotation.set(0, 0, 0);
    g.rig.jawGroup.rotation.set(0, 0, 0);
    g.rig.leftArmPivot.rotation.set(0, 0, 0);
    g.rig.rightArmPivot.rotation.set(0, 0, 0);
    g.rig.halberdPivot.rotation.set(0, 0, 0);
    g.rig.leftLegPivot.rotation.set(0, 0, 0);
    g.rig.rightLegPivot.rotation.set(0, 0, 0);

    g.rig.emberGlintMesh.visible = false;
    g.rig.emberGlintMat.opacity = 0;
    g.rig.mouthGlowMesh.visible = false;
    g.rig.mouthGlowMat.opacity = 0;
    g.rig.fireConeGroup.visible = false;
    g.rig.eyeMat.emissiveIntensity = 2.3;
    g.rig.weaponEmberMat.emissiveIntensity = 0.15;
    this.setUnitSkinEmissive(g, 0x000000, 0);
  }

  public getTargets(): BossTarget[] {
    const targets: BossTarget[] = [];
    for (const g of [this.g1, this.g2]) {
      if (g.spawned && g.isAlive) {
        targets.push({
          id: g.id,
          position: g.rig.root.position.clone(),
          radius: g.radius,
          lockOnPoint: new THREE.Vector3(
            g.rig.root.position.x,
            g.rig.root.position.y + 2.0,
            g.rig.root.position.z
          ),
          isAlive: true,
        });
      }
    }
    return targets;
  }

  public getHealthBars(): BossHealthBar[] {
    const bars: BossHealthBar[] = [];
    if (this.g1.spawned && this.g1.isAlive) {
      bars.push({
        id: 'gargoyle_1',
        name: 'Gárgola de la Campana',
        hp: this.g1.hp,
        maxHp: this.g1.maxHp,
      });
    }
    if (this.g2.spawned && this.g2.isAlive) {
      bars.push({
        id: 'gargoyle_2',
        name: 'Gárgola de la Campana II',
        hp: this.g2.hp,
        maxHp: this.g2.maxHp,
        enraged: true,
      });
    }
    return bars;
  }

  public getActiveHitboxes(): AttackHitbox[] {
    const hitboxes: AttackHitbox[] = [];
    for (const g of [this.g1, this.g2]) {
      if (g.spawned && g.isAlive && g.activeHitbox.active) {
        hitboxes.push(g.activeHitbox);
      }
    }
    return hitboxes;
  }

  public resolveArenaCollision(resolveCircle: (pos: THREE.Vector3, radius: number) => void): void {
    // Gently separate the two gargoyles when both are grounded/active
    if (this.g1.spawned && this.g1.isAlive && this.g2.spawned && this.g2.isAlive) {
      const p1 = this.g1.rig.root.position;
      const p2 = this.g2.rig.root.position;
      if (p1.y < 2.5 && p2.y < 2.5) {
        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        const dist = Math.hypot(dx, dz);
        const minDist = this.g1.radius + this.g2.radius + 0.25;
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

    for (const g of [this.g1, this.g2]) {
      if (g.spawned && g.isAlive) {
        resolveCircle(g.rig.root.position, g.radius);
      }
    }
  }

  public takeDamage(amount: number, isHeavy: boolean, targetId?: string): boolean {
    if (this.isDead) return false;

    let target: GargoyleUnit | null = null;
    if (targetId === 'gargoyle_2' && this.g2.spawned && this.g2.isAlive) {
      target = this.g2;
    } else if (targetId === 'gargoyle_1' && this.g1.isAlive) {
      target = this.g1;
    } else if (this.g1.isAlive) {
      target = this.g1;
    } else if (this.g2.spawned && this.g2.isAlive) {
      target = this.g2;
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
      target.rig.emberGlintMesh.visible = false;
      target.rig.mouthGlowMesh.visible = false;
      target.rig.fireConeGroup.visible = false;
    }

    this.hp = Math.max(0, this.g1.hp) + Math.max(0, this.g2.hp);
    this.isDead = !this.g1.isAlive && !this.g2.isAlive;
    return this.isDead;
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

    // Phase 2 trigger: Gargoyle #2 swoops down when Gargoyle #1 reaches <= 220 HP
    if (!this.phase2Triggered && this.g1.hp <= PHASE2_G1_HP_THRESHOLD) {
      this.triggerPhase2(playerPos, sound);
    }

    this.updateGargoyle1(clampedDt, playerPos, sound, onShockwave, onParticle);
    this.updateGargoyle2(clampedDt, playerPos, sound, onParticle);

    this.group.updateMatrixWorld(true);
  }

  private triggerPhase2(playerPos: THREE.Vector3, sound: SoundEngine): void {
    this.phase2Triggered = true;
    this.phase = 2;
    sound.playBossRoar();

    const g = this.g2;
    g.spawned = true;
    g.state = 'swoop_in';
    g.stateTimer = 0;
    g.activeHitbox.active = false;

    // Land at a fair standoff distance (~8.5 units) from player, opposite/angled from G1
    const g1Pos = this.g1.rig.root.position;
    const awayAngle = Math.atan2(playerPos.x - g1Pos.x, playerPos.z - g1Pos.z) + 0.65;
    const landX = THREE.MathUtils.clamp(playerPos.x + Math.sin(awayAngle) * 8.5, -13, 13);
    const landZ = THREE.MathUtils.clamp(playerPos.z + Math.cos(awayAngle) * 8.5, -13, 13);

    g.swoopTargetPos.set(landX, 0, landZ);
    g.swoopStartPos.set(landX + Math.sin(awayAngle) * 7, 14, landZ + Math.cos(awayAngle) * 7);
    g.rig.root.position.copy(g.swoopStartPos);
    g.rotationY = Math.atan2(playerPos.x - landX, playerPos.z - landZ);
    g.rig.root.rotation.y = g.rotationY;
    g.rig.root.visible = true;
  }

  private updateGargoyle1(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const g = this.g1;
    if (g.hitFlashTimer > 0) g.hitFlashTimer = Math.max(0, g.hitFlashTimer - dt);

    if (!g.isAlive || g.state === 'dead') {
      g.activeHitbox.active = false;
      g.stateTimer += dt;
      this.animateDead(g);
      return;
    }

    if (g.diveCooldown > 0) {
      g.diveCooldown = Math.max(0, g.diveCooldown - dt);
    }

    const pos = g.rig.root.position;
    const dx = playerPos.x - pos.x;
    const dz = playerPos.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - g.rotationY));

    switch (g.state) {
      case 'idle': {
        g.activeHitbox.active = false;
        g.state = 'chase';
        g.stateTimer = 0;
        break;
      }

      case 'chase': {
        g.activeHitbox.active = false;
        g.stateTimer += dt;
        g.chaseMinTimer = Math.max(0, g.chaseMinTimer - dt);

        g.rotationY = rotateToward(g.rotationY, angleToPlayer, 3.2 * dt);

        if (dist > 3.1) {
          const speed = this.phase === 2 ? 4.3 : 3.9;
          pos.x += Math.sin(g.rotationY) * speed * dt;
          pos.z += Math.cos(g.rotationY) * speed * dt;
          g.walkCycle += dt * 5.8;
        }

        if (g.chaseMinTimer <= 0) {
          this.selectGargoyle1Attack(dist, angleDiff);
        }
        break;
      }

      case 'halberd_thrust': {
        g.stateTimer += dt;
        const t = g.stateTimer;

        // Windup 0..0.55s (no hitbox)
        if (t < 0.44) {
          g.rotationY = rotateToward(g.rotationY, angleToPlayer, 3.4 * dt);
        }

        // Fast forward lunge & thrust 0.55..0.78s
        if (t >= 0.55 && t <= 0.78) {
          if (!g.event1Fired) {
            g.event1Fired = true;
            sound.playSwordSwing(false);
          }
          const lungeSpeed = 12.5;
          pos.x += Math.sin(g.rotationY) * lungeSpeed * dt;
          pos.z += Math.cos(g.rotationY) * lungeSpeed * dt;
        }

        g.rig.root.rotation.y = g.rotationY;
        this.applyUnitVisuals(g, dt);

        // Hitbox strictly during thrust extension 0.58..0.76s
        const active = t >= 0.58 && t <= 0.76;
        g.activeHitbox.active = active;
        if (active) {
          g.rig.root.updateMatrixWorld(true);
          g.rig.halberdTipMesh.getWorldPosition(this.tmpWorldPos);
          g.activeHitbox.origin.set(this.tmpWorldPos.x, 1.0, this.tmpWorldPos.z);
          g.activeHitbox.radius = 1.35;
          g.activeHitbox.damage = 26;
          g.activeHitbox.staminaDamage = 28;
          g.activeHitbox.knockback = 6.5;
          g.activeHitbox.isShockwave = false;
        }

        if (t >= 0.90) {
          this.enterRecover(g, this.phase === 2 ? 0.68 : 0.78);
        }
        return;
      }

      case 'spin_sweep': {
        g.stateTimer += dt;
        const t = g.stateTimer;

        // Windup 0..0.62s (crouches & coils, no hitbox)
        if (t < 0.45) {
          g.rotationY = rotateToward(g.rotationY, angleToPlayer, 2.8 * dt);
          g.spinBaseRotation = g.rotationY;
        }

        // Fast 360° spin 0.62..0.96s
        if (t >= 0.62 && t <= 0.96) {
          if (!g.event1Fired) {
            g.event1Fired = true;
            sound.playSwordSwing(true);
          }
          const spinP = (t - 0.62) / 0.34;
          g.rotationY = normalizeAngle(g.spinBaseRotation + spinP * Math.PI * 2);
        }

        g.rig.root.rotation.y = g.rotationY;
        this.applyUnitVisuals(g, dt);

        // Hitbox strictly during spin 0.66..0.94s
        const active = t >= 0.66 && t <= 0.94;
        g.activeHitbox.active = active;
        if (active) {
          g.rig.root.updateMatrixWorld(true);
          g.rig.halberdTipMesh.getWorldPosition(this.tmpWorldPos);
          g.activeHitbox.origin.set(this.tmpWorldPos.x, 1.0, this.tmpWorldPos.z);
          g.activeHitbox.radius = 1.45;
          g.activeHitbox.damage = 28;
          g.activeHitbox.staminaDamage = 32;
          g.activeHitbox.knockback = 7.5;
          g.activeHitbox.isShockwave = false;
        }

        if (t >= 1.06) {
          this.enterRecover(g, this.phase === 2 ? 0.74 : 0.84);
        }
        return;
      }

      case 'aerial_dive': {
        g.stateTimer += dt;
        const t = g.stateTimer;

        // Leap up 0..0.40s -> y = 4.0, slight tracking
        if (t < 0.40) {
          const p = t / 0.40;
          pos.y = Math.sin(p * Math.PI * 0.5) * 4.0;
          g.rotationY = rotateToward(g.rotationY, angleToPlayer, 3.6 * dt);
          g.diveStartPos.set(pos.x, 4.0, pos.z);
          const diveDist = THREE.MathUtils.clamp(dist - 1.1, 2.0, 9.5);
          g.diveTargetPos.set(
            pos.x + Math.sin(g.rotationY) * diveDist,
            0,
            pos.z + Math.cos(g.rotationY) * diveDist
          );
        } else if (t < 0.82) {
          // Dive forward toward player 0.40..0.82s
          const p = (t - 0.40) / 0.42;
          const easeXZ = p;
          const easeY = p * p;
          pos.x = THREE.MathUtils.lerp(g.diveStartPos.x, g.diveTargetPos.x, easeXZ);
          pos.z = THREE.MathUtils.lerp(g.diveStartPos.z, g.diveTargetPos.z, easeXZ);
          pos.y = THREE.MathUtils.lerp(4.0, 0, easeY);
        } else {
          pos.y = 0;
        }

        const fwdX = Math.sin(g.rotationY);
        const fwdZ = Math.cos(g.rotationY);
        const slamX = pos.x + fwdX * 1.45;
        const slamZ = pos.z + fwdZ * 1.45;

        if (!g.event1Fired && t >= 0.82) {
          g.event1Fired = true;
          pos.y = 0;
          sound.playBossSlam();
          const impactPos = new THREE.Vector3(slamX, 0.1, slamZ);
          this.spawnShockwave(impactPos, 3.1, 0.44);
          onShockwave?.(impactPos.clone(), 2.6, 0.85);
          onParticle?.(impactPos.clone(), 0xc4b08a, 14, 5.5);
        }

        // Hitbox strictly on landing slam 0.80..0.95s
        const active = t >= 0.80 && t <= 0.95;
        g.activeHitbox.active = active;
        if (active) {
          g.activeHitbox.origin.set(slamX, 0.7, slamZ);
          g.activeHitbox.radius = 2.2;
          g.activeHitbox.damage = 34;
          g.activeHitbox.staminaDamage = 38;
          g.activeHitbox.knockback = 8.5;
          g.activeHitbox.isShockwave = true;
        }

        if (t >= 1.05) {
          pos.y = 0;
          g.diveCooldown = 5.5;
          this.enterRecover(g, 0.85);
        }
        break;
      }

      case 'recover': {
        g.activeHitbox.active = false;
        g.stateTimer += dt;
        if (g.stateTimer >= g.recoverDuration) {
          g.state = 'chase';
          g.stateTimer = 0;
          g.chaseMinTimer = this.phase === 2 ? 0.35 : 0.45;
        }
        break;
      }
    }

    g.rig.root.rotation.y = g.rotationY;
    this.applyUnitVisuals(g, dt);
  }

  private updateGargoyle2(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const g = this.g2;
    if (!g.spawned) return;
    if (g.hitFlashTimer > 0) g.hitFlashTimer = Math.max(0, g.hitFlashTimer - dt);

    if (!g.isAlive || g.state === 'dead') {
      g.activeHitbox.active = false;
      g.rig.fireConeGroup.visible = false;
      g.rig.mouthGlowMesh.visible = false;
      g.stateTimer += dt;
      this.animateDead(g);
      return;
    }

    const pos = g.rig.root.position;
    const dx = playerPos.x - pos.x;
    const dz = playerPos.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);

    switch (g.state) {
      case 'idle': {
        g.activeHitbox.active = false;
        g.state = 'chase';
        g.stateTimer = 0;
        break;
      }

      case 'swoop_in': {
        g.activeHitbox.active = false;
        g.stateTimer += dt;
        const p = Math.min(1, g.stateTimer / 1.1);
        const ease = 1 - Math.pow(1 - p, 2);
        pos.x = THREE.MathUtils.lerp(g.swoopStartPos.x, g.swoopTargetPos.x, ease);
        pos.z = THREE.MathUtils.lerp(g.swoopStartPos.z, g.swoopTargetPos.z, ease);
        pos.y = THREE.MathUtils.lerp(g.swoopStartPos.y, 0, p * p);
        g.rotationY = rotateToward(g.rotationY, angleToPlayer, 4.0 * dt);

        if (p >= 1) {
          pos.y = 0;
          sound.playBossSlam();
          onParticle?.(new THREE.Vector3(pos.x, 0.2, pos.z), 0x8a7d6d, 10, 4.0);
          g.state = 'chase';
          g.stateTimer = 0;
          g.chaseMinTimer = 0.65;
        }
        break;
      }

      case 'chase': {
        g.activeHitbox.active = false;
        g.rig.fireConeGroup.visible = false;
        g.rig.mouthGlowMesh.visible = false;
        g.stateTimer += dt;
        g.chaseMinTimer = Math.max(0, g.chaseMinTimer - dt);

        g.rotationY = rotateToward(g.rotationY, angleToPlayer, 3.0 * dt);

        // Stay slightly further back (~6-10 units) to support fairly
        const fwdX = Math.sin(g.rotationY);
        const fwdZ = Math.cos(g.rotationY);
        const strafeX = Math.cos(g.rotationY);
        const strafeZ = -Math.sin(g.rotationY);

        if (dist > 9.5) {
          pos.x += fwdX * 3.6 * dt;
          pos.z += fwdZ * 3.6 * dt;
          g.walkCycle += dt * 4.8;
        } else if (dist < 5.5) {
          // Backpedal & circle slightly to maintain midrange spacing
          pos.x += (-fwdX * 2.1 + strafeX * 1.4) * dt;
          pos.z += (-fwdZ * 2.1 + strafeZ * 1.4) * dt;
          g.walkCycle += dt * 4.0;
        } else {
          // Gentle circling at optimal range
          pos.x += strafeX * 1.6 * dt;
          pos.z += strafeZ * 1.6 * dt;
          g.walkCycle += dt * 3.2;
        }

        // Fair duo pacing: avoid starting an attack during the exact active moment of G1's thrust/dive
        const g1Busy =
          this.g1.isAlive &&
          (this.g1.state === 'halberd_thrust' ||
            this.g1.state === 'spin_sweep' ||
            this.g1.state === 'aerial_dive') &&
          this.g1.stateTimer >= 0.45 &&
          this.g1.stateTimer <= 0.95;

        if (g.chaseMinTimer <= 0 && !g1Busy) {
          if (g.nextAttack2 === 'fire_breath' && dist <= 10.8) {
            this.startAttack(g, 'fire_breath');
            g.nextAttack2 = 'halberd_thrust';
          } else if (dist <= 7.8) {
            this.startAttack(g, 'halberd_thrust');
            g.nextAttack2 = 'fire_breath';
          } else if (dist <= 10.8) {
            this.startAttack(g, 'fire_breath');
            g.nextAttack2 = 'halberd_thrust';
          }
        }
        break;
      }

      case 'fire_breath': {
        g.stateTimer += dt;
        const t = g.stateTimer;

        // Windup 0..0.65s: inhales, mouth glows bright orange, NO hitbox
        if (t < 0.65) {
          if (t < 0.5) {
            g.rotationY = rotateToward(g.rotationY, angleToPlayer, 3.0 * dt);
          }
          g.breathSweepAngle = 0;
          g.activeHitbox.active = false;
          g.rig.fireConeGroup.visible = false;
        } else if (t <= 1.85) {
          // Active sweeping fire breath 0.65..1.85s (left-to-right sweep)
          if (!g.event1Fired) {
            g.event1Fired = true;
            sound.playBossRoar();
          }
          const sweepP = (t - 0.65) / 1.2;
          g.breathSweepAngle = THREE.MathUtils.lerp(-0.55, 0.55, sweepP);
          g.rig.fireConeGroup.visible = true;

          // Refresh hitId every 0.45s so standing in fire hurts repeatedly
          g.fireHitRefreshTimer += dt;
          if (g.fireHitRefreshTimer >= 0.45) {
            g.fireHitRefreshTimer -= 0.45;
            g.activeHitbox.hitId = ++this.hitIdCounter;
          }

          const aimYaw = g.rotationY + g.breathSweepAngle;
          const aimX = Math.sin(aimYaw);
          const aimZ = Math.cos(aimYaw);

          g.activeHitbox.active = true;
          g.activeHitbox.origin.set(pos.x + aimX * 3.8, 0.9, pos.z + aimZ * 3.8);
          g.activeHitbox.radius = 1.9;
          g.activeHitbox.damage = 18;
          g.activeHitbox.staminaDamage = 20;
          g.activeHitbox.knockback = 4.0;
          g.activeHitbox.isShockwave = false;

          // Emit fire particles along breath cone
          g.particleEmitTimer += dt;
          if (onParticle && g.particleEmitTimer >= 0.055) {
            g.particleEmitTimer = 0;
            g.rig.root.updateMatrixWorld(true);
            g.rig.mouthGlowMesh.getWorldPosition(this.tmpMouthPos);
            this.tmpForward.set(aimX, -0.18, aimZ).normalize();
            const burstDist = 1.4 + Math.random() * 2.8;
            this.tmpParticlePos
              .copy(this.tmpMouthPos)
              .addScaledVector(this.tmpForward, burstDist);
            this.tmpParticlePos.y = Math.max(0.25, this.tmpParticlePos.y);
            onParticle(this.tmpParticlePos.clone(), 0xff5511, 4, 4.2);
          }
        } else {
          g.activeHitbox.active = false;
          g.rig.fireConeGroup.visible = false;
          g.breathSweepAngle = 0;
        }

        if (t >= 1.95) {
          g.activeHitbox.active = false;
          g.rig.fireConeGroup.visible = false;
          this.enterRecover(g, 0.95);
        }
        break;
      }

      case 'halberd_thrust': {
        g.stateTimer += dt;
        const t = g.stateTimer;

        if (t < 0.44) {
          g.rotationY = rotateToward(g.rotationY, angleToPlayer, 3.2 * dt);
        }

        if (t >= 0.55 && t <= 0.78) {
          if (!g.event1Fired) {
            g.event1Fired = true;
            sound.playSwordSwing(false);
          }
          const lungeSpeed = 11.5;
          pos.x += Math.sin(g.rotationY) * lungeSpeed * dt;
          pos.z += Math.cos(g.rotationY) * lungeSpeed * dt;
        }

        g.rig.root.rotation.y = g.rotationY;
        this.applyUnitVisuals(g, dt);

        const active = t >= 0.58 && t <= 0.76;
        g.activeHitbox.active = active;
        if (active) {
          g.rig.root.updateMatrixWorld(true);
          g.rig.halberdTipMesh.getWorldPosition(this.tmpWorldPos);
          g.activeHitbox.origin.set(this.tmpWorldPos.x, 1.0, this.tmpWorldPos.z);
          g.activeHitbox.radius = 1.35;
          g.activeHitbox.damage = 24;
          g.activeHitbox.staminaDamage = 26;
          g.activeHitbox.knockback = 6.0;
          g.activeHitbox.isShockwave = false;
        }

        if (t >= 0.90) {
          this.enterRecover(g, 0.88);
        }
        return;
      }

      case 'recover': {
        g.activeHitbox.active = false;
        g.rig.fireConeGroup.visible = false;
        g.stateTimer += dt;
        if (g.stateTimer >= g.recoverDuration) {
          g.state = 'chase';
          g.stateTimer = 0;
          g.chaseMinTimer = 0.65;
        }
        break;
      }
    }

    g.rig.root.rotation.y = g.rotationY;
    this.applyUnitVisuals(g, dt);
  }

  private selectGargoyle1Attack(dist: number, angleDiff: number): void {
    const g = this.g1;
    let chosen: Gargoyle1Attack | null = null;

    if (dist >= 5.2 && dist <= 11.5 && g.diveCooldown <= 0 && Math.random() < 0.55) {
      chosen = 'aerial_dive';
    } else if (dist <= 5.6) {
      const roll = Math.random();
      if (roll < 0.44) {
        chosen = 'halberd_thrust';
      } else if (roll < 0.84) {
        chosen = 'spin_sweep';
      } else if (g.diveCooldown <= 0) {
        chosen = 'aerial_dive';
      } else {
        chosen = 'spin_sweep';
      }

      if (chosen === g.lastAttack1 && g.repeatCount1 >= 2) {
        chosen = chosen === 'halberd_thrust' ? 'spin_sweep' : 'halberd_thrust';
      }
    } else if (dist < 7.0 && angleDiff < 1.0) {
      chosen = 'halberd_thrust';
    }

    if (chosen) {
      if (chosen === g.lastAttack1) {
        g.repeatCount1 += 1;
      } else {
        g.lastAttack1 = chosen;
        g.repeatCount1 = 1;
      }
      this.startAttack(g, chosen);
    }
  }

  private startAttack(g: GargoyleUnit, state: GargoyleState): void {
    g.state = state;
    g.stateTimer = 0;
    g.event1Fired = false;
    g.event2Fired = false;
    g.fireHitRefreshTimer = 0;
    g.particleEmitTimer = 0;
    g.breathSweepAngle = 0;
    g.activeHitbox.active = false;
    g.activeHitbox.isShockwave = false;
    g.activeHitbox.hitId = ++this.hitIdCounter;
    g.spinBaseRotation = g.rotationY;
  }

  private enterRecover(g: GargoyleUnit, duration: number): void {
    g.state = 'recover';
    g.stateTimer = 0;
    g.recoverDuration = duration;
    g.activeHitbox.active = false;
    g.activeHitbox.isShockwave = false;
    g.rig.fireConeGroup.visible = false;
    g.rig.mouthGlowMesh.visible = false;
  }

  private applyUnitVisuals(g: GargoyleUnit, dt: number): void {
    const rig = g.rig;

    // Hit flash
    if (g.hitFlashTimer > 0) {
      const flash = g.hitFlashTimer / 0.18;
      this.setUnitSkinEmissive(g, 0xaa3311, Math.min(0.85, flash * 0.9));
    } else {
      this.setUnitSkinEmissive(g, 0x000000, 0);
    }

    const t = g.stateTimer;
    let torsoRotX = 0.14;
    let torsoRotY = 0;
    let headRotX = 0;
    let headRotY = 0;
    let jawRotX = 0;
    let leftArmX = -0.35;
    let leftArmY = 0;
    let leftArmZ = 0.22;
    let rightArmX = -0.55;
    let rightArmY = 0;
    let rightArmZ = -0.18;
    let halberdX = 0.22;
    let halberdZ = 0;
    let leftLegX = 0;
    let rightLegX = 0;
    let wingFlap = Math.sin(performance.now() * 0.003 + (g.id === 'gargoyle_2' ? 1.5 : 0)) * 0.08;
    let glintOpacity = 0;
    let glintScale = 1.0;
    let mouthGlowOpacity = 0;

    if (g.state === 'chase') {
      const stride = Math.sin(g.walkCycle);
      leftLegX = stride * 0.42;
      rightLegX = -stride * 0.42;
      torsoRotX = 0.18 + Math.abs(stride) * 0.05;
      torsoRotY = stride * 0.08;
      leftArmX = -0.35 - stride * 0.22;
      rightArmX = -0.5 + stride * 0.15;
      wingFlap = 0.12 + Math.sin(g.walkCycle * 1.5) * 0.14;
    } else if (g.state === 'swoop_in') {
      wingFlap = 0.25 + Math.sin(t * 24) * 0.85;
      torsoRotX = 0.34;
      leftLegX = 0.45;
      rightLegX = 0.45;
      rightArmX = -0.9;
      halberdX = 0.4;
    } else if (g.state === 'halberd_thrust') {
      if (t < 0.55) {
        const p = t / 0.55;
        torsoRotY = THREE.MathUtils.lerp(0, -0.55, p);
        torsoRotX = THREE.MathUtils.lerp(0.14, 0.28, p);
        rightArmX = THREE.MathUtils.lerp(-0.55, 0.42, p);
        rightArmY = THREE.MathUtils.lerp(0, -0.35, p);
        halberdX = THREE.MathUtils.lerp(0.22, -0.2, p);
        glintOpacity = Math.sin(p * Math.PI) * 0.9;
        glintScale = 0.9 + p * 0.6;
      } else if (t <= 0.78) {
        const p = (t - 0.55) / 0.23;
        torsoRotY = THREE.MathUtils.lerp(-0.55, 0.25, p);
        torsoRotX = 0.36;
        rightArmX = THREE.MathUtils.lerp(0.42, -1.52, Math.min(1, p * 1.4));
        rightArmY = 0.12;
        halberdX = 0.06;
        leftArmX = 0.35;
        glintOpacity = 0.75 * (1 - p);
      } else {
        torsoRotX = 0.25;
        rightArmX = -1.2;
        halberdX = 0.15;
      }
    } else if (g.state === 'spin_sweep') {
      if (t < 0.62) {
        const p = t / 0.62;
        torsoRotX = THREE.MathUtils.lerp(0.14, 0.42, p);
        torsoRotY = THREE.MathUtils.lerp(0, -0.85, p);
        rightArmX = -1.15;
        rightArmY = THREE.MathUtils.lerp(0, -1.25, p);
        halberdZ = THREE.MathUtils.lerp(0, 1.35, p);
        leftLegX = -0.3;
        rightLegX = 0.3;
        glintOpacity = Math.sin(p * Math.PI) * 0.95;
        glintScale = 1.0 + p * 0.7;
      } else if (t <= 0.96) {
        torsoRotX = 0.26;
        torsoRotY = 0.45;
        rightArmX = -1.42;
        rightArmY = 0.35;
        halberdZ = 1.45;
        wingFlap = 0.45;
        glintOpacity = 0.55;
      } else {
        torsoRotX = 0.2;
        rightArmX = -0.7;
        halberdZ = 0.4;
      }
    } else if (g.state === 'aerial_dive') {
      if (t < 0.40) {
        wingFlap = 0.3 + Math.sin(t * 28) * 0.9;
        torsoRotX = -0.15;
        rightArmX = -2.1;
        halberdX = -0.25;
        glintOpacity = 0.75;
      } else if (t < 0.82) {
        wingFlap = 0.55;
        torsoRotX = 0.48;
        rightArmX = -1.35;
        halberdX = 0.32;
        glintOpacity = 0.9;
        glintScale = 1.35;
      } else {
        torsoRotX = 0.55;
        rightArmX = -0.4;
        halberdX = 0.68;
        wingFlap = 0.85;
      }
    } else if (g.state === 'fire_breath') {
      if (t < 0.65) {
        const p = t / 0.65;
        torsoRotX = THREE.MathUtils.lerp(0.14, -0.24, p);
        headRotX = THREE.MathUtils.lerp(0, -0.38, p);
        jawRotX = THREE.MathUtils.lerp(0, 0.48, p);
        wingFlap = THREE.MathUtils.lerp(0.1, 0.65, p);
        mouthGlowOpacity = p * 0.95;
      } else if (t <= 1.85) {
        torsoRotX = 0.24;
        headRotX = 0.22;
        headRotY = g.breathSweepAngle;
        jawRotX = 0.62;
        wingFlap = 0.4 + Math.sin(t * 14) * 0.18;
        mouthGlowOpacity = 0.85 + Math.sin(t * 30) * 0.15;

        // Flicker visual fire cone
        const flicker = 0.88 + Math.sin(t * 42) * 0.14;
        rig.fireConeMat.opacity = 0.55 + Math.sin(t * 36) * 0.16;
        for (let i = 0; i < rig.fireConeMeshes.length; i++) {
          const m = rig.fireConeMeshes[i];
          const baseScale = i === 0 ? 1.0 : 0.85;
          m.scale.set(baseScale * flicker, baseScale * 0.72 * flicker, 0.92 + Math.cos(t * 33 + i) * 0.1);
        }
      } else {
        torsoRotX = 0.18;
        jawRotX = 0.15;
        mouthGlowOpacity = 0;
      }
    } else if (g.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, g.recoverDuration));
      torsoRotX = THREE.MathUtils.lerp(0.32, 0.14, p);
      rightArmX = THREE.MathUtils.lerp(-0.9, -0.55, p);
    }

    const isAttacking =
      g.state === 'halberd_thrust' ||
      g.state === 'spin_sweep' ||
      g.state === 'aerial_dive' ||
      g.state === 'fire_breath';
    const blend = isAttacking ? Math.min(1, dt * 30) : Math.min(1, dt * 12);

    rig.torsoGroup.rotation.x = THREE.MathUtils.lerp(rig.torsoGroup.rotation.x, torsoRotX, blend);
    rig.torsoGroup.rotation.y = THREE.MathUtils.lerp(rig.torsoGroup.rotation.y, torsoRotY, blend);
    rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, headRotX, blend);
    rig.headGroup.rotation.y = THREE.MathUtils.lerp(rig.headGroup.rotation.y, headRotY, blend);
    rig.jawGroup.rotation.x = THREE.MathUtils.lerp(rig.jawGroup.rotation.x, jawRotX, blend);

    rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, leftLegX, blend);
    rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, rightLegX, blend);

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
    rig.halberdPivot.rotation.set(
      THREE.MathUtils.lerp(rig.halberdPivot.rotation.x, halberdX, blend),
      0,
      THREE.MathUtils.lerp(rig.halberdPivot.rotation.z, halberdZ, blend)
    );

    rig.leftWingPivot.rotation.y = -0.35 - wingFlap;
    rig.rightWingPivot.rotation.y = 0.35 + wingFlap;

    const tailTime = performance.now() * 0.003;
    for (let i = 0; i < rig.tailSegments.length; i++) {
      rig.tailSegments[i].rotation.y = Math.sin(tailTime - i * 0.7) * 0.16;
    }

    rig.emberGlintMesh.visible = glintOpacity > 0.02;
    rig.emberGlintMat.opacity = glintOpacity;
    rig.emberGlintMesh.scale.setScalar(glintScale);

    rig.mouthGlowMesh.visible = mouthGlowOpacity > 0.02;
    rig.mouthGlowMat.opacity = mouthGlowOpacity;
  }

  private animateDead(g: GargoyleUnit): void {
    const pos = g.rig.root.position;
    pos.y = Math.max(0, pos.y - 8 * 0.016);
    const p = Math.min(1, g.stateTimer / 1.35);
    const eased = 1 - Math.pow(1 - p, 2);

    g.rig.bodyPivot.rotation.x = eased * (Math.PI * 0.45);
    g.rig.bodyPivot.rotation.z = eased * 0.22;
    g.rig.bodyPivot.position.y = eased * 0.45;
    g.rig.leftArmPivot.rotation.set(-0.5, 0, 0.7 * eased);
    g.rig.rightArmPivot.rotation.set(-0.5, 0, -0.7 * eased);
    g.rig.eyeMat.emissiveIntensity = Math.max(0, 2.3 * (1 - p));
    g.rig.weaponEmberMat.emissiveIntensity = Math.max(0, 0.15 * (1 - p));
    this.setUnitSkinEmissive(g, 0x000000, 0);
  }

  private setUnitSkinEmissive(g: GargoyleUnit, color: number, intensity: number): void {
    for (const mat of g.rig.skinMaterials) {
      mat.emissive.setHex(color);
      mat.emissiveIntensity = intensity;
    }
  }

  private spawnShockwave(pos: THREE.Vector3, maxRadius: number, duration: number): void {
    this.shockwave.active = true;
    this.shockwave.timer = 0;
    this.shockwave.maxRadius = maxRadius;
    this.shockwave.duration = duration;
    this.shockwave.mesh.position.set(pos.x, 0.08, pos.z);
    this.shockwave.mesh.scale.set(0.4, 0.4, 1);
    this.shockwave.mesh.visible = true;
    this.shockwave.mat.opacity = 0.9;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwave.active) return;
    this.shockwave.timer += dt;
    const p = Math.min(1, this.shockwave.timer / this.shockwave.duration);
    const eased = 1 - Math.pow(1 - p, 2);
    const scale = 0.4 + eased * (this.shockwave.maxRadius - 0.4);
    this.shockwave.mesh.scale.set(scale, scale, 1);
    this.shockwave.mat.opacity = (1 - p) * 0.9;
    if (p >= 1) {
      this.shockwave.active = false;
      this.shockwave.mesh.visible = false;
    }
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.shockwave.mesh);

    this.shockwave.mesh.geometry.dispose();
    this.shockwave.mat.dispose();

    for (const g of [this.g1, this.g2]) {
      for (const geo of g.rig.allGeometries) {
        geo.dispose();
      }
      for (const mat of g.rig.allMaterials) {
        mat.dispose();
      }
    }
  }
}
