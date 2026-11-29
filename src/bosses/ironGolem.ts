import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type IronGolemState =
  | 'idle'
  | 'chase'
  | 'axe_cleave'
  | 'overhead_smash'
  | 'stomp_slam'
  | 'wind_slash'
  | 'recover'
  | 'staggered'
  | 'dead';

type AttackKind = 'axe_cleave' | 'overhead_smash' | 'stomp_slam' | 'wind_slash';

const CHASE_SPEED_P1 = 3.1;
const CHASE_SPEED_P2 = 3.6;
const TURN_SPEED_P1 = 2.1;
const TURN_SPEED_P2 = 2.6;

const POISE_THRESHOLD = 250;
const STAGGER_DURATION = 2.5;
const STAGGER_DAMAGE_MULT = 1.25;

const WIND_BLADE_SPEED = 18.0;
const WIND_BLADE_LIFETIME = 1.4;
const ARENA_MIN_X = -14.5;
const ARENA_MAX_X = 14.5;
const ARENA_MIN_Z = -17.5;
const ARENA_MAX_Z = 17.5;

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
 * Iron Golem (Gólem de Hierro) boss implementation.
 * ~5.6 units tall armored iron colossus of Sen's Fortress wielding the Golem Axe.
 * Features poise stagger at 250 poise damage and the signature ranged Wind Blade slash.
 */
export class IronGolem implements IBoss {
  public readonly id = 'iron_golem' as const;
  public readonly name = 'Gólem de Hierro';
  public readonly arenaTheme = 'sen' as const;
  public readonly group: THREE.Group;
  public readonly maxHp = 1150;

  public hp = 1150;
  public phase: 1 | 2 = 1;
  public isDead = false;

  private readonly position: THREE.Vector3;
  private readonly radius = 1.75;
  private rotationY = 0;
  private state: IronGolemState = 'idle';
  private activeHitbox: AttackHitbox;
  private windHitbox: AttackHitbox;

  // Rig pivots
  private bodyPivot: THREE.Group;
  private torsoGroup: THREE.Group;
  private headGroup: THREE.Group;
  private leftLegPivot: THREE.Group;
  private rightLegPivot: THREE.Group;
  private leftArmPivot: THREE.Group;
  private rightArmPivot: THREE.Group;
  private axePivot: THREE.Group;
  private axeTipAnchor: THREE.Object3D;

  // Visual FX meshes & materials
  private armorMaterials: THREE.MeshStandardMaterial[] = [];
  private chestCoreMat: THREE.MeshStandardMaterial;
  private visorSlitMat: THREE.MeshStandardMaterial;
  private axeEdgeMat: THREE.MeshStandardMaterial;
  private glintMesh: THREE.Mesh;
  private glintMat: THREE.MeshBasicMaterial;

  // World-space Wind Blade projectile
  private windBladeMesh: THREE.Group;
  private windBladeMaterials: THREE.MeshBasicMaterial[] = [];
  private windActive = false;
  private windTimer = 0;
  private readonly windPos = new THREE.Vector3();
  private readonly windDir = new THREE.Vector3(0, 0, 1);

  // World-space shockwave ring
  private shockwaveMesh: THREE.Mesh;
  private shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.5;
  private shockwaveMaxRadius = 2.9;

  // Combat, poise & AI timers
  private poiseDamage = 0;
  private pendingStaggerCue = false;
  private stateTimer = 0;
  private recoverDuration = 0.85;
  private walkCycle = 0;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private windCooldown = 2.0;
  private chaseMinTimer = 0;
  private lastAttack: AttackKind | null = null;
  private repeatCount = 0;
  private event1Fired = false;

