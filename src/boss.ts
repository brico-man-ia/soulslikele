import * as THREE from 'three';
import type { SoundEngine } from './audio';
import type { AttackHitbox, BossTarget, IBoss } from './types';

export type BossState =
  | 'idle'
  | 'chase'
  | 'overhead_smash'
  | 'wide_sweep'
  | 'combo_slam'
  | 'butt_slam'
  | 'recover'
  | 'dead';

type AttackKind = 'overhead_smash' | 'wide_sweep' | 'combo_slam' | 'butt_slam';

const CHASE_SPEED_P1 = 3.5;
const CHASE_SPEED_P2 = 4.1;
const TURN_SPEED_P1 = 2.4;
const TURN_SPEED_P2 = 2.95;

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

export class AsylumDemon implements IBoss {
  public readonly id = 'asylum_demon' as const;
  public readonly name = 'Demonio del Refugio';
  public readonly arenaTheme = 'asylum' as const;

  public group: THREE.Group;
  public position: THREE.Vector3;
  public rotationY = 0;
  public readonly radius = 1.85;

  public hp = 850;
  public readonly maxHp = 850;
  public phase: 1 | 2 = 1;
  public isDead = false;
  public state: BossState = 'idle';
  public activeHitbox: AttackHitbox;

  // Rig pivots
  private bodyPivot: THREE.Group;
  private torsoGroup: THREE.Group;
  private headGroup: THREE.Group;
  private leftLegPivot: THREE.Group;
  private rightLegPivot: THREE.Group;
  private leftArmPivot: THREE.Group;
  private rightArmPivot: THREE.Group;
  private hammerPivot: THREE.Group;
  private leftWingPivot: THREE.Group;
  private rightWingPivot: THREE.Group;
  private tailSegments: THREE.Group[] = [];

  // Visual FX meshes & materials
  private skinMaterials: THREE.MeshStandardMaterial[] = [];
  private eyeMat: THREE.MeshStandardMaterial;
  private emberGlintMesh: THREE.Mesh;
  private emberGlintMat: THREE.MeshBasicMaterial;
  private hammerEmberMat: THREE.MeshStandardMaterial;
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.55;
  private shockwaveMaxRadius = 4.8;

  // AI & state timers
  private stateTimer = 0;
  private recoverDuration = 0.85;
  private walkCycle = 0;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private buttSlamCooldown = 4.0;
  private chaseMinTimer = 0;
  private lastAttack: AttackKind | null = null;
  private repeatCount = 0;

