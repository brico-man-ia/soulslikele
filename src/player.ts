import * as THREE from 'three';
import type { SoundEngine } from './audio';
import type { AttackHitbox, InputState } from './types';

export type PlayerState =
  | 'idle'
  | 'move'
  | 'roll'
  | 'attack_light'
  | 'attack_heavy'
  | 'estus'
  | 'stagger'
  | 'dead';

type BufferedAction = 'roll' | 'attack_light' | 'attack_heavy' | 'estus' | null;

const WALK_SPEED = 5.2;
const SPRINT_SPEED = 7.6;
const BLOCK_SPEED = 3.0;
const ESTUS_MOVE_SPEED = 1.6;
const SPRINT_STAMINA_PER_SEC = 18;

const ROLL_COST = 24;
const ROLL_DURATION = 0.52;
const ROLL_IFRAME_START = 0.04;
const ROLL_IFRAME_END = 0.36;

const LIGHT_COST = 18;
const LIGHT_DURATION = 0.54;
const LIGHT_WINDUP = 0.14;
const LIGHT_ACTIVE_END = 0.30;

const HEAVY_COST = 34;
const HEAVY_DURATION = 0.88;
const HEAVY_WINDUP = 0.32;
const HEAVY_ACTIVE_END = 0.50;

const ESTUS_DURATION = 0.95;
const ESTUS_HEAL_TIME = 0.45;
const ESTUS_HEAL_AMOUNT = 58;

const STAMINA_REGEN_DELAY = 0.55;
const STAMINA_REGEN_NORMAL = 36;
const STAMINA_REGEN_BLOCK = 10;
const INPUT_BUFFER_WINDOW = 0.2;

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

export class PlayerController {
  public group: THREE.Group;
  public position: THREE.Vector3;
  public rotationY = 0;
  public readonly radius = 0.55;

  public hp = 100;
  public readonly maxHp = 100;
  public stamina = 100;
  public readonly maxStamina = 100;
  public estus = 5;
  public readonly maxEstus = 5;

  public isDead = false;
  public isInvulnerable = false;
  public isBlocking = false;
  public state: PlayerState = 'idle';
  public activeHitbox: AttackHitbox;

  // Rig pivots
  private rollPivot: THREE.Group;
  private bodyGroup: THREE.Group;
  private headGroup: THREE.Group;
  private capeGroup: THREE.Group;
  private leftLegPivot: THREE.Group;
  private rightLegPivot: THREE.Group;
  private leftArmPivot: THREE.Group;
  private rightArmPivot: THREE.Group;
  private swordPivot: THREE.Group;
  private slashTrailMesh: THREE.Mesh;
  private slashTrailMat: THREE.MeshBasicMaterial;
  private estusRingMesh: THREE.Mesh;
  private estusRingMat: THREE.MeshBasicMaterial;
  private estusFlaskMesh: THREE.Mesh;
  private armorMaterials: THREE.MeshStandardMaterial[] = [];

  // Internal state
  private stateTimer = 0;
  private staggerDuration = 0.35;
  private staminaRegenTimer = 0;
  private walkCycle = 0;
  private hitIdCounter = 1;
  private swingSoundPlayed = false;
  private estusHealedThisUse = false;
  private hitFlashTimer = 0;