  // Scratch vectors
  private readonly axeWorldPos = new THREE.Vector3();
  private readonly lockOnPos = new THREE.Vector3();
  private readonly impactPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.activeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.65,
      damage: 34,
      staminaDamage: 40,
      knockback: 8.0,
      hitId: 0,
    };

    this.windHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.45,
      damage: 30,
      staminaDamage: 34,
      knockback: 7.5,
      isShockwave: false,
      hitId: 0,
    };

    // Gunmetal & forged iron materials (low-poly flat-shaded plates)
    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x3f444c,
      roughness: 0.56,
      metalness: 0.78,
      flatShading: true,
    });
    const darkIronMat = new THREE.MeshStandardMaterial({
      color: 0x262930,
      roughness: 0.62,
      metalness: 0.74,
      flatShading: true,
    });
    const weatheredSteelMat = new THREE.MeshStandardMaterial({
      color: 0x59606b,
      roughness: 0.44,
      metalness: 0.85,
      flatShading: true,
    });
    const brassTrimMat = new THREE.MeshStandardMaterial({
      color: 0x6b5c43,
      roughness: 0.5,
      metalness: 0.72,
      flatShading: true,
    });
    this.armorMaterials.push(gunmetalMat, darkIronMat, weatheredSteelMat, brassTrimMat);

    // Faint icy-amber inner core glow
    this.chestCoreMat = new THREE.MeshStandardMaterial({
      color: 0xd9e8f5,
      emissive: 0xffb366,
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.1,
    });
    this.visorSlitMat = new THREE.MeshStandardMaterial({
      color: 0x0b0c10,
      emissive: 0x99ccff,
      emissiveIntensity: 0.45,
      roughness: 0.3,
      metalness: 0.4,
    });
    this.axeEdgeMat = new THREE.MeshStandardMaterial({
      color: 0x76808d,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.34,
      metalness: 0.9,
      flatShading: true,
    });

    // Rig hierarchy
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 2.35, 0);
    this.bodyPivot.add(this.torsoGroup);

    // --- LEGS & GREAVES ---
    const buildLeg = (side: -1 | 1): THREE.Group => {
      const legPivot = new THREE.Group();
      legPivot.position.set(side * 0.68, 2.28, 0);

      // Thigh cuisse
      const thigh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.36, 1.05, 6),
        gunmetalMat
      );
      thigh.position.set(0, -0.5, 0);
      thigh.castShadow = true;
      legPivot.add(thigh);

      // Layered knee poleyn
      const knee = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.36, 0),
        weatheredSteelMat
      );
      knee.scale.set(1.05, 0.9, 1.15);
      knee.position.set(0, -1.02, 0.14);
      knee.castShadow = true;
      legPivot.add(knee);

      // Thick armored greave
      const greave = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.44, 1.02, 6),
        darkIronMat
      );
      greave.position.set(0, -1.56, 0);
      greave.castShadow = true;
      legPivot.add(greave);

      // Greave front ridge
      const shinPlate = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.88, 0.24),
        gunmetalMat
      );
      shinPlate.position.set(0, -1.55, 0.28);
      shinPlate.castShadow = true;
      legPivot.add(shinPlate);

      // Heavy iron sabaton / foot
      const foot = new THREE.Mesh(
        new THREE.BoxGeometry(0.68, 0.36, 0.96),
        darkIronMat
      );
      foot.position.set(0, -2.1, 0.16);
      foot.castShadow = true;
      legPivot.add(foot);

      const toeGuard = new THREE.Mesh(
        new THREE.ConeGeometry(0.36, 0.44, 4),
        weatheredSteelMat
      );
      toeGuard.rotation.x = Math.PI * 0.5;
      toeGuard.rotation.y = Math.PI * 0.25;
      toeGuard.position.set(0, -2.12, 0.72);
      legPivot.add(toeGuard);

      return legPivot;
    };

    this.leftLegPivot = buildLeg(-1);
    this.rightLegPivot = buildLeg(1);
    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    // --- PELVIS & TASSESTS ---
    const pelvis = new THREE.Mesh(
      new THREE.CylinderGeometry(0.92, 0.82, 0.56, 7),
      darkIronMat
    );
    pelvis.position.set(0, -0.05, 0);
    pelvis.castShadow = true;
    this.torsoGroup.add(pelvis);

    const waistBelt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.98, 0.98, 0.22, 8),
      brassTrimMat
    );
    waistBelt.position.set(0, 0.22, 0);
    this.torsoGroup.add(waistBelt);

    for (const side of [-1, 1] as const) {
      const tasset = new THREE.Mesh(
        new THREE.BoxGeometry(0.68, 0.78, 0.86),
        gunmetalMat
      );
      tasset.position.set(side * 0.74, -0.22, 0.04);
      tasset.rotation.z = side * -0.18;
      tasset.castShadow = true;
      this.torsoGroup.add(tasset);
    }

    // --- MASSIVE FACETED TORSO & INNER CORE ---
    const abdomen = new THREE.Mesh(
      new THREE.CylinderGeometry(1.06, 0.86, 0.85, 7),
      darkIronMat
    );
    abdomen.position.set(0, 0.65, 0);
    abdomen.castShadow = true;
    this.torsoGroup.add(abdomen);

    const chestBlock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(1.28, 0),
      gunmetalMat
    );
    chestBlock.scale.set(1.18, 1.05, 0.84);
    chestBlock.position.set(0, 1.48, 0);
    chestBlock.castShadow = true;
    this.torsoGroup.add(chestBlock);

    // Faceted chest armor plates framing the glowing core cavity
    for (const side of [-1, 1] as const) {
      const pecPlate = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 0.92, 0.44),
        weatheredSteelMat
      );
      pecPlate.position.set(side * 0.58, 1.54, 0.74);
      pecPlate.rotation.y = side * -0.22;
      pecPlate.rotation.z = side * 0.1;
      pecPlate.castShadow = true;
      this.torsoGroup.add(pecPlate);
    }

    // Collar gorget & back hump armor
    const gorget = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.94, 0.36, 7),
      darkIronMat
    );
    gorget.position.set(0, 2.24, 0.04);
    this.torsoGroup.add(gorget);

    const backPlate = new THREE.Mesh(
      new THREE.BoxGeometry(1.62, 1.25, 0.55),
      darkIronMat
    );
    backPlate.position.set(0, 1.56, -0.68);
    backPlate.castShadow = true;
    this.torsoGroup.add(backPlate);

    // Sunken chest core cavity + icy-amber core
    const coreRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.36, 0.08, 6, 8),
      brassTrimMat
    );
    coreRing.position.set(0, 1.48, 0.84);
    this.torsoGroup.add(coreRing);

    const coreCrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      this.chestCoreMat
    );
    coreCrystal.scale.set(0.9, 1.2, 0.6);
    coreCrystal.position.set(0, 1.48, 0.86);
    this.torsoGroup.add(coreCrystal);

    const coreIcyHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.26, 0.35, 12),
      new THREE.MeshBasicMaterial({
        color: 0xaad8ff,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    coreIcyHalo.position.set(0, 1.48, 0.92);
    this.torsoGroup.add(coreIcyHalo);

    // --- ARMORED HELM (~5.6 units tall at crown) ---
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 2.58, 0.08);
    this.torsoGroup.add(this.headGroup);

    const helmBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.48, 0.72, 7),
      gunmetalMat
    );
    helmBase.position.set(0, 0.34, 0);
    helmBase.castShadow = true;
    this.headGroup.add(helmBase);

    const helmDome = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.46, 0),
      weatheredSteelMat
    );
    helmDome.scale.set(0.96, 0.95, 1.05);
    helmDome.position.set(0, 0.64, 0);
    this.headGroup.add(helmDome);

    // Iconic crested iron ridge atop helm (reaches ~5.65 total height)
    const helmCrest = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.38, 0.74),
      darkIronMat
    );
    helmCrest.position.set(0, 0.9, -0.02);
    this.headGroup.add(helmCrest);

    // Dark visor faceplate + horizontal eye slit
    const faceplate = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.48, 0.24),
      darkIronMat
    );
    faceplate.position.set(0, 0.36, 0.38);
    this.headGroup.add(faceplate);

    const visorSlit = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.08, 0.12),
      this.visorSlitMat
    );
    visorSlit.position.set(0, 0.44, 0.48);
    this.headGroup.add(visorSlit);

    // --- BROAD LAYERED PAULDRONS & HEAVY ARMS ---
    const buildArm = (side: -1 | 1): THREE.Group => {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 1.62, 1.98, 0);

      // 3-tier layered pauldron
      const pauldronUpper = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.68, 0),
        weatheredSteelMat
      );
      pauldronUpper.scale.set(1.15, 0.78, 1.1);
      pauldronUpper.position.set(side * 0.12, 0.18, 0);
      pauldronUpper.castShadow = true;
      armPivot.add(pauldronUpper);

      const pauldronMid = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.38, 0.98),
        gunmetalMat
      );
      pauldronMid.position.set(side * 0.22, -0.14, 0);
      pauldronMid.rotation.z = side * -0.25;
      pauldronMid.castShadow = true;
      armPivot.add(pauldronMid);

      const pauldronRidge = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 0.52, 4),
        brassTrimMat
      );
      pauldronRidge.position.set(side * 0.25, 0.62, 0);
      pauldronRidge.rotation.z = side * -0.28;
      armPivot.add(pauldronRidge);

      // Upper arm
      const upperArm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.28, 0.92, 6),
        darkIronMat
      );
      upperArm.position.set(side * 0.1, -0.64, 0);
      upperArm.castShadow = true;
      armPivot.add(upperArm);

      // Elbow guard
      const elbow = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.3, 0),
        weatheredSteelMat
      );
      elbow.position.set(side * 0.1, -1.1, -0.06);
      armPivot.add(elbow);

      // Heavy iron gauntlet forearm
      const forearm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.38, 1.02, 6),
        gunmetalMat
      );
      forearm.position.set(side * 0.1, -1.62, 0.12);
      forearm.rotation.x = -0.22;
      forearm.castShadow = true;
      armPivot.add(forearm);

      // Gauntlet cuff + clenched fist
      const fist = new THREE.Mesh(
        new THREE.BoxGeometry(0.48, 0.46, 0.52),
        darkIronMat
      );
      fist.position.set(side * 0.1, -2.18, 0.24);
      fist.castShadow = true;
      armPivot.add(fist);

      return armPivot;
    };

    this.leftArmPivot = buildArm(-1);
    this.rightArmPivot = buildArm(1);
    this.torsoGroup.add(this.leftArmPivot, this.rightArmPivot);

    // --- HUGE GOLEM AXE (attached to right hand) ---
    this.axePivot = new THREE.Group();
    this.axePivot.position.set(0.1, -2.18, 0.28);
    this.rightArmPivot.add(this.axePivot);

    // Long iron haft
    const haft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.11, 4.3, 7),
      darkIronMat
    );
    haft.rotation.x = Math.PI * 0.5;
    haft.position.set(0, 0, 1.42);
    haft.castShadow = true;
    this.axePivot.add(haft);

    // Pommel cap
    const pommel = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.2, 0),
      brassTrimMat
    );
    pommel.position.set(0, 0, -0.74);
    this.axePivot.add(pommel);

    // Axe head collar
    const axeCollar = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.44, 0.52),
      gunmetalMat
    );
    axeCollar.position.set(0, 0, 3.05);
    this.axePivot.add(axeCollar);

    // Massive curved steel battle-axe blade (extruded crescent profile)
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, -0.28);
    bladeShape.lineTo(0.82, -0.92);
    bladeShape.quadraticCurveTo(1.38, -0.2, 1.24, 0.72);
    bladeShape.lineTo(0.62, 1.22);
    bladeShape.lineTo(0.05, 0.34);
    bladeShape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 1,
    });
    bladeGeo.center();

    const axeBlade = new THREE.Mesh(bladeGeo, this.axeEdgeMat);
    axeBlade.rotation.y = Math.PI * 0.5;
    axeBlade.rotation.z = -Math.PI * 0.5;
    axeBlade.position.set(0, -0.58, 3.12);
    axeBlade.castShadow = true;
    this.axePivot.add(axeBlade);

    // Back spike / counterweight
    const backSpike = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.62, 4),
      weatheredSteelMat
    );
    backSpike.position.set(0, 0.52, 3.08);
    this.axePivot.add(backSpike);

    // Anchor at the sweeping axe blade edge for strict hitbox sync
    this.axeTipAnchor = new THREE.Object3D();
    this.axeTipAnchor.position.set(0, -0.88, 3.35);
    this.axePivot.add(this.axeTipAnchor);

    // Windup glint mesh on the axe blade
    this.glintMat = new THREE.MeshBasicMaterial({
      color: 0xffd08a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glintMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.82, 1),
      this.glintMat
    );
    this.glintMesh.position.copy(this.axeTipAnchor.position);
    this.glintMesh.visible = false;
    this.axePivot.add(this.glintMesh);

    // --- WORLD-SPACE WIND BLADE PROJECTILE ---
    this.windBladeMesh = new THREE.Group();

    const outerBladeGeo = new THREE.RingGeometry(1.15, 2.1, 20, 1, -Math.PI * 0.42, Math.PI * 0.84);
    const outerBladeMat = new THREE.MeshBasicMaterial({
      color: 0x8be8ff,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerBlade = new THREE.Mesh(outerBladeGeo, outerBladeMat);
    outerBlade.rotation.x = Math.PI * 0.5;
    outerBlade.rotation.z = -Math.PI * 0.5;
    this.windBladeMesh.add(outerBlade);

    const innerBladeGeo = new THREE.RingGeometry(1.45, 1.92, 20, 1, -Math.PI * 0.36, Math.PI * 0.72);
    const innerBladeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerBlade = new THREE.Mesh(innerBladeGeo, innerBladeMat);
    innerBlade.rotation.x = Math.PI * 0.5;
    innerBlade.rotation.z = -Math.PI * 0.5;
    innerBlade.position.y = 0.04;
    this.windBladeMesh.add(innerBlade);

    // Slight diagonal tilt for dynamic wind-slash arc look
    const crossArc = new THREE.Mesh(outerBladeGeo.clone(), outerBladeMat);
    crossArc.rotation.x = Math.PI * 0.5 + 0.28;
    crossArc.rotation.z = -Math.PI * 0.5;
    this.windBladeMesh.add(crossArc);

    this.windBladeMaterials.push(outerBladeMat, innerBladeMat);
    this.windBladeMesh.visible = false;
    scene.add(this.windBladeMesh);

    // --- WORLD-SPACE SHOCKWAVE RING ---
    const shockGeo = new THREE.RingGeometry(0.62, 1.0, 32);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: 0xc2d8ee,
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
    this.lockOnPos.set(this.position.x, this.position.y + 3.0, this.position.z);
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
    const list: AttackHitbox[] = [];
    if (this.activeHitbox.active) list.push(this.activeHitbox);
    if (this.windHitbox.active) list.push(this.windHitbox);
    return list;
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

    this.poiseDamage = 0;
    this.pendingStaggerCue = false;
    this.state = 'chase';
    this.stateTimer = 0;
    this.walkCycle = 0;
    this.hitFlashTimer = 0;
    this.windCooldown = 2.0;
    this.chaseMinTimer = 0.45;
    this.lastAttack = null;
    this.repeatCount = 0;
    this.event1Fired = false;

    this.activeHitbox.active = false;
    this.activeHitbox.hitId = 0;
    this.activeHitbox.isShockwave = false;

    this.deactivateWindBlade();

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;

    this.glintMesh.visible = false;
    this.glintMat.opacity = 0;
    this.axeEdgeMat.emissive.setHex(0x000000);
    this.axeEdgeMat.emissiveIntensity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0.08, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);
    this.leftLegPivot.rotation.set(0, 0, 0);
    this.rightLegPivot.rotation.set(0, 0, 0);
    this.leftArmPivot.rotation.set(-0.22, 0, 0.2);
    this.rightArmPivot.rotation.set(-0.32, 0, -0.18);
    this.axePivot.rotation.set(0.28, 0, 0);

    this.chestCoreMat.emissiveIntensity = 1.35;
    this.visorSlitMat.emissiveIntensity = 0.45;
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
    this.updateShockwaveVisual(clampedDt);
    this.updateWindBladeProjectile(clampedDt);

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - clampedDt);
    }

    if (this.isDead || this.state === 'dead') {
      this.isDead = true;
      this.state = 'dead';
      this.activeHitbox.active = false;
      this.deactivateWindBlade();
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
        new THREE.Vector3(this.position.x, 3.6, this.position.z),
        0xffc178,
        26,
        6.5
      );
    }

    if (this.windCooldown > 0) {
      this.windCooldown = Math.max(0, this.windCooldown - clampedDt);
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));

    const recoverScale = this.phase === 2 ? 0.85 : 1.0;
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

        if (dist > 3.2) {
          const moveSpeed = this.phase === 2 ? CHASE_SPEED_P2 : CHASE_SPEED_P1;
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * moveSpeed * clampedDt;
          this.position.z += fwdZ * moveSpeed * clampedDt;
          this.walkCycle += clampedDt * (this.phase === 2 ? 4.4 : 3.8);
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'staggered': {
        this.activeHitbox.active = false;
        this.activeHitbox.isShockwave = false;
        if (this.pendingStaggerCue) {
          this.pendingStaggerCue = false;
          sound.playBossSlam();
          onParticle?.(
            new THREE.Vector3(this.position.x, 1.2, this.position.z),
            0xa8b4c0,
            22,
            5.5
          );
        }

        this.stateTimer += clampedDt;
        if (this.stateTimer >= STAGGER_DURATION) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = 0.3;
        }
        break;
      }

      case 'axe_cleave': {
        // Windup 0.00..0.78s (NO hitbox)
        // Wide iron sweep 0.78..1.08s (hitbox active 0.82..1.06s at axeTipAnchor)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.54) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.4 * clampedDt);
        }

        if (!this.event1Fired && t >= 0.78) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        const active = t >= 0.82 && t <= 1.06;
        this.activeHitbox.active = active;
        if (active) {
          useAxeWorldHitbox = true;
          this.activeHitbox.radius = 1.65;
          this.activeHitbox.damage = 34;
          this.activeHitbox.staminaDamage = 40;
          this.activeHitbox.knockback = 8.0;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.08) {
          this.enterRecover(0.85 * recoverScale);
        }
        break;
      }

      case 'overhead_smash': {
        // Windup 0.00..0.84s (NO hitbox)
        // Downswing 0.84..1.00s (NO hitbox until 0.99s)
        // Impact & active hitbox ONLY at 0.99..1.12s (~3.4 units ahead)
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.60) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.3 * clampedDt);
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        this.impactPos.set(
          this.position.x + fwdX * 3.4,
          0.1,
          this.position.z + fwdZ * 3.4
        );

        if (!this.event1Fired && t >= 0.99) {
          this.event1Fired = true;
          sound.playBossSlam();
          this.spawnShockwave(this.impactPos, 2.7, 0.46);
          onShockwave?.(this.impactPos.clone(), 2.7, 0.85);
          onParticle?.(this.impactPos.clone(), 0xb0bac4, 20, 6.0);
        }

        const active = t >= 0.99 && t <= 1.12;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.impactPos.x, 0.9, this.impactPos.z);
          this.activeHitbox.radius = 2.1;
          this.activeHitbox.damage = 42;
          this.activeHitbox.staminaDamage = 48;
          this.activeHitbox.knockback = 9.5;
          this.activeHitbox.isShockwave = false;
        }

        if (t >= 1.14) {
          this.enterRecover(0.95 * recoverScale);
        }
        break;
      }

      case 'stomp_slam': {
        // Raises right leg 0.00..0.62s (NO hitbox)
        // Crushes foot down at 0.62s; hitbox active 0.62..0.76s
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.40) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 2.8 * clampedDt);
        }

        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        const rightX = Math.cos(this.rotationY);
        const rightZ = -Math.sin(this.rotationY);
        this.impactPos.set(
          this.position.x + fwdX * 0.8 + rightX * 0.45,
          0.1,
          this.position.z + fwdZ * 0.8 + rightZ * 0.45
        );

        if (!this.event1Fired && t >= 0.62) {
          this.event1Fired = true;
          sound.playBossSlam();
          this.spawnShockwave(this.impactPos, 2.9, 0.48);
          onShockwave?.(this.impactPos.clone(), 2.9, 0.85);
          onParticle?.(this.impactPos.clone(), 0x9aa4ae, 22, 6.2);
        }

        const active = t >= 0.62 && t <= 0.76;
        this.activeHitbox.active = active;
        if (active) {
          this.activeHitbox.origin.set(this.impactPos.x, 0.7, this.impactPos.z);
          this.activeHitbox.radius = 2.8;
          this.activeHitbox.damage = 32;
          this.activeHitbox.staminaDamage = 38;
          this.activeHitbox.knockback = 9.0;
          this.activeHitbox.isShockwave = true;
        }

        if (t >= 0.78) {
          this.enterRecover(0.75 * recoverScale);
        }
        break;
      }

      case 'wind_slash': {
        // Windup 0.00..0.75s: axe glows cyan-white, aims at player (NO hitbox)
        // At 0.75s: swings axe & launches Wind Blade projectile toward player
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.72) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.6 * clampedDt);
        }

        this.activeHitbox.active = false;

        if (!this.event1Fired && t >= 0.75) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
          this.launchWindBlade(playerPos);
          onParticle?.(
            new THREE.Vector3(
              this.position.x + Math.sin(this.rotationY) * 2.1,
              1.6,
              this.position.z + Math.cos(this.rotationY) * 2.1
            ),
            0x9beeff,
            16,
            6.0
          );
        }

        if (t >= 0.96) {
          this.windCooldown = this.phase === 2 ? 2.6 : 3.4;
          this.enterRecover(0.80 * recoverScale);
        }
        break;
      }

      case 'recover': {
        this.activeHitbox.active = false;
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.22 : 0.35;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;
    this.updateVisuals(clampedDt);
    this.group.updateMatrixWorld(true);

    // Sync melee hitbox strictly to axe blade anchor world pos during axe_cleave active window
    if (useAxeWorldHitbox && this.activeHitbox.active) {
      this.axeTipAnchor.getWorldPosition(this.axeWorldPos);
      this.activeHitbox.origin.set(this.axeWorldPos.x, 1.0, this.axeWorldPos.z);
    }
  }

  public takeDamage(amount: number, isHeavy: boolean, _targetId?: string): boolean {
    if (this.isDead || this.state === 'dead') return false;

    const effectiveDamage =
      this.state === 'staggered' ? amount * STAGGER_DAMAGE_MULT : amount;

    this.hp = Math.max(0, this.hp - effectiveDamage);
    this.hitFlashTimer = isHeavy ? 0.18 : 0.11;

    if (this.hp <= 0) {
      this.hp = 0;
      this.isDead = true;
      this.state = 'dead';
      this.stateTimer = 0;
      this.activeHitbox.active = false;
      this.deactivateWindBlade();
      this.glintMesh.visible = false;
      return true;
    }

    // Poise accumulation only when not already staggered
    if (this.state !== 'staggered') {
      this.poiseDamage += isHeavy ? amount * 1.5 : amount;
      if (this.poiseDamage >= POISE_THRESHOLD) {
        this.poiseDamage = 0;
        this.state = 'staggered';
        this.stateTimer = 0;
        this.activeHitbox.active = false;
        this.activeHitbox.isShockwave = false;
        this.glintMesh.visible = false;
        this.pendingStaggerCue = true;
      }
    }

    return false;
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.windBladeMesh);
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
    disposeObject(this.windBladeMesh);
    disposeObject(this.shockwaveMesh);
  }

  private trySelectAttack(dist: number, angleDiff: number): void {
    let chosen: AttackKind | null = null;

    if (dist < 3.6) {
      if (this.lastAttack === 'stomp_slam' && this.repeatCount >= 2) {
        chosen = 'axe_cleave';
      } else {
        chosen = Math.random() < 0.65 ? 'stomp_slam' : 'axe_cleave';
      }
    } else if (
      dist >= 6.5 &&
      dist <= 15.0 &&
      angleDiff < 1.15 &&
      this.windCooldown <= 0
    ) {
      chosen = 'wind_slash';
    } else if (dist < 6.8) {
      chosen = Math.random() < 0.54 ? 'axe_cleave' : 'overhead_smash';
      if (chosen === this.lastAttack && this.repeatCount >= 2) {
        chosen = chosen === 'axe_cleave' ? 'overhead_smash' : 'axe_cleave';
      }
    } else if (dist < 7.2 && angleDiff < 1.05) {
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
    this.event1Fired = false;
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

  private launchWindBlade(playerPos: THREE.Vector3): void {
    const fwdX = Math.sin(this.rotationY);
    const fwdZ = Math.cos(this.rotationY);
    const spawnX = this.position.x + fwdX * 1.9;
    const spawnZ = this.position.z + fwdZ * 1.9;

    const toPlayerX = playerPos.x - spawnX;
    const toPlayerZ = playerPos.z - spawnZ;
    const len = Math.hypot(toPlayerX, toPlayerZ);

    if (len > 0.05) {
      this.windDir.set(toPlayerX / len, 0, toPlayerZ / len);
    } else {
      this.windDir.set(fwdX, 0, fwdZ);
    }

    this.windPos.set(spawnX, 1.35, spawnZ);
    this.windActive = true;
    this.windTimer = 0;

    this.windBladeMesh.position.copy(this.windPos);
    this.windBladeMesh.rotation.set(0, Math.atan2(this.windDir.x, this.windDir.z), 0);
    this.windBladeMesh.scale.setScalar(1.0);
    this.windBladeMesh.visible = true;
    this.windBladeMaterials[0].opacity = 0.85;
    this.windBladeMaterials[1].opacity = 0.95;

    this.windHitbox.active = true;
    this.windHitbox.origin.set(this.windPos.x, 1.2, this.windPos.z);
    this.windHitbox.radius = 1.45;
    this.windHitbox.damage = 30;
    this.windHitbox.staminaDamage = 34;
    this.windHitbox.knockback = 7.5;
    this.windHitbox.isShockwave = false;
    this.windHitbox.hitId = ++this.hitIdCounter;
  }

  private updateWindBladeProjectile(dt: number): void {
    if (!this.windActive) return;

    this.windTimer += dt;
    this.windPos.x += this.windDir.x * WIND_BLADE_SPEED * dt;
    this.windPos.z += this.windDir.z * WIND_BLADE_SPEED * dt;

    this.windBladeMesh.position.copy(this.windPos);
    const pulse = 1.0 + Math.sin(this.windTimer * 22) * 0.06;
    this.windBladeMesh.scale.set(pulse, 1.0, pulse);

    this.windHitbox.origin.set(this.windPos.x, 1.2, this.windPos.z);

    const outOfBounds =
      this.windPos.x <= ARENA_MIN_X ||
      this.windPos.x >= ARENA_MAX_X ||
      this.windPos.z <= ARENA_MIN_Z ||
      this.windPos.z >= ARENA_MAX_Z;

    if (outOfBounds || this.windTimer >= WIND_BLADE_LIFETIME) {
      this.deactivateWindBlade();
      return;
    }

    if (this.windTimer > WIND_BLADE_LIFETIME - 0.25) {
      const fade = Math.max(0, (WIND_BLADE_LIFETIME - this.windTimer) / 0.25);
      this.windBladeMaterials[0].opacity = 0.85 * fade;
      this.windBladeMaterials[1].opacity = 0.95 * fade;
    }
  }

  private deactivateWindBlade(): void {
    this.windActive = false;
    this.windTimer = 0;
    this.windBladeMesh.visible = false;
    this.windHitbox.active = false;
  }

  private spawnShockwave(pos: THREE.Vector3, maxRadius: number, duration: number): void {
    this.shockwaveActive = true;
    this.shockwaveTimer = 0;
    this.shockwaveDuration = duration;
    this.shockwaveMaxRadius = maxRadius;
    this.shockwaveMesh.position.set(pos.x, 0.08, pos.z);
    this.shockwaveMesh.scale.set(0.4, 0.4, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMat.opacity = 0.9;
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

  private setArmorEmissive(colorHex: number, intensity: number): void {
    for (const mat of this.armorMaterials) {
      mat.emissive.setHex(colorHex);
      mat.emissiveIntensity = intensity;
    }
  }

  private updateVisuals(dt: number): void {
    if (this.hitFlashTimer > 0) {
      this.setArmorEmissive(0xbbe0ff, 0.85);
    } else if (this.state === 'staggered') {
      this.setArmorEmissive(0x281e12, 0.16);
    } else if (this.phase === 2) {
      this.setArmorEmissive(0x4a2608, 0.22 + Math.sin(performance.now() * 0.008) * 0.1);
    } else {
      this.setArmorEmissive(0x000000, 0);
    }

    const corePulse = Math.sin(performance.now() * 0.006) * 0.25;
    this.chestCoreMat.emissiveIntensity =
      this.phase === 2 ? 2.95 + corePulse : 1.35 + corePulse * 0.4;
    this.visorSlitMat.emissiveIntensity = this.phase === 2 ? 1.15 : 0.45;

    // Default neutral colossus stance
    let bodyY = 0;
    let bodyRotX = 0;
    let torsoRotX = 0.08;
    let torsoRotY = 0;
    let headRotX = 0;
    let leftLegRot = 0;
    let rightLegRot = 0;
    let leftArmRotX = -0.22;
    let leftArmRotY = 0;
    let leftArmRotZ = 0.2;
    let rightArmRotX = -0.32;
    let rightArmRotY = 0;
    let rightArmRotZ = -0.18;
    let axeRotX = 0.28;
    let axeRotZ = 0;
    let glintOpacity = 0;
    let glintScale = 0.85;
    let glintColor = 0xffd08a;
    let axeGlowIntensity = 0;

    const t = this.stateTimer;

    if (this.state === 'chase') {
      const stride = Math.sin(this.walkCycle);
      leftLegRot = stride * 0.36;
      rightLegRot = -stride * 0.36;
      bodyY = Math.abs(stride) * 0.06;
      torsoRotX = 0.1 + Math.abs(stride) * 0.05;
      torsoRotY = stride * 0.06;
      leftArmRotX = -0.24 - stride * 0.22;
      rightArmRotX = -0.34 + stride * 0.16;
    } else if (this.state === 'staggered') {
      // Kneel & lean back off-balance for 2.5s
      const enterP = Math.min(1, t / 0.22);
      const recoverP = t > STAGGER_DURATION - 0.35 ? (t - (STAGGER_DURATION - 0.35)) / 0.35 : 0;
      const sway = Math.sin(t * 5.2) * 0.05 * (1 - recoverP);
      const depth = enterP * (1 - recoverP * 0.7);

      bodyY = -0.82 * depth;
      bodyRotX = -0.18 * depth;
      torsoRotX = -0.26 * depth + sway;
      headRotX = 0.34 * depth;
      leftLegRot = -0.78 * depth;
      rightLegRot = 0.52 * depth;
      leftArmRotX = -0.45 * depth;
      leftArmRotZ = 0.48 * depth + 0.18;
      rightArmRotX = 0.18 * depth;
      rightArmRotZ = -0.42 * depth - 0.14;
      axeRotX = 0.55;
      this.chestCoreMat.emissiveIntensity = 0.55 + Math.sin(t * 14) * 0.3;
    } else if (this.state === 'axe_cleave') {
      if (t < 0.78) {
        const p = t / 0.78;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotY = THREE.MathUtils.lerp(0, -1.05, ease);
        rightArmRotX = -1.2;
        rightArmRotY = THREE.MathUtils.lerp(0, -1.22, ease);
        rightArmRotZ = -0.42;
        axeRotZ = 0.85;
        glintOpacity = Math.sin(p * Math.PI) * 0.88;
        glintScale = 0.9 + p * 0.65;
      } else {
        const p = Math.min(1, (t - 0.78) / 0.30);
        torsoRotY = THREE.MathUtils.lerp(-1.05, 1.18, p);
        rightArmRotX = -1.32;
        rightArmRotY = THREE.MathUtils.lerp(-1.22, 1.68, p);
        rightArmRotZ = -0.22;
        axeRotZ = 1.25;
        glintOpacity = (1 - p) * 0.6;
      }
    } else if (this.state === 'overhead_smash') {
      if (t < 0.84) {
        const p = t / 0.84;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(0.08, -0.26, ease);
        rightArmRotX = THREE.MathUtils.lerp(-0.32, -2.9, ease);
        rightArmRotZ = THREE.MathUtils.lerp(-0.18, 0.22, ease);
        leftArmRotX = THREE.MathUtils.lerp(-0.22, -1.55, ease);
        axeRotX = THREE.MathUtils.lerp(0.28, -0.18, ease);
        glintOpacity = Math.sin(p * Math.PI) * 0.9;
        glintScale = 0.95 + p * 0.75;
      } else if (t < 1.00) {
        const p = (t - 0.84) / 0.16;
        const ease = p * p;
        torsoRotX = THREE.MathUtils.lerp(-0.26, 0.5, ease);
        rightArmRotX = THREE.MathUtils.lerp(-2.9, -0.3, ease);
        rightArmRotZ = -0.04;
        leftArmRotX = THREE.MathUtils.lerp(-1.55, -0.45, ease);
        axeRotX = THREE.MathUtils.lerp(-0.18, 0.76, ease);
        glintOpacity = 0.7;
      } else {
        torsoRotX = 0.5;
        rightArmRotX = -0.3;
        rightArmRotZ = -0.04;
        leftArmRotX = -0.45;
        axeRotX = 0.76;
      }
    } else if (this.state === 'stomp_slam') {
      if (t < 0.62) {
        // Raises right leg high
        const p = t / 0.62;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotX = THREE.MathUtils.lerp(0.08, -0.22, ease);
        rightLegRot = THREE.MathUtils.lerp(0, -1.05, ease);
        leftLegRot = THREE.MathUtils.lerp(0, 0.12, ease);
        leftArmRotZ = THREE.MathUtils.lerp(0.2, 0.62, ease);
        rightArmRotZ = THREE.MathUtils.lerp(-0.18, -0.56, ease);
      } else {
        // Crushes foot into the iron floor
        const p = Math.min(1, (t - 0.62) / 0.10);
        bodyY = -0.16 * (1 - p * 0.35);
        torsoRotX = THREE.MathUtils.lerp(-0.22, 0.24, p);
        rightLegRot = THREE.MathUtils.lerp(-1.05, 0.22, p);
        leftLegRot = -0.1;
      }
    } else if (this.state === 'wind_slash') {
      glintColor = 0x8be8ff;
      if (t < 0.75) {
        const p = t / 0.75;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoRotY = THREE.MathUtils.lerp(0, -0.95, ease);
        rightArmRotX = -1.25;
        rightArmRotY = THREE.MathUtils.lerp(0, -1.15, ease);
        rightArmRotZ = -0.45;
        axeRotZ = 0.9;
        glintOpacity = 0.35 + p * 0.65;
        glintScale = 1.0 + p * 0.9;
        axeGlowIntensity = p * 2.2;
      } else {
        const p = Math.min(1, (t - 0.75) / 0.21);
        torsoRotY = THREE.MathUtils.lerp(-0.95, 1.15, p);
        rightArmRotX = -1.3;
        rightArmRotY = THREE.MathUtils.lerp(-1.15, 1.55, p);
        rightArmRotZ = -0.22;
        axeRotZ = 1.25;
        glintOpacity = (1 - p) * 0.85;
        axeGlowIntensity = (1 - p) * 1.8;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      torsoRotX = THREE.MathUtils.lerp(0.36, 0.08, p);
      rightArmRotX = THREE.MathUtils.lerp(-0.5, -0.32, p);
      axeRotX = THREE.MathUtils.lerp(0.55, 0.28, p);
    }

    const isAttacking =
      this.state === 'axe_cleave' ||
      this.state === 'overhead_smash' ||
      this.state === 'stomp_slam' ||
      this.state === 'wind_slash';

    const blend = isAttacking ? Math.min(1, dt * 32) : Math.min(1, dt * 11);

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, bodyRotX, blend);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, torsoRotX, blend);
    this.torsoGroup.rotation.y = THREE.MathUtils.lerp(this.torsoGroup.rotation.y, torsoRotY, blend);
    this.headGroup.rotation.x = THREE.MathUtils.lerp(this.headGroup.rotation.x, headRotX, blend);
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

    if (axeGlowIntensity > 0.01) {
      this.axeEdgeMat.emissive.setHex(0x7ae2ff);
      this.axeEdgeMat.emissiveIntensity = axeGlowIntensity;
    } else {
      this.axeEdgeMat.emissive.setHex(0x000000);
      this.axeEdgeMat.emissiveIntensity = 0;
    }

    this.glintMesh.visible = glintOpacity > 0.02;
    this.glintMat.color.setHex(glintColor);
    this.glintMat.opacity = glintOpacity;
    this.glintMesh.scale.setScalar(glintScale);
  }

  private animateDead(): void {
    const p = Math.min(1, this.stateTimer / 1.5);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.rotation.x = eased * (Math.PI * 0.47);
    this.bodyPivot.rotation.z = eased * 0.18;
    this.bodyPivot.position.y = eased * 0.65;
    this.leftArmPivot.rotation.set(-0.5, 0, 0.72 * eased);
    this.rightArmPivot.rotation.set(-0.5, 0, -0.72 * eased);
    this.chestCoreMat.emissiveIntensity = Math.max(0, 1.8 * (1 - p));
    this.visorSlitMat.emissiveIntensity = Math.max(0, 0.8 * (1 - p));
    this.axeEdgeMat.emissiveIntensity = 0;
    this.setArmorEmissive(0x000000, 0);
  }
}