  // Attack sub-event flags
  private comboHit2IdAssigned = false;
  private event1Fired = false;
  private event2Fired = false;
  private readonly hammerWorldPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.activeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 2.6,
      damage: 36,
      staminaDamage: 42,
      knockback: 7.5,
      hitId: 0,
    };

    // Materials
    const demonSkinMat = new THREE.MeshStandardMaterial({
      color: 0x3b4232,
      roughness: 0.85,
      metalness: 0.08,
    });
    const demonBellyMat = new THREE.MeshStandardMaterial({
      color: 0x4b513e,
      roughness: 0.88,
      metalness: 0.05,
    });
    const demonDarkMat = new THREE.MeshStandardMaterial({
      color: 0x262b21,
      roughness: 0.9,
      metalness: 0.06,
    });
    const hornMat = new THREE.MeshStandardMaterial({
      color: 0xc9bca0,
      roughness: 0.55,
      metalness: 0.1,
    });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x342624,
      roughness: 0.88,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const loinclothMat = new THREE.MeshStandardMaterial({
      color: 0x241d1a,
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x3b2618,
      roughness: 0.88,
      metalness: 0.05,
    });
    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x4b3b34,
      roughness: 0.55,
      metalness: 0.65,
    });

    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xffaa22,
      emissive: 0xff6600,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });

    this.hammerEmberMat = new THREE.MeshStandardMaterial({
      color: 0x553322,
      emissive: 0xff5500,
      emissiveIntensity: 0.25,
      roughness: 0.6,
    });

    this.skinMaterials.push(demonSkinMat, demonBellyMat, demonDarkMat);

    // Body pivot at ground/hips level
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 1.55, 0);
    this.bodyPivot.add(this.torsoGroup);

    // Bloated lower torso & huge protruding belly
    const pelvis = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 0), demonDarkMat);
    pelvis.scale.set(1.15, 0.72, 0.95);
    pelvis.position.set(0, 0.12, 0);
    pelvis.castShadow = true;
    pelvis.receiveShadow = true;
    this.torsoGroup.add(pelvis);

    const belly = new THREE.Mesh(new THREE.DodecahedronGeometry(1.38, 1), demonBellyMat);
    belly.scale.set(1.12, 0.96, 1.16);
    belly.position.set(0, 0.78, 0.36);
    belly.castShadow = true;
    belly.receiveShadow = true;
    this.torsoGroup.add(belly);

    // Hunched muscular chest & shoulders
    const chest = new THREE.Mesh(new THREE.DodecahedronGeometry(1.34, 1), demonSkinMat);
    chest.scale.set(1.26, 0.95, 1.02);
    chest.position.set(0, 1.72, 0.08);
    chest.castShadow = true;
    chest.receiveShadow = true;
    this.torsoGroup.add(chest);

    const humpBack = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 0), demonDarkMat);
    humpBack.scale.set(1.15, 0.9, 0.95);
    humpBack.position.set(0, 2.02, -0.45);
    humpBack.castShadow = true;
    this.torsoGroup.add(humpBack);

    // Tattered loincloth
    const loinFront = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.05, 0.14), loinclothMat);
    loinFront.position.set(0, -0.35, 0.85);
    loinFront.rotation.x = -0.15;
    loinFront.castShadow = true;
    this.torsoGroup.add(loinFront);

    const loinBack = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.1, 0.14), loinclothMat);
    loinBack.position.set(0, -0.38, -0.78);
    loinBack.rotation.x = 0.15;
    loinBack.castShadow = true;
    this.torsoGroup.add(loinBack);

    // Head with curved ivory horns & glowing eyes (total height ~5.2)
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 2.65, 0.62);
    this.torsoGroup.add(this.headGroup);

    const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.62, 0), demonSkinMat);
    skull.scale.set(1.05, 0.98, 1.15);
    skull.position.set(0, 0.36, 0.12);
    skull.castShadow = true;
    this.headGroup.add(skull);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.52), demonDarkMat);
    brow.position.set(0, 0.56, 0.52);
    brow.rotation.x = 0.18;
    brow.castShadow = true;
    this.headGroup.add(brow);

    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.28, 0.55), demonDarkMat);
    jaw.position.set(0, 0.10, 0.44);
    jaw.castShadow = true;
    this.headGroup.add(jaw);

    // Glowing amber-orange eyes
    const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), this.eyeMat);
    leftEye.position.set(0.22, 0.43, 0.68);
    this.headGroup.add(leftEye);

    const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), this.eyeMat);
    rightEye.position.set(-0.22, 0.43, 0.68);
    this.headGroup.add(rightEye);

    // Curved Ivory Horns (reaching ~5.25 units tall)
    const buildHorn = (side: number): void => {
      const hornGroup = new THREE.Group();
      hornGroup.position.set(side * 0.42, 0.62, 0.16);
      hornGroup.rotation.z = -side * 0.55;
      hornGroup.rotation.x = 0.2;

      const base = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.58, 7), hornMat);
      base.position.y = 0.26;
      base.castShadow = true;
      hornGroup.add(base);

      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.52, 6), hornMat);
      tip.position.set(-side * 0.14, 0.64, 0.12);
      tip.rotation.z = side * 0.58;
      tip.rotation.x = 0.28;
      tip.castShadow = true;
      hornGroup.add(tip);

      this.headGroup.add(hornGroup);
    };
    buildHorn(1);
    buildHorn(-1);

    // Small tattered leathery wings on back
    const buildWing = (side: number): THREE.Group => {
      const wingPivot = new THREE.Group();
      wingPivot.position.set(side * 0.65, 2.05, -0.78);
      wingPivot.rotation.y = -side * 0.35;

      const strut = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, 0.12), demonDarkMat);
      strut.position.set(side * 0.58, 0.25, -0.15);
      strut.rotation.z = side * 0.35;
      strut.castShadow = true;
      wingPivot.add(strut);

      const membrane = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.92, 0.04), wingMat);
      membrane.position.set(side * 0.68, -0.15, -0.22);
      membrane.rotation.z = side * 0.25;
      membrane.castShadow = true;
      wingPivot.add(membrane);

      const wingTip = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.65, 3), wingMat);
      wingTip.position.set(side * 1.25, -0.45, -0.22);
      wingTip.rotation.z = Math.PI + side * 0.35;
      wingTip.scale.z = 0.15;
      wingPivot.add(wingTip);

      this.torsoGroup.add(wingPivot);
      return wingPivot;
    };
    this.leftWingPivot = buildWing(1);
    this.rightWingPivot = buildWing(-1);

    // Thick reptilian tail (-Z)
    let parentTail: THREE.Object3D = this.torsoGroup;
    const tailSpecs = [
      { r1: 0.42, r2: 0.32, len: 0.95, y: 0.1, z: -0.95 },
      { r1: 0.30, r2: 0.21, len: 0.9, y: -0.05, z: -0.82 },
      { r1: 0.20, r2: 0.08, len: 0.85, y: -0.05, z: -0.75 },
    ];
    for (const spec of tailSpecs) {
      const segPivot = new THREE.Group();
      segPivot.position.set(0, spec.y, spec.z);
      const segMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(spec.r2, spec.r1, spec.len, 7),
        demonDarkMat
      );
      segMesh.rotation.x = -Math.PI / 2 - 0.15;
      segMesh.position.z = -spec.len * 0.4;
      segMesh.castShadow = true;
      segPivot.add(segMesh);
      parentTail.add(segPivot);
      this.tailSegments.push(segPivot);
      parentTail = segPivot;
    }

    // Thick stumpy legs
    const buildLeg = (side: number): THREE.Group => {
      const legPivot = new THREE.Group();
      legPivot.position.set(side * 0.72, 1.52, 0);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.38, 0.78, 8), demonSkinMat);
      thigh.position.y = -0.36;
      thigh.castShadow = true;
      legPivot.add(thigh);

      const calf = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.32, 0.68, 8), demonDarkMat);
      calf.position.y = -0.98;
      calf.castShadow = true;
      legPivot.add(calf);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.82), demonDarkMat);
      foot.position.set(0, -1.38, 0.16);
      foot.castShadow = true;
      legPivot.add(foot);

      this.bodyPivot.add(legPivot);
      return legPivot;
    };
    this.leftLegPivot = buildLeg(1);
    this.rightLegPivot = buildLeg(-1);

    // Massive Left Arm (+X)
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(1.48, 2.05, 0.05);
    this.torsoGroup.add(this.leftArmPivot);

    const lShoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(0.52, 0), demonSkinMat);
    lShoulder.castShadow = true;
    this.leftArmPivot.add(lShoulder);

    const lUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.30, 1.05, 8), demonSkinMat);
    lUpper.position.set(0.18, -0.52, 0.05);
    lUpper.rotation.z = 0.15;
    lUpper.castShadow = true;
    this.leftArmPivot.add(lUpper);

    const lForearm = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.26, 0.95, 8), demonDarkMat);
    lForearm.position.set(0.24, -1.28, 0.28);
    lForearm.rotation.x = -0.45;
    lForearm.castShadow = true;
    this.leftArmPivot.add(lForearm);

    const lFist = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), demonDarkMat);
    lFist.position.set(0.24, -1.72, 0.50);
    lFist.castShadow = true;
    this.leftArmPivot.add(lFist);

    // Massive Right Arm (-X) + Demon's Great Hammer
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(-1.48, 2.05, 0.05);
    this.torsoGroup.add(this.rightArmPivot);

    const rShoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(0.54, 0), demonSkinMat);
    rShoulder.castShadow = true;
    this.rightArmPivot.add(rShoulder);

    const rUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.32, 1.05, 8), demonSkinMat);
    rUpper.position.set(-0.18, -0.52, 0.05);
    rUpper.rotation.z = -0.15;
    rUpper.castShadow = true;
    this.rightArmPivot.add(rUpper);

    const rForearm = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.95, 8), demonDarkMat);
    rForearm.position.set(-0.24, -1.28, 0.28);
    rForearm.rotation.x = -0.45;
    rForearm.castShadow = true;
    this.rightArmPivot.add(rForearm);

    // Enormous Demon's Great Hammer
    this.hammerPivot = new THREE.Group();
    this.hammerPivot.position.set(-0.24, -1.72, 0.52);
    this.rightArmPivot.add(this.hammerPivot);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 3.85, 8), woodMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = 1.45;
    shaft.castShadow = true;
    this.hammerPivot.add(shaft);

    const hammerHead = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.64, 1.42, 8), woodMat);
    hammerHead.position.set(0, 0, 3.25);
    hammerHead.castShadow = true;
    this.hammerPivot.add(hammerHead);

    const ironBandTop = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.24, 8), ironMat);
    ironBandTop.position.set(0, 0.42, 3.25);
    ironBandTop.castShadow = true;
    this.hammerPivot.add(ironBandTop);

    const ironBandBot = new THREE.Mesh(new THREE.CylinderGeometry(0.70, 0.70, 0.24, 8), ironMat);
    ironBandBot.position.set(0, -0.42, 3.25);
    ironBandBot.castShadow = true;
    this.hammerPivot.add(ironBandBot);

    const hammerEmberCore = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.45, 0),
      this.hammerEmberMat
    );
    hammerEmberCore.position.set(0, 0, 3.25);
    hammerEmberCore.scale.set(1.55, 0.65, 1.55);
    this.hammerPivot.add(hammerEmberCore);

    // Telegraph ember glint mesh on hammer head
    this.emberGlintMat = new THREE.MeshBasicMaterial({
      color: 0xff8822,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.emberGlintMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.95, 1),
      this.emberGlintMat
    );
    this.emberGlintMesh.position.set(0, 0, 3.25);
    this.emberGlintMesh.visible = false;
    this.hammerPivot.add(this.emberGlintMesh);

    // World-space shockwave ring mesh
    const shockGeo = new THREE.RingGeometry(0.65, 1.0, 32);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xff7b1a,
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

  public get lockOnPoint(): THREE.Vector3 {
    return new THREE.Vector3(this.position.x, this.position.y + 2.8, this.position.z);
  }

  public getTargets(): BossTarget[] {
    return [
      {
        id: 'asylum_demon',
        position: this.position,
        radius: this.radius,
        lockOnPoint: this.lockOnPoint,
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

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.shockwaveMesh);
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.phase = 1;
    this.phase2Triggered = false;
    this.isDead = false;
    this.position.set(0, 0, -9);
    this.rotationY = 0;
    this.group.rotation.y = 0;

    this.state = 'chase';
    this.stateTimer = 0;
    this.walkCycle = 0;
    this.hitFlashTimer = 0;
    this.buttSlamCooldown = 3.5;
    this.chaseMinTimer = 0.5;
    this.lastAttack = null;
    this.repeatCount = 0;
    this.comboHit2IdAssigned = false;
    this.event1Fired = false;
    this.event2Fired = false;
    this.group.position.copy(this.position);

    this.activeHitbox.active = false;
    this.activeHitbox.hitId = 0;

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;
    this.emberGlintMesh.visible = false;
    this.emberGlintMat.opacity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0, 0, 0);
    this.eyeMat.emissiveIntensity = 2.2;
    this.hammerEmberMat.emissiveIntensity = 0.25;
    this.setSkinEmissive(0x000000, 0);
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void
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
      return;
    }

    // Phase 2 transition check
    if (!this.phase2Triggered && this.hp <= this.maxHp * 0.52) {
      this.phase2Triggered = true;
      this.phase = 2;
      sound.playBossRoar();
    }

    if (this.buttSlamCooldown > 0) {
      this.buttSlamCooldown = Math.max(0, this.buttSlamCooldown - clampedDt);
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));

    const speedScale = this.phase === 2 ? 1.12 : 1.0;
    const recoverScale = this.phase === 2 ? 0.78 : 1.0;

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

        if (dist > 3.2) {
          const moveSpeed = this.phase === 2 ? CHASE_SPEED_P2 : CHASE_SPEED_P1;
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * moveSpeed * clampedDt;
          this.position.z += fwdZ * moveSpeed * clampedDt;
          this.walkCycle += clampedDt * (this.phase === 2 ? 5.2 : 4.4);
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'overhead_smash': {
        this.stateTimer += clampedDt * speedScale;
        const t = this.stateTimer;

        // Windup: 0.00..0.78 (raises hammer high overhead)
        // Downswing: 0.78..0.94 (slams hammer down fast)
        // Impact & active hitbox: 0.93..1.06 (ONLY when hammer strikes the ground!)
        if (t < 0.58) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.5 * clampedDt);
        }
        if (t >= 0.76 && t <= 0.94) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 3.0 * clampedDt;
          this.position.z += fwdZ * 3.0 * clampedDt;
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        const impactPos = new THREE.Vector3(
          this.position.x + fwdX * 3.15,
          0.1,
          this.position.z + fwdZ * 3.15
        );

        if (!this.event1Fired && t >= 0.94) {
          this.event1Fired = true;
          sound.playBossSlam();
          this.spawnShockwave(impactPos, 2.4, 0.42);
          onShockwave?.(impactPos.clone(), 2.2, 0.7);
        }

        const active = t >= 0.93 && t <= 1.07;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(impactPos.x, 0.8, impactPos.z);
          this.activeHitbox.radius = 2.05;
          this.activeHitbox.damage = 36;
          this.activeHitbox.staminaDamage = 40;
          this.activeHitbox.knockback = 7.5;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.12) {
          this.enterRecover(0.88 * recoverScale);
        }
        break;
      }

      case 'wide_sweep': {
        this.stateTimer += clampedDt * speedScale;
        const t = this.stateTimer;

        // Windup: 0.00..0.74 (pulls hammer back to right)
        // Sweep across front: 0.74..1.04 (hitbox follows actual hammer head world position!)
        if (t < 0.50) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.4 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.75) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        const active = t >= 0.78 && t <= 1.02;
        this.activeHitbox.active = active;
        if (active) {
          this.emberGlintMesh.getWorldPosition(this.hammerWorldPos);
          this.activeHitbox.origin.set(this.hammerWorldPos.x, 1.0, this.hammerWorldPos.z);
          this.activeHitbox.radius = 1.55;
          this.activeHitbox.damage = 28;
          this.activeHitbox.staminaDamage = 32;
          this.activeHitbox.knockback = 6.5;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.08) {
          this.enterRecover(0.78 * recoverScale);
        }
        break;
      }

      case 'combo_slam': {
        this.stateTimer += clampedDt * speedScale;
        const t = this.stateTimer;

        // Hit 1 (sweep): windup 0..0.72, sweep 0.72..1.00, active 0.76..0.98 (hammer head pos)
        // Hit 2 (overhead): raise 1.00..1.48, downswing 1.48..1.64, impact active 1.63..1.77
        if (t < 0.46) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.4 * clampedDt);
        } else if (t >= 1.00 && t < 1.38) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.2 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.74) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        if (t >= 1.02 && !this.comboHit2IdAssigned) {
          this.comboHit2IdAssigned = true;
          this.activeHitbox.hitId = ++this.hitIdCounter;
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        const impactPos = new THREE.Vector3(
          this.position.x + fwdX * 3.15,
          0.1,
          this.position.z + fwdZ * 3.15
        );

        if (!this.event2Fired && t >= 1.64) {
          this.event2Fired = true;
          sound.playBossSlam();
          this.spawnShockwave(impactPos, 2.6, 0.45);
          onShockwave?.(impactPos.clone(), 2.4, 0.8);
        }

        const hit1Active = t >= 0.76 && t <= 0.98;
        const hit2Active = t >= 1.63 && t <= 1.77;
        this.activeHitbox.active = hit1Active || hit2Active;

        if (hit1Active) {
          this.emberGlintMesh.getWorldPosition(this.hammerWorldPos);
          this.activeHitbox.origin.set(this.hammerWorldPos.x, 1.0, this.hammerWorldPos.z);
          this.activeHitbox.radius = 1.55;
          this.activeHitbox.damage = 28;
          this.activeHitbox.staminaDamage = 32;
          this.activeHitbox.knockback = 5.5;
          this.activeHitbox.isShockwave = false;
        } else if (hit2Active) {
          this.activeHitbox.origin.set(impactPos.x, 0.8, impactPos.z);
          this.activeHitbox.radius = 2.15;
          this.activeHitbox.damage = 38;
          this.activeHitbox.staminaDamage = 44;
          this.activeHitbox.knockback = 8.5;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.82) {
          this.enterRecover(0.95 * recoverScale);
        }
        break;
      }

      case 'butt_slam': {
        this.stateTimer += clampedDt * speedScale;
        const t = this.stateTimer;

        // Slight tracking while rising, then lock drop position
        if (t < 0.45) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.0 * clampedDt);
          const dirX = Math.sin(angleToPlayer);
          const dirZ = Math.cos(angleToPlayer);
          if (dist > 1.8) {
            this.position.x += dirX * 2.2 * clampedDt;
            this.position.z += dirZ * 2.2 * clampedDt;
          }
        }

        // Height curve: leap up 0..0.40s -> hover at 4.2 (0.40..0.96s) -> slam down at 1.06s
        if (t < 0.40) {
          const p = t / 0.40;
          this.position.y = Math.sin(p * Math.PI * 0.5) * 4.2;
        } else if (t < 0.96) {
          const hoverBob = Math.sin((t - 0.40) * 14) * 0.12;
          this.position.y = 4.2 + hoverBob;
        } else if (t < 1.06) {
          const p = (t - 0.96) / 0.10;
          this.position.y = THREE.MathUtils.lerp(4.2, 0, p * p);
        } else {
          this.position.y = 0;
        }

        if (!this.event1Fired && t >= 1.06) {
          this.event1Fired = true;
          this.position.y = 0;
          const impactPos = new THREE.Vector3(this.position.x, 0.1, this.position.z);
          sound.playBossSlam();
          this.spawnShockwave(impactPos, 4.4, 0.58);
          onShockwave?.(impactPos.clone(), 4.4, 1.0);
        }

        const active = t >= 1.06 && t <= 1.22;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.position.x, 0.6, this.position.z);
          this.activeHitbox.radius = 4.3;
          this.activeHitbox.damage = 44;
          this.activeHitbox.staminaDamage = 52;
          this.activeHitbox.knockback = 10.0;
          this.activeHitbox.isShockwave = true;
        }

        if (t >= 1.25) {
          this.position.y = 0;
          this.buttSlamCooldown = this.phase === 2 ? 6.0 : 8.0;
          this.enterRecover(1.05 * recoverScale);
        }
        break;
      }

      case 'recover': {
        this.activeHitbox.active = false;
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.25 : 0.42;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;
    this.updateVisuals(clampedDt, speedScale);
    this.group.updateMatrixWorld(true);
  }

  public takeDamage(amount: number, isHeavy: boolean): boolean {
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

  private trySelectAttack(dist: number, angleDiff: number): void {
    let chosen: AttackKind | null = null;

    if ((angleDiff > 1.75 && dist < 5.2 && this.buttSlamCooldown <= 0) ||
        (dist < 4.5 && this.buttSlamCooldown <= 0 && Math.random() < 0.48)) {
      chosen = 'butt_slam';
    } else if (dist < 6.2) {
      const comboChance = this.phase === 2 ? 0.45 : 0.30;
      const roll = Math.random();
      if (roll < comboChance) {
        chosen = 'combo_slam';
      } else if (roll < comboChance + (1 - comboChance) * 0.5) {
        chosen = 'wide_sweep';
      } else {
        chosen = 'overhead_smash';
      }

      // Avoid repeating the exact same move 3 times in a row
      if (chosen === this.lastAttack && this.repeatCount >= 2) {
        chosen = chosen === 'wide_sweep' ? 'overhead_smash' : 'wide_sweep';
      }
    } else if (dist < 6.8 && angleDiff < 1.1) {
      chosen = 'overhead_smash';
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
    this.shockwaveMat.opacity = (1 - p) * 0.9;
    if (p >= 1) {
      this.shockwaveActive = false;
      this.shockwaveMesh.visible = false;
    }
  }

  private setSkinEmissive(colorHex: number, intensity: number): void {
    for (const mat of this.skinMaterials) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity;
    }
  }

  private updateVisuals(dt: number, speedScale: number): void {
    // Hit flash & Phase 2 glow
    if (this.hitFlashTimer > 0) {
      this.setSkinEmissive(0xffaa66, 0.9);
    } else if (this.phase === 2) {
      this.setSkinEmissive(0x3a1004, 0.25 + Math.sin(performance.now() * 0.008) * 0.1);
    } else {
      this.setSkinEmissive(0x000000, 0);
    }

    this.eyeMat.emissiveIntensity = this.phase === 2 ? 4.2 : 2.2;
    this.hammerEmberMat.emissiveIntensity = this.phase === 2 ? 1.15 : 0.25;

    // Default neutral pose targets
    let torsoRotX = 0.08;
    let torsoRotY = 0;
    let leftLegRot = 0;
    let rightLegRot = 0;
    let leftArmRotX = -0.25;
    let leftArmRotY = 0;
    let leftArmRotZ = 0.22;
    let rightArmRotX = -0.35;
    let rightArmRotY = 0;
    let rightArmRotZ = -0.18;
    let hammerRotX = 0.35;
    let hammerRotZ = 0;
    let wingFlap = 0.15;
    let glintOpacity = 0;
    let glintScale = 0.8;

    const t = this.stateTimer;

    if (this.state === 'chase') {
      const lumber = Math.sin(this.walkCycle);
      leftLegRot = lumber * 0.42;
      rightLegRot = -lumber * 0.42;
      torsoRotX = 0.12 + Math.abs(lumber) * 0.06;
      torsoRotY = lumber * 0.07;
      leftArmRotX = -0.25 - lumber * 0.25;
      rightArmRotX = -0.35 + lumber * 0.18;
      wingFlap = 0.15 + Math.sin(this.walkCycle * 2) * 0.08;
    } else if (this.state === 'overhead_smash') {
      if (t < 0.78) {
        // Windup: lift hammer high overhead
        const p = t / 0.78;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(0.1, -0.26, ease);
        rightArmRotX = THREE.MathUtils.lerp(-0.35, -2.85, ease);
        rightArmRotZ = THREE.MathUtils.lerp(-0.18, 0.25, ease);
        leftArmRotX = THREE.MathUtils.lerp(-0.25, -1.5, ease);
        hammerRotX = THREE.MathUtils.lerp(0.35, -0.2, ease);
        glintOpacity = Math.sin(p * Math.PI) * 0.95;
        glintScale = 0.9 + p * 0.7;
      } else if (t < 0.94) {
        // Fast downswing: hammer travels from sky to ground
        const p = (t - 0.78) / 0.16;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(-0.26, 0.48, ease);
        rightArmRotX = THREE.MathUtils.lerp(-2.85, -0.35, ease);
        rightArmRotZ = -0.05;
        leftArmRotX = THREE.MathUtils.lerp(-1.5, -0.5, ease);
        hammerRotX = THREE.MathUtils.lerp(-0.2, 0.72, ease);
        glintOpacity = 0.7;
      } else {
        // Hammer planted in the stone floor during impact
        torsoRotX = 0.48;
        rightArmRotX = -0.35;
        rightArmRotZ = -0.05;
        leftArmRotX = -0.5;
        hammerRotX = 0.72;
        glintOpacity = 0;
      }
    } else if (this.state === 'wide_sweep') {
      if (t < 0.74) {
        const p = t / 0.74;
        torsoRotY = THREE.MathUtils.lerp(0, -0.95, p);
        rightArmRotX = -1.25;
        rightArmRotY = THREE.MathUtils.lerp(0, -1.2, p);
        rightArmRotZ = -0.45;
        hammerRotZ = 0.75;
        glintOpacity = Math.sin(p * Math.PI) * 0.9;
        glintScale = 0.85 + p * 0.65;
      } else {
        const p = Math.min(1, (t - 0.74) / 0.30);
        // 160-degree sweep from demon's right to left
        torsoRotY = THREE.MathUtils.lerp(-0.95, 1.1, p);
        rightArmRotX = -1.35;
        rightArmRotY = THREE.MathUtils.lerp(-1.2, 1.65, p);
        rightArmRotZ = -0.25;
        hammerRotZ = 1.25;
        glintOpacity = (1 - p) * 0.45;
      }
    } else if (this.state === 'combo_slam') {
      if (t < 0.72) {
        const p = t / 0.72;
        torsoRotY = THREE.MathUtils.lerp(0, -0.95, p);
        rightArmRotX = -1.25;
        rightArmRotY = THREE.MathUtils.lerp(0, -1.2, p);
        hammerRotZ = 0.8;
        glintOpacity = Math.sin(p * Math.PI) * 0.85;
      } else if (t < 1.00) {
        const p = (t - 0.72) / 0.28;
        torsoRotY = THREE.MathUtils.lerp(-0.95, 1.05, p);
        rightArmRotX = -1.35;
        rightArmRotY = THREE.MathUtils.lerp(-1.2, 1.6, p);
        hammerRotZ = 1.2;
      } else if (t < 1.48) {
        const p = (t - 1.00) / 0.48;
        torsoRotY = THREE.MathUtils.lerp(1.05, 0, p);
        torsoRotX = THREE.MathUtils.lerp(0.1, -0.28, p);
        rightArmRotX = THREE.MathUtils.lerp(-1.35, -2.85, p);
        rightArmRotY = THREE.MathUtils.lerp(1.6, 0, p);
        hammerRotZ = THREE.MathUtils.lerp(1.2, 0, p);
        hammerRotX = -0.18;
        glintOpacity = Math.sin(p * Math.PI) * 0.95;
        glintScale = 1.0 + p * 0.75;
      } else if (t < 1.64) {
        const p = (t - 1.48) / 0.16;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(-0.28, 0.50, ease);
        rightArmRotX = THREE.MathUtils.lerp(-2.85, -0.35, ease);
        hammerRotX = THREE.MathUtils.lerp(-0.18, 0.72, ease);
      } else {
        torsoRotX = 0.50;
        rightArmRotX = -0.35;
        hammerRotX = 0.72;
      }
    } else if (this.state === 'butt_slam') {
      if (t < 1.05) {
        // Rapid wing flapping while airborne
        wingFlap = 0.2 + Math.sin(t * 28) * 0.85;
        torsoRotX = 0.28;
        leftLegRot = 0.45;
        rightLegRot = 0.45;
        leftArmRotZ = 0.85;
        rightArmRotZ = -0.85;
        rightArmRotX = -0.7;
        glintOpacity = 0.6 + Math.sin(t * 16) * 0.35;
        glintScale = 1.25;
      } else {
        // Squashed impact pose
        torsoRotX = 0.55;
        leftLegRot = -0.35;
        rightLegRot = -0.35;
        leftArmRotZ = 0.6;
        rightArmRotZ = -0.6;
        wingFlap = 0.9;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      torsoRotX = THREE.MathUtils.lerp(0.42, 0.1, p);
      rightArmRotX = THREE.MathUtils.lerp(-0.55, -0.35, p);
      hammerRotX = THREE.MathUtils.lerp(0.6, 0.35, p);
    }

    // Apply crisp rotations during attacks (no visual lag behind hitbox!) and smooth blend in chase/recover
    const isAttacking =
      this.state === 'overhead_smash' ||
      this.state === 'wide_sweep' ||
      this.state === 'combo_slam' ||
      this.state === 'butt_slam';
    const blend = isAttacking ? Math.min(1, dt * 32 * speedScale) : Math.min(1, dt * 12 * speedScale);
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
    this.hammerPivot.rotation.set(
      THREE.MathUtils.lerp(this.hammerPivot.rotation.x, hammerRotX, blend),
      0,
      THREE.MathUtils.lerp(this.hammerPivot.rotation.z, hammerRotZ, blend)
    );

    this.leftWingPivot.rotation.y = -0.35 - wingFlap;
    this.rightWingPivot.rotation.y = 0.35 + wingFlap;

    // Subtle tail sway
    const tailTime = performance.now() * 0.0025;
    for (let i = 0; i < this.tailSegments.length; i++) {
      this.tailSegments[i].rotation.y = Math.sin(tailTime - i * 0.7) * 0.16;
    }

    // Hammer telegraph ember glint
    this.emberGlintMesh.visible = glintOpacity > 0.02;
    this.emberGlintMat.opacity = glintOpacity;
    this.emberGlintMesh.scale.setScalar(glintScale);
  }

  private animateDead(): void {
    this.position.y = Math.max(0, this.position.y - 8 * 0.016);
    const p = Math.min(1, this.stateTimer / 1.45);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.rotation.x = eased * (Math.PI * 0.46);
    this.bodyPivot.rotation.z = eased * 0.25;
    this.bodyPivot.position.y = eased * 0.55;
    this.leftArmPivot.rotation.set(-0.6, 0, 0.75 * eased);
    this.rightArmPivot.rotation.set(-0.6, 0, -0.75 * eased);
    this.eyeMat.emissiveIntensity = Math.max(0, 2.2 * (1 - p));
    this.hammerEmberMat.emissiveIntensity = Math.max(0, 0.5 * (1 - p));
    this.setSkinEmissive(0x000000, 0);
  }
}