  private rollDir = new THREE.Vector3(0, 0, -1);
  private knockbackVel = new THREE.Vector3();
  private bufferedAction: BufferedAction = null;
  private bufferTimer = 0;

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.activeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.55,
      damage: 68,
      staminaDamage: 25,
      knockback: 3.5,
      hitId: 0,
    };

    // Center-of-mass pivot so somersaults flip cleanly around torso center
    this.rollPivot = new THREE.Group();
    this.rollPivot.position.y = 0.92;
    this.group.add(this.rollPivot);

    this.bodyGroup = new THREE.Group();
    this.bodyGroup.position.y = -0.92;
    this.rollPivot.add(this.bodyGroup);

    // Materials
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x454e5c,
      metalness: 0.72,
      roughness: 0.36,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2b313a,
      metalness: 0.65,
      roughness: 0.45,
    });
    const surcoatMat = new THREE.MeshStandardMaterial({
      color: 0x6b2226,
      metalness: 0.08,
      roughness: 0.85,
    });
    const clothGreyMat = new THREE.MeshStandardMaterial({
      color: 0x3b383b,
      metalness: 0.05,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x3b281c,
      metalness: 0.1,
      roughness: 0.75,
    });
    const visorSlitMat = new THREE.MeshStandardMaterial({
      color: 0x0b0c10,
      metalness: 0.2,
      roughness: 0.9,
    });
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0xc2cbd6,
      metalness: 0.88,
      roughness: 0.22,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xb08b3e,
      metalness: 0.78,
      roughness: 0.3,
    });

    this.armorMaterials.push(steelMat, darkSteelMat, surcoatMat);

    // Torso & Chestplate
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.64, 0.34), steelMat);
    torso.position.set(0, 1.18, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.bodyGroup.add(torso);

    const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.40, 0.10), steelMat);
    chestPlate.position.set(0, 1.24, 0.15);
    chestPlate.castShadow = true;
    this.bodyGroup.add(chestPlate);

    const surcoatChest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.36), surcoatMat);
    surcoatChest.position.set(0, 1.02, 0);
    surcoatChest.castShadow = true;
    this.bodyGroup.add(surcoatChest);

    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.09, 0.37), leatherMat);
    belt.position.set(0, 0.88, 0);
    belt.castShadow = true;
    this.bodyGroup.add(belt);

    const skirtFront = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.32, 0.28), surcoatMat);
    skirtFront.position.set(0, 0.72, 0.02);
    skirtFront.castShadow = true;
    this.bodyGroup.add(skirtFront);

    // Tattered Cape on back (-Z)
    this.capeGroup = new THREE.Group();
    this.capeGroup.position.set(0, 1.44, -0.18);
    this.bodyGroup.add(this.capeGroup);

    const capeUpper = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.05), surcoatMat);
    capeUpper.position.set(0, -0.32, -0.02);
    capeUpper.rotation.x = -0.1;
    capeUpper.castShadow = true;
    this.capeGroup.add(capeUpper);

    const capeLowerLeft = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.46, 0.04), clothGreyMat);
    capeLowerLeft.position.set(0.14, -0.78, -0.05);
    capeLowerLeft.rotation.x = -0.14;
    capeLowerLeft.rotation.z = 0.06;
    capeLowerLeft.castShadow = true;
    this.capeGroup.add(capeLowerLeft);

    const capeLowerRight = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.52, 0.04), surcoatMat);
    capeLowerRight.position.set(-0.13, -0.82, -0.04);
    capeLowerRight.rotation.x = -0.12;
    capeLowerRight.rotation.z = -0.05;
    capeLowerRight.castShadow = true;
    this.capeGroup.add(capeLowerRight);

    // Head & Fluted Knight Helmet (facing +Z)
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.54, 0);
    this.bodyGroup.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.14, 8), darkSteelMat);
    neck.position.y = 0.04;
    this.headGroup.add(neck);

    const helmDome = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.30, 8), steelMat);
    helmDome.position.set(0, 0.22, 0);
    helmDome.castShadow = true;
    this.headGroup.add(helmDome);

    const helmTop = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.14, 8), steelMat);
    helmTop.position.set(0, 0.43, 0);
    helmTop.castShadow = true;
    this.headGroup.add(helmTop);

    // Pointed fluted visor facing +Z
    const visor = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.26, 4), steelMat);
    visor.rotation.x = Math.PI / 2;
    visor.rotation.y = Math.PI / 4;
    visor.position.set(0, 0.20, 0.17);
    visor.scale.set(1.0, 1.0, 1.2);
    visor.castShadow = true;
    this.headGroup.add(visor);

    const visorSlit = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.06), visorSlitMat);
    visorSlit.position.set(0, 0.23, 0.22);
    this.headGroup.add(visorSlit);

    // Legs (pivoted at hips)
    const buildLeg = (xOffset: number): THREE.Group => {
      const legPivot = new THREE.Group();
      legPivot.position.set(xOffset, 0.84, 0);

      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.42, 0.22), darkSteelMat);
      thigh.position.y = -0.21;
      thigh.castShadow = true;
      legPivot.add(thigh);

      const greave = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.38, 0.20), steelMat);
      greave.position.y = -0.58;
      greave.castShadow = true;
      legPivot.add(greave);

      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.12, 0.30), darkSteelMat);
      boot.position.set(0, -0.78, 0.05);
      boot.castShadow = true;
      legPivot.add(boot);

      this.bodyGroup.add(legPivot);
      return legPivot;
    };

    this.leftLegPivot = buildLeg(0.15);
    this.rightLegPivot = buildLeg(-0.15);

    // Left Arm (+X) + Heater Shield
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(0.36, 1.40, 0);
    this.bodyGroup.add(this.leftArmPivot);

    const leftPauldron = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 0), steelMat);
    leftPauldron.scale.set(1.1, 0.85, 1.1);
    leftPauldron.castShadow = true;
    this.leftArmPivot.add(leftPauldron);

    const leftUpperArm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.34, 0.15), darkSteelMat);
    leftUpperArm.position.set(0.03, -0.18, 0.04);
    leftUpperArm.castShadow = true;
    this.leftArmPivot.add(leftUpperArm);

    const leftForearm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.32, 0.14), steelMat);
    leftForearm.position.set(0.04, -0.44, 0.16);
    leftForearm.rotation.x = -0.55;
    leftForearm.castShadow = true;
    this.leftArmPivot.add(leftForearm);

    // Heater Shield
    const shieldGroup = new THREE.Group();
    shieldGroup.position.set(0.12, -0.42, 0.28);
    shieldGroup.rotation.y = Math.PI * 0.42;
    this.leftArmPivot.add(shieldGroup);

    const shieldBase = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.62, 0.06), surcoatMat);
    shieldBase.castShadow = true;
    shieldGroup.add(shieldBase);

    const shieldPoint = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.30, 4), surcoatMat);
    shieldPoint.rotation.z = Math.PI;
    shieldPoint.rotation.y = Math.PI / 4;
    shieldPoint.scale.set(1.35, 1.0, 0.22);
    shieldPoint.position.y = -0.42;
    shieldPoint.castShadow = true;
    shieldGroup.add(shieldPoint);

    const shieldRim = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.66, 0.04), steelMat);
    shieldRim.position.z = -0.015;
    shieldRim.castShadow = true;
    shieldGroup.add(shieldRim);

    const shieldBoss = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), goldMat);
    shieldBoss.scale.z = 0.5;
    shieldBoss.position.set(0, 0.05, 0.04);
    shieldGroup.add(shieldBoss);

    // Right Arm (-X) + Longsword
    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(-0.36, 1.40, 0);
    this.bodyGroup.add(this.rightArmPivot);

    const rightPauldron = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 0), steelMat);
    rightPauldron.scale.set(1.1, 0.85, 1.1);
    rightPauldron.castShadow = true;
    this.rightArmPivot.add(rightPauldron);

    const rightUpperArm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.34, 0.15), darkSteelMat);
    rightUpperArm.position.set(-0.03, -0.18, 0.02);
    rightUpperArm.castShadow = true;
    this.rightArmPivot.add(rightUpperArm);

    const rightForearm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.32, 0.14), steelMat);
    rightForearm.position.set(-0.04, -0.44, 0.14);
    rightForearm.rotation.x = -0.5;
    rightForearm.castShadow = true;
    this.rightArmPivot.add(rightForearm);

    // Longsword attached to right hand
    this.swordPivot = new THREE.Group();
    this.swordPivot.position.set(-0.04, -0.56, 0.24);
    this.rightArmPivot.add(this.swordPivot);

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.24, 6), leatherMat);
    grip.rotation.x = Math.PI / 2;
    this.swordPivot.add(grip);

    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), goldMat);
    pommel.position.z = -0.14;
    this.swordPivot.add(pommel);

    const crossguard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.05), steelMat);
    crossguard.position.z = 0.12;
    crossguard.castShadow = true;
    this.swordPivot.add(crossguard);

    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.022, 1.18), bladeMat);
    blade.position.z = 0.72;
    blade.castShadow = true;
    this.swordPivot.add(blade);

    const bladeTip = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.18, 4), bladeMat);
    bladeTip.rotation.x = Math.PI / 2;
    bladeTip.rotation.y = Math.PI / 4;
    bladeTip.scale.y = 0.32;
    bladeTip.position.z = 1.40;
    this.swordPivot.add(bladeTip);

    // Estus Flask (hidden unless drinking)
    const flaskMat = new THREE.MeshStandardMaterial({
      color: 0xffaa22,
      emissive: 0xff8800,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    this.estusFlaskMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 1), flaskMat);
    this.estusFlaskMesh.position.set(-0.04, -0.54, 0.24);
    this.estusFlaskMesh.visible = false;
    this.rightArmPivot.add(this.estusFlaskMesh);

    // Translucent crescent slash trail mesh
    const slashGeo = new THREE.RingGeometry(0.85, 1.72, 24, 1, -Math.PI * 0.45, Math.PI * 0.95);
    this.slashTrailMat = new THREE.MeshBasicMaterial({
      color: 0xddeeff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.slashTrailMesh = new THREE.Mesh(slashGeo, this.slashTrailMat);
    this.slashTrailMesh.position.set(0, 1.12, 0.35);
    this.slashTrailMesh.rotation.x = -Math.PI / 2;
    this.slashTrailMesh.visible = false;
    this.bodyGroup.add(this.slashTrailMesh);

    // Warm golden Estus glow ring
    const ringGeo = new THREE.RingGeometry(0.55, 0.95, 24);
    this.estusRingMat = new THREE.MeshBasicMaterial({
      color: 0xffb833,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.estusRingMesh = new THREE.Mesh(ringGeo, this.estusRingMat);
    this.estusRingMesh.rotation.x = -Math.PI / 2;
    this.estusRingMesh.position.y = 0.08;
    this.estusRingMesh.visible = false;
    this.group.add(this.estusRingMesh);

    scene.add(this.group);
    this.reset();
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    this.estus = this.maxEstus;
    this.position.set(0, 0, 12);
    this.rotationY = Math.PI;
    this.group.rotation.y = this.rotationY;

    this.isDead = false;
    this.isInvulnerable = false;
    this.isBlocking = false;
    this.state = 'idle';
    this.stateTimer = 0;
    this.staminaRegenTimer = 0;
    this.walkCycle = 0;
    this.hitFlashTimer = 0;
    this.bufferedAction = null;
    this.bufferTimer = 0;
    this.knockbackVel.set(0, 0, 0);

    this.activeHitbox.active = false;
    this.activeHitbox.hitId = 0;

    this.rollPivot.rotation.set(0, 0, 0);
    this.bodyGroup.rotation.set(0, 0, 0);
    this.bodyGroup.position.set(0, -0.92, 0);
    this.slashTrailMesh.visible = false;
    this.slashTrailMat.opacity = 0;
    this.estusRingMesh.visible = false;
    this.estusRingMat.opacity = 0;
    this.estusFlaskMesh.visible = false;
    this.swordPivot.visible = true;
    this.setArmorEmissive(0x000000, 0, 1.0);
  }

  public update(
    dt: number,
    input: InputState,
    cameraYaw: number,
    lockTarget: THREE.Vector3 | null,
    sound: SoundEngine,
    onHealParticle?: (pos: THREE.Vector3) => void
  ): void {
    const clampedDt = Math.min(dt, 0.05);

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - clampedDt);
    }

    // Apply decaying knockback
    if (this.knockbackVel.lengthSq() > 0.001) {
      this.position.x += this.knockbackVel.x * clampedDt;
      this.position.z += this.knockbackVel.z * clampedDt;
      this.knockbackVel.multiplyScalar(Math.max(0, 1 - 10 * clampedDt));
    }

    if (this.isDead || this.state === 'dead') {
      this.state = 'dead';
      this.isDead = true;
      this.isInvulnerable = false;
      this.isBlocking = false;
      this.activeHitbox.active = false;
      this.stateTimer += clampedDt;
      this.animateDead();
      this.group.rotation.y = this.rotationY;
      return;
    }

    // Capture input buffering
    this.captureInputBuffer(input, clampedDt);

    // Camera-relative movement axes
    const camFwdX = -Math.sin(cameraYaw);
    const camFwdZ = -Math.cos(cameraYaw);
    const camRightX = Math.cos(cameraYaw);
    const camRightZ = -Math.sin(cameraYaw);

    const moveForward = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
    const moveRight = (input.right ? 1 : 0) - (input.left ? 1 : 0);

    let moveDirX = camRightX * moveRight + camFwdX * moveForward;
    let moveDirZ = camRightZ * moveRight + camFwdZ * moveForward;
    const moveLen = Math.hypot(moveDirX, moveDirZ);
    const hasMoveInput = moveLen > 0.01;
    if (hasMoveInput) {
      moveDirX /= moveLen;
      moveDirZ /= moveLen;
    }

    // Advance state machine
    this.stateTimer += clampedDt;

    switch (this.state) {
      case 'idle':
      case 'move': {
        this.isInvulnerable = false;
        this.activeHitbox.active = false;

        // Try buffered actions first
        if (this.tryConsumeBuffer(moveDirX, moveDirZ, hasMoveInput, sound)) {
          break;
        }

        // Blocking
        this.isBlocking = input.block && this.stamina > 0;

        // Movement & Sprinting
        let sprinting = false;
        if (hasMoveInput) {
          this.state = 'move';
          sprinting = input.sprint && !this.isBlocking && this.stamina > 0;
          if (sprinting) {
            this.stamina = Math.max(0, this.stamina - SPRINT_STAMINA_PER_SEC * clampedDt);
            this.staminaRegenTimer = STAMINA_REGEN_DELAY;
            if (this.stamina <= 0) {
              sprinting = false;
            }
          }

          const speed = this.isBlocking
            ? BLOCK_SPEED
            : sprinting
              ? SPRINT_SPEED
              : WALK_SPEED;
          this.position.x += moveDirX * speed * clampedDt;
          this.position.z += moveDirZ * speed * clampedDt;
          this.walkCycle += clampedDt * (sprinting ? 12.5 : this.isBlocking ? 6.5 : 8.5);

          if (lockTarget && !sprinting) {
            const targetAngle = Math.atan2(
              lockTarget.x - this.position.x,
              lockTarget.z - this.position.z
            );
            this.rotationY = rotateToward(this.rotationY, targetAngle, 14 * clampedDt);
          } else {
            const targetAngle = Math.atan2(moveDirX, moveDirZ);
            this.rotationY = rotateToward(this.rotationY, targetAngle, 14 * clampedDt);
          }
        } else {
          this.state = 'idle';
          if (lockTarget) {
            const targetAngle = Math.atan2(
              lockTarget.x - this.position.x,
              lockTarget.z - this.position.z
            );
            this.rotationY = rotateToward(this.rotationY, targetAngle, 12 * clampedDt);
          }
        }
        break;
      }

      case 'roll': {
        this.isBlocking = false;
        this.activeHitbox.active = false;
        this.isInvulnerable =
          this.stateTimer >= ROLL_IFRAME_START && this.stateTimer <= ROLL_IFRAME_END;

        // Roll speed burst that tapers gently at recovery
        const progress = Math.min(1, this.stateTimer / ROLL_DURATION);
        const speed = progress < 0.68 ? 11.4 : 4.2;
        this.position.x += this.rollDir.x * speed * clampedDt;
        this.position.z += this.rollDir.z * speed * clampedDt;

        const targetRot = Math.atan2(this.rollDir.x, this.rollDir.z);
        this.rotationY = rotateToward(this.rotationY, targetRot, 22 * clampedDt);

        if (this.stateTimer >= ROLL_DURATION) {
          this.isInvulnerable = false;
          this.rollPivot.rotation.x = 0;
          this.state = 'idle';
          this.stateTimer = 0;
          this.tryConsumeBuffer(moveDirX, moveDirZ, hasMoveInput, sound);
        }
        break;
      }

      case 'attack_light': {
        this.isBlocking = false;
        this.isInvulnerable = false;

        if (!this.swingSoundPlayed && this.stateTimer >= 0.08) {
          this.swingSoundPlayed = true;
          sound.playSwordSwing(false);
        }

        // Subtle forward lunge during windup -> active
        if (this.stateTimer >= 0.08 && this.stateTimer <= 0.25) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 4.8 * clampedDt;
          this.position.z += fwdZ * 4.8 * clampedDt;
        }

        // Slight tracking during early windup when locked on
        if (lockTarget && this.stateTimer < 0.11) {
          const targetAngle = Math.atan2(
            lockTarget.x - this.position.x,
            lockTarget.z - this.position.z
          );
          this.rotationY = rotateToward(this.rotationY, targetAngle, 12 * clampedDt);
        }

        const active =
          this.stateTimer >= LIGHT_WINDUP && this.stateTimer <= LIGHT_ACTIVE_END;
        this.activeHitbox.active = active;
        if (active) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.activeHitbox.origin.set(
            this.position.x + fwdX * 1.35,
            1.05,
            this.position.z + fwdZ * 1.35
          );
          this.activeHitbox.radius = 1.55;
          this.activeHitbox.damage = 68;
          this.activeHitbox.staminaDamage = 25;
          this.activeHitbox.knockback = 3.5;
        }

        if (this.stateTimer >= LIGHT_DURATION) {
          this.activeHitbox.active = false;
          this.state = 'idle';
          this.stateTimer = 0;
          this.tryConsumeBuffer(moveDirX, moveDirZ, hasMoveInput, sound);
        }
        break;
      }

      case 'attack_heavy': {
        this.isBlocking = false;
        this.isInvulnerable = false;

        if (!this.swingSoundPlayed && this.stateTimer >= 0.24) {
          this.swingSoundPlayed = true;
          sound.playSwordSwing(true);
        }

        // Stronger forward step
        if (this.stateTimer >= 0.20 && this.stateTimer <= 0.44) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 6.5 * clampedDt;
          this.position.z += fwdZ * 6.5 * clampedDt;
        }

        if (lockTarget && this.stateTimer < 0.22) {
          const targetAngle = Math.atan2(
            lockTarget.x - this.position.x,
            lockTarget.z - this.position.z
          );
          this.rotationY = rotateToward(this.rotationY, targetAngle, 10 * clampedDt);
        }

        const active =
          this.stateTimer >= HEAVY_WINDUP && this.stateTimer <= HEAVY_ACTIVE_END;
        this.activeHitbox.active = active;
        if (active) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.activeHitbox.origin.set(
            this.position.x + fwdX * 1.55,
            1.05,
            this.position.z + fwdZ * 1.55
          );
          this.activeHitbox.radius = 1.85;
          this.activeHitbox.damage = 135;
          this.activeHitbox.staminaDamage = 48;
          this.activeHitbox.knockback = 6.5;
        }

        if (this.stateTimer >= HEAVY_DURATION) {
          this.activeHitbox.active = false;
          this.state = 'idle';
          this.stateTimer = 0;
          this.tryConsumeBuffer(moveDirX, moveDirZ, hasMoveInput, sound);
        }
        break;
      }

      case 'estus': {
        this.isBlocking = false;
        this.isInvulnerable = false;
        this.activeHitbox.active = false;

        if (hasMoveInput) {
          this.position.x += moveDirX * ESTUS_MOVE_SPEED * clampedDt;
          this.position.z += moveDirZ * ESTUS_MOVE_SPEED * clampedDt;
          this.walkCycle += clampedDt * 4.5;
        }

        if (!this.estusHealedThisUse && this.stateTimer >= ESTUS_HEAL_TIME) {
          this.estusHealedThisUse = true;
          this.hp = Math.min(this.maxHp, this.hp + ESTUS_HEAL_AMOUNT);
          this.estus = Math.max(0, this.estus - 1);
          sound.playEstus();
          onHealParticle?.(new THREE.Vector3(this.position.x, 1.15, this.position.z));
        }

        if (this.stateTimer >= ESTUS_DURATION) {
          this.estusFlaskMesh.visible = false;
          this.swordPivot.visible = true;
          this.estusRingMesh.visible = false;
          this.state = 'idle';
          this.stateTimer = 0;
          this.tryConsumeBuffer(moveDirX, moveDirZ, hasMoveInput, sound);
        }
        break;
      }

      case 'stagger': {
        this.isBlocking = false;
        this.isInvulnerable = false;
        this.activeHitbox.active = false;
        if (this.stateTimer >= this.staggerDuration) {
          this.state = 'idle';
          this.stateTimer = 0;
          this.tryConsumeBuffer(moveDirX, moveDirZ, hasMoveInput, sound);
        }
        break;
      }
    }

    // Stamina regeneration
    if (this.staminaRegenTimer > 0) {
      this.staminaRegenTimer = Math.max(0, this.staminaRegenTimer - clampedDt);
    } else if (this.state === 'idle' || this.state === 'move') {
      const sprintingNow =
        this.state === 'move' && input.sprint && !this.isBlocking && this.stamina > 0;
      if (!sprintingNow) {
        const regenRate = this.isBlocking ? STAMINA_REGEN_BLOCK : STAMINA_REGEN_NORMAL;
        this.stamina = Math.min(this.maxStamina, this.stamina + regenRate * clampedDt);
      }
    }

    this.group.rotation.y = this.rotationY;
    this.updateVisuals(clampedDt, input.sprint);
  }

  public takeDamage(
    amount: number,
    staminaDamage: number,
    knockback: number,
    fromPos: THREE.Vector3,
    sound: SoundEngine
  ): { damaged: boolean; blocked: boolean; guardBroken: boolean; dodged: boolean } {
    if (this.isDead || this.state === 'dead') {
      return { damaged: false, blocked: false, guardBroken: false, dodged: false };
    }

    if (this.isInvulnerable) {
      return { damaged: false, blocked: false, guardBroken: false, dodged: true };
    }

    const toAttackerX = fromPos.x - this.position.x;
    const toAttackerZ = fromPos.z - this.position.z;
    const dist = Math.hypot(toAttackerX, toAttackerZ) || 1;
    const dirToAttackerX = toAttackerX / dist;
    const dirToAttackerZ = toAttackerZ / dist;

    const fwdX = Math.sin(this.rotationY);
    const fwdZ = Math.cos(this.rotationY);
    const facingDot = fwdX * dirToAttackerX + fwdZ * dirToAttackerZ;

    // Check shield block
    if (this.isBlocking && facingDot > -0.15) {
      this.stamina -= staminaDamage;
      this.staminaRegenTimer = STAMINA_REGEN_DELAY;

      if (this.stamina > 0) {
        const chip = Math.round(amount * 0.15);
        this.hp = Math.max(0, this.hp - chip);
        this.applyKnockback(fromPos, knockback * 0.35);
        sound.playBlock(false);

        if (this.hp <= 0) {
          this.enterDeadState();
        }
        return { damaged: chip > 0, blocked: true, guardBroken: false, dodged: false };
      }

      // Guard broken
      this.stamina = 0;
      this.isBlocking = false;
      const breakDmg = Math.round(amount * 0.55);
      this.hp = Math.max(0, this.hp - breakDmg);
      this.applyKnockback(fromPos, knockback * 0.75);
      this.hitFlashTimer = 0.16;
      sound.playBlock(true);

      if (this.hp <= 0) {
        this.enterDeadState();
      } else {
        this.enterStagger(0.65);
      }
      return { damaged: true, blocked: true, guardBroken: true, dodged: false };
    }

    // Unblocked hit
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.18;
    this.applyKnockback(fromPos, knockback);

    if (this.hp <= 0) {
      this.enterDeadState();
    } else {
      this.enterStagger(0.35);
    }

    return { damaged: true, blocked: false, guardBroken: false, dodged: false };
  }

  private captureInputBuffer(input: InputState, dt: number): void {
    if (this.bufferTimer > 0) {
      this.bufferTimer -= dt;
      if (this.bufferTimer <= 0) {
        this.bufferedAction = null;
      }
    }

    if (input.rollPressed) {
      this.bufferedAction = 'roll';
      this.bufferTimer = INPUT_BUFFER_WINDOW;
    } else if (input.heavyAttackPressed) {
      this.bufferedAction = 'attack_heavy';
      this.bufferTimer = INPUT_BUFFER_WINDOW;
    } else if (input.lightAttackPressed) {
      this.bufferedAction = 'attack_light';
      this.bufferTimer = INPUT_BUFFER_WINDOW;
    } else if (input.estusPressed) {
      this.bufferedAction = 'estus';
      this.bufferTimer = INPUT_BUFFER_WINDOW;
    }
  }

  private tryConsumeBuffer(
    moveDirX: number,
    moveDirZ: number,
    hasMoveInput: boolean,
    sound: SoundEngine
  ): boolean {
    if (!this.bufferedAction) return false;
    const action = this.bufferedAction;

    if (action === 'roll' && this.stamina > 0) {
      this.bufferedAction = null;
      this.bufferTimer = 0;
      this.startRoll(moveDirX, moveDirZ, hasMoveInput, sound);
      return true;
    }

    if (action === 'attack_light' && this.stamina > 0) {
      this.bufferedAction = null;
      this.bufferTimer = 0;
      this.startAttack('attack_light', LIGHT_COST);
      return true;
    }

    if (action === 'attack_heavy' && this.stamina > 0) {
      this.bufferedAction = null;
      this.bufferTimer = 0;
      this.startAttack('attack_heavy', HEAVY_COST);
      return true;
    }

    if (action === 'estus' && this.estus > 0) {
      this.bufferedAction = null;
      this.bufferTimer = 0;
      this.startEstus();
      return true;
    }

    return false;
  }

  private startRoll(
    moveDirX: number,
    moveDirZ: number,
    hasMoveInput: boolean,
    sound: SoundEngine
  ): void {
    this.state = 'roll';
    this.stateTimer = 0;
    this.isBlocking = false;
    this.activeHitbox.active = false;
    this.stamina = Math.max(0, this.stamina - ROLL_COST);
    this.staminaRegenTimer = STAMINA_REGEN_DELAY;

    if (hasMoveInput) {
      this.rollDir.set(moveDirX, 0, moveDirZ).normalize();
    } else {
      this.rollDir.set(Math.sin(this.rotationY), 0, Math.cos(this.rotationY)).normalize();
    }
    this.rotationY = Math.atan2(this.rollDir.x, this.rollDir.z);
    sound.playRoll();
  }

  private startAttack(type: 'attack_light' | 'attack_heavy', cost: number): void {
    this.state = type;
    this.stateTimer = 0;
    this.isBlocking = false;
    this.swingSoundPlayed = false;
    this.activeHitbox.active = false;
    this.activeHitbox.hitId = ++this.hitIdCounter;
    this.stamina = Math.max(0, this.stamina - cost);
    this.staminaRegenTimer = STAMINA_REGEN_DELAY;
  }

  private startEstus(): void {
    this.state = 'estus';
    this.stateTimer = 0;
    this.isBlocking = false;
    this.activeHitbox.active = false;
    this.estusHealedThisUse = false;
    this.estusFlaskMesh.visible = true;
    this.swordPivot.visible = false;
  }

  private enterStagger(duration: number): void {
    this.state = 'stagger';
    this.stateTimer = 0;
    this.staggerDuration = duration;
    this.isBlocking = false;
    this.isInvulnerable = false;
    this.activeHitbox.active = false;
    this.estusFlaskMesh.visible = false;
    this.swordPivot.visible = true;
    this.estusRingMesh.visible = false;
    this.rollPivot.rotation.x = 0;
  }

  private enterDeadState(): void {
    this.hp = 0;
    this.isDead = true;
    this.state = 'dead';
    this.stateTimer = 0;
    this.isBlocking = false;
    this.isInvulnerable = false;
    this.activeHitbox.active = false;
    this.estusFlaskMesh.visible = false;
    this.swordPivot.visible = true;
    this.estusRingMesh.visible = false;
    this.slashTrailMesh.visible = false;
    this.rollPivot.rotation.x = 0;
  }

  private applyKnockback(fromPos: THREE.Vector3, strength: number): void {
    const dx = this.position.x - fromPos.x;
    const dz = this.position.z - fromPos.z;
    const len = Math.hypot(dx, dz) || 1;
    this.knockbackVel.set((dx / len) * strength, 0, (dz / len) * strength);
  }

  private setArmorEmissive(colorHex: number, intensity: number, opacity: number): void {
    for (const mat of this.armorMaterials) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity;
      mat.transparent = opacity < 0.99;
      mat.opacity = opacity;
    }
  }

  private updateVisuals(dt: number, isSprinting: boolean): void {
    // Emissive feedback: hit flash > i-frame rim > normal
    if (this.hitFlashTimer > 0) {
      this.setArmorEmissive(0xcc2222, 1.4, 1.0);
    } else if (this.isInvulnerable) {
      this.setArmorEmissive(0x7ec8ff, 0.75, 0.72);
    } else {
      this.setArmorEmissive(0x000000, 0, 1.0);
    }

    // Smoothly return pose defaults
    const lerpRate = Math.min(1, dt * 16);
    this.rollPivot.rotation.x = THREE.MathUtils.lerp(this.rollPivot.rotation.x, 0, lerpRate);
    this.bodyGroup.rotation.x = THREE.MathUtils.lerp(this.bodyGroup.rotation.x, 0, lerpRate);
    this.bodyGroup.rotation.y = THREE.MathUtils.lerp(this.bodyGroup.rotation.y, 0, lerpRate);
    this.headGroup.rotation.x = THREE.MathUtils.lerp(this.headGroup.rotation.x, 0, lerpRate);

    // Default idle poses
    let leftLegRot = 0;
    let rightLegRot = 0;
    let leftArmRotX = -0.15;
    let leftArmRotY = 0.08;
    let leftArmRotZ = 0.06;
    let rightArmRotX = -0.15;
    let rightArmRotY = 0;
    let rightArmRotZ = -0.06;
    let swordRotX = 0.35;
    let swordRotY = 0;
    let capeFlutter = 0.08;

    this.slashTrailMesh.visible = false;
    this.estusRingMesh.visible = false;
    this.estusFlaskMesh.visible = this.state === 'estus';
    this.swordPivot.visible = this.state !== 'estus';

    if (this.state === 'move') {
      const swingAmp = isSprinting ? 0.72 : this.isBlocking ? 0.35 : 0.52;
      leftLegRot = Math.sin(this.walkCycle) * swingAmp;
      rightLegRot = -Math.sin(this.walkCycle) * swingAmp;
      rightArmRotX = -0.15 + Math.sin(this.walkCycle) * (swingAmp * 0.45);
      leftArmRotX = -0.15 - Math.sin(this.walkCycle) * (swingAmp * 0.3);
      this.bodyGroup.rotation.x = isSprinting ? 0.16 : 0.05;
      capeFlutter = isSprinting ? 0.45 : 0.22 + Math.sin(this.walkCycle * 2) * 0.06;
    }

    if (this.isBlocking && (this.state === 'idle' || this.state === 'move')) {
      leftArmRotX = -1.05;
      leftArmRotY = -0.82;
      leftArmRotZ = -0.25;
      rightArmRotX = -0.35;
      swordRotX = 0.15;
    }

    if (this.state === 'roll') {
      const t = Math.min(1, this.stateTimer / ROLL_DURATION);
      // Forward somersault
      this.rollPivot.rotation.x = t * Math.PI * 2;
      leftLegRot = 0.6;
      rightLegRot = 0.6;
      leftArmRotX = -0.9;
      rightArmRotX = -0.9;
      capeFlutter = 0.65;
    } else if (this.state === 'attack_light') {
      const t = this.stateTimer;
      if (t < LIGHT_WINDUP) {
        const p = t / LIGHT_WINDUP;
        this.bodyGroup.rotation.y = THREE.MathUtils.lerp(0, -0.55, p);
        rightArmRotX = THREE.MathUtils.lerp(-0.2, -1.25, p);
        rightArmRotY = THREE.MathUtils.lerp(0, -0.65, p);
        swordRotX = 0.1;
      } else if (t <= LIGHT_ACTIVE_END) {
        const p = (t - LIGHT_WINDUP) / (LIGHT_ACTIVE_END - LIGHT_WINDUP);
        this.bodyGroup.rotation.y = THREE.MathUtils.lerp(-0.55, 0.75, p);
        rightArmRotX = -1.2;
        rightArmRotY = THREE.MathUtils.lerp(-0.85, 1.35, p);
        swordRotX = Math.PI * 0.45;
        swordRotY = -0.3;

        this.slashTrailMesh.visible = true;
        this.slashTrailMesh.scale.set(1, 1, 1);
        this.slashTrailMesh.rotation.z = THREE.MathUtils.lerp(-0.8, 0.8, p);
        this.slashTrailMat.color.setHex(0xddeeff);
        this.slashTrailMat.opacity = Math.sin(p * Math.PI) * 0.75;
      } else {
        const p = (t - LIGHT_ACTIVE_END) / (LIGHT_DURATION - LIGHT_ACTIVE_END);
        this.bodyGroup.rotation.y = THREE.MathUtils.lerp(0.75, 0, p);
        rightArmRotX = THREE.MathUtils.lerp(-1.1, -0.15, p);
        rightArmRotY = THREE.MathUtils.lerp(1.2, 0, p);
        if (p < 0.25) {
          this.slashTrailMesh.visible = true;
          this.slashTrailMat.opacity = (1 - p / 0.25) * 0.35;
        }
      }
      capeFlutter = 0.35;
    } else if (this.state === 'attack_heavy') {
      const t = this.stateTimer;
      if (t < HEAVY_WINDUP) {
        const p = t / HEAVY_WINDUP;
        this.bodyGroup.rotation.y = THREE.MathUtils.lerp(0, -0.75, p);
        this.bodyGroup.rotation.x = THREE.MathUtils.lerp(0, -0.12, p);
        rightArmRotX = THREE.MathUtils.lerp(-0.2, -2.35, p);
        rightArmRotY = THREE.MathUtils.lerp(0, -0.45, p);
        swordRotX = 0.2;
      } else if (t <= HEAVY_ACTIVE_END) {
        const p = (t - HEAVY_WINDUP) / (HEAVY_ACTIVE_END - HEAVY_WINDUP);
        this.bodyGroup.rotation.y = THREE.MathUtils.lerp(-0.75, 0.9, p);
        this.bodyGroup.rotation.x = THREE.MathUtils.lerp(-0.12, 0.22, p);
        rightArmRotX = THREE.MathUtils.lerp(-2.2, -0.75, p);
        rightArmRotY = THREE.MathUtils.lerp(-0.45, 1.35, p);
        swordRotX = Math.PI * 0.42;

        this.slashTrailMesh.visible = true;
        this.slashTrailMesh.scale.set(1.25, 1.25, 1.25);
        this.slashTrailMesh.rotation.z = THREE.MathUtils.lerp(-1.0, 0.9, p);
        this.slashTrailMat.color.setHex(0xffd288);
        this.slashTrailMat.opacity = Math.sin(p * Math.PI) * 0.9;
      } else {
        const p = (t - HEAVY_ACTIVE_END) / (HEAVY_DURATION - HEAVY_ACTIVE_END);
        this.bodyGroup.rotation.y = THREE.MathUtils.lerp(0.9, 0, p);
        this.bodyGroup.rotation.x = THREE.MathUtils.lerp(0.22, 0, p);
        rightArmRotX = THREE.MathUtils.lerp(-0.75, -0.15, p);
        rightArmRotY = THREE.MathUtils.lerp(1.2, 0, p);
        if (p < 0.25) {
          this.slashTrailMesh.visible = true;
          this.slashTrailMat.opacity = (1 - p / 0.25) * 0.4;
        }
      }
      capeFlutter = 0.45;
    } else if (this.state === 'estus') {
      const p = Math.min(1, this.stateTimer / ESTUS_DURATION);
      // Raise flask to visor
      const lift = Math.sin(Math.min(1, p * 1.3) * Math.PI);
      rightArmRotX = -0.35 - lift * 1.45;
      rightArmRotY = lift * 0.45;
      this.headGroup.rotation.x = -lift * 0.25;

      // Golden Estus glow ring
      if (this.stateTimer >= 0.22) {
        this.estusRingMesh.visible = true;
        const glowT = Math.min(1, (this.stateTimer - 0.22) / (ESTUS_DURATION - 0.22));
        const ringScale = 0.75 + glowT * 1.35;
        this.estusRingMesh.scale.set(ringScale, ringScale, 1);
        this.estusRingMesh.position.y = 0.1 + glowT * 1.1;
        this.estusRingMat.opacity = Math.sin(glowT * Math.PI) * 0.85;
      }
    } else if (this.state === 'stagger') {
      const p = Math.min(1, this.stateTimer / this.staggerDuration);
      const recoil = Math.sin(p * Math.PI) * 0.35;
      this.bodyGroup.rotation.x = -recoil;
      leftArmRotZ = 0.45;
      rightArmRotZ = -0.45;
    }

    this.leftLegPivot.rotation.x = leftLegRot;
    this.rightLegPivot.rotation.x = rightLegRot;
    this.leftArmPivot.rotation.set(leftArmRotX, leftArmRotY, leftArmRotZ);
    this.rightArmPivot.rotation.set(rightArmRotX, rightArmRotY, rightArmRotZ);
    this.swordPivot.rotation.set(swordRotX, swordRotY, 0);
    this.capeGroup.rotation.x = capeFlutter;
  }

  private animateDead(): void {
    const p = Math.min(1, this.stateTimer / 0.85);
    const eased = 1 - Math.pow(1 - p, 2);
    this.rollPivot.rotation.x = 0;
    this.bodyGroup.rotation.x = -eased * (Math.PI * 0.48);
    this.bodyGroup.position.y = -0.92 - eased * 0.48;
    this.leftArmPivot.rotation.set(-0.3, 0, 0.5 * eased);
    this.rightArmPivot.rotation.set(-0.3, 0, -0.5 * eased);
    this.setArmorEmissive(0x000000, 0, 1.0);
  }
}
