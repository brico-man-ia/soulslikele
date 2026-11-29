import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type PriscillaState =
  | 'idle'
  | 'chase'
  | 'scythe_sweep'
  | 'double_scythe'
  | 'frost_breath'
  | 'stagger'
  | 'recover'
  | 'dead';

type PriscillaAttackKind = 'scythe_sweep' | 'double_scythe' | 'frost_breath';

const STALK_SPEED_P1 = 4.9;
const STALK_SPEED_P2 = 6.3;
const TURN_SPEED_P1 = 3.8;
const TURN_SPEED_P2 = 4.9;

const INVIS_OPACITY = 0.08;
const INVIS_COOLDOWN = 10.0;
const INVIS_POISE_THRESHOLD = 110;
const FOOTPRINT_INTERVAL = 0.38;
const STAGGER_DURATION = 0.7;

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

interface FadeMaterialEntry {
  mat: THREE.MeshStandardMaterial;
  baseOpacity: number;
  baseEmissive: THREE.Color;
  baseEmissiveIntensity: number;
}

export class CrossbreedPriscilla implements IBoss {
  public readonly id = 'priscilla' as const;
  public readonly name = 'Priscilla la Mestiza';
  public readonly arenaTheme = 'painted_world' as const;
  public readonly group: THREE.Group;
  public readonly position: THREE.Vector3;
  public readonly radius = 1.0;
  public readonly maxHp = 880;

  public hp = 880;
  public phase: 1 | 2 = 1;
  public isDead = false;
  public rotationY = 0;
  public state: PriscillaState = 'chase';

  // Hitbox
  private readonly activeHitbox: AttackHitbox;
  private readonly scytheTipPos = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();

  // Rig pivots
  private readonly bodyPivot: THREE.Group;
  private readonly lowerRobePivot: THREE.Group;
  private readonly torsoPivot: THREE.Group;
  private readonly neckPivot: THREE.Group;
  private readonly headPivot: THREE.Group;
  private readonly leftArmPivot: THREE.Group;
  private readonly rightShoulderPivot: THREE.Group;
  private readonly rightElbowPivot: THREE.Group;
  private readonly scythePivot: THREE.Group;
  private readonly scytheTipAnchor: THREE.Object3D;
  private readonly breathOriginAnchor: THREE.Object3D;
  private readonly tailSegments: THREE.Group[] = [];

  // Telegraph & VFX meshes
  private readonly glintMesh: THREE.Mesh;
  private readonly glintCoreMesh: THREE.Mesh;
  private readonly glintMat: THREE.MeshBasicMaterial;
  private readonly glintCoreMat: THREE.MeshBasicMaterial;
  private readonly slashTrailMesh: THREE.Mesh;
  private readonly slashTrailMat: THREE.MeshBasicMaterial;
  private readonly frostConePivot: THREE.Group;
  private readonly frostConeMesh: THREE.Mesh;
  private readonly frostConeMat: THREE.MeshBasicMaterial;

  // Materials & cleanup tracking
  private readonly fadeEntries: FadeMaterialEntry[] = [];
  private readonly eyeMat: THREE.MeshStandardMaterial;
  private readonly bladeMat: THREE.MeshStandardMaterial;
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  // Invisibility & footprints
  private isInvisible = false;
  private currentOpacity = 1.0;
  private invisPoiseDamage = 0;
  private invisCooldown = 0;
  private hitsSinceVisible = 0;
  private timeSinceVisible = 0;
  private footprintTimer = 0;
  private footprintSide = 1;
  private pendingInvisBreak = false;

  // AI & combat state
  private elapsedTime = 0;
  private stateTimer = 0;
  private recoverDuration = 0.72;
  private walkCycle = 0;
  private strafeDir = 1;
  private strafeSwitchTimer = 2.2;
  private chaseMinTimer = 0.45;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private lastAttack: PriscillaAttackKind | null = null;
  private repeatCount = 0;

  // Per-attack event flags
  private event1Fired = false;
  private event2Fired = false;
  private twirlHitIdAssigned = false;
  private breathParticleTimer = 0;
  private breathHitRefreshTimer = 0;
  private breathSweepYaw = 0;

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.activeHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.55,
      damage: 30,
      staminaDamage: 30,
      knockback: 7.5,
      isShockwave: false,
      hitId: 0,
    };

    // Transparent-enabled materials for smooth invisibility fading
    const robeWhiteMat = this.createFadeMat({
      color: 0xeaf0f6,
      roughness: 0.82,
      metalness: 0.04,
      emissive: 0x162230,
      emissiveIntensity: 0.12,
      side: THREE.DoubleSide,
    });
    const cloakOuterMat = this.createFadeMat({
      color: 0xf5f8fc,
      roughness: 0.88,
      metalness: 0.02,
      emissive: 0x1a2838,
      emissiveIntensity: 0.14,
      side: THREE.DoubleSide,
    });
    const furMat = this.createFadeMat({
      color: 0xdce7f2,
      roughness: 0.94,
      metalness: 0.02,
      emissive: 0x1f3142,
      emissiveIntensity: 0.16,
    });
    const paleSkinMat = this.createFadeMat({
      color: 0xe3e9f0,
      roughness: 0.68,
      metalness: 0.04,
      emissive: 0x15202b,
      emissiveIntensity: 0.1,
    });
    const hairMat = this.createFadeMat({
      color: 0xd6e1ed,
      roughness: 0.78,
      metalness: 0.08,
      emissive: 0x1b2b3d,
      emissiveIntensity: 0.12,
    });
    this.eyeMat = this.createFadeMat({
      color: 0xbef0ff,
      roughness: 0.18,
      metalness: 0.1,
      emissive: 0x82dcff,
      emissiveIntensity: 2.3,
    });
    const shaftMat = this.createFadeMat({
      color: 0x262933,
      roughness: 0.56,
      metalness: 0.52,
      emissive: 0x0b0e16,
      emissiveIntensity: 0.1,
    });
    const ornamentMat = this.createFadeMat({
      color: 0x9aa6b5,
      roughness: 0.35,
      metalness: 0.76,
      emissive: 0x192433,
      emissiveIntensity: 0.15,
    });
    this.bladeMat = this.createFadeMat({
      color: 0xd8e6f5,
      roughness: 0.22,
      metalness: 0.86,
      emissive: 0x2c4a6b,
      emissiveIntensity: 0.36,
      side: THREE.DoubleSide,
    });

    // Root body pivot (Priscilla stands ~3.3 units tall)
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // Lower flowing robe & bare pale feet
    this.lowerRobePivot = new THREE.Group();
    this.bodyPivot.add(this.lowerRobePivot);

    const skirtGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.78, 1.46, 9, 1, false));
    const skirtMesh = new THREE.Mesh(skirtGeo, robeWhiteMat);
    skirtMesh.position.set(0, 0.8, 0);
    skirtMesh.scale.set(0.95, 1.0, 1.05);
    this.enableShadows(skirtMesh);
    this.lowerRobePivot.add(skirtMesh);

    const hemTrimGeo = this.trackGeo(new THREE.TorusGeometry(0.75, 0.08, 6, 10));
    const hemTrimMesh = new THREE.Mesh(hemTrimGeo, furMat);
    hemTrimMesh.rotation.x = Math.PI * 0.5;
    hemTrimMesh.position.set(0, 0.1, 0);
    hemTrimMesh.scale.set(0.95, 1.05, 1.0);
    this.enableShadows(hemTrimMesh);
    this.lowerRobePivot.add(hemTrimMesh);

    // Draped back cloak train
    const trainGeo = this.trackGeo(new THREE.ConeGeometry(0.86, 1.85, 7, 1, true));
    const trainMesh = new THREE.Mesh(trainGeo, cloakOuterMat);
    trainMesh.position.set(0, 0.96, -0.22);
    trainMesh.rotation.x = 0.2;
    trainMesh.scale.set(0.95, 1.0, 0.72);
    this.enableShadows(trainMesh);
    this.lowerRobePivot.add(trainMesh);

    // Pale slender feet peeking beneath front hem
    const footGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.09, 0.32));
    const leftFoot = new THREE.Mesh(footGeo, paleSkinMat);
    leftFoot.position.set(0.18, 0.05, 0.24);
    this.enableShadows(leftFoot);
    this.lowerRobePivot.add(leftFoot);

    const rightFoot = new THREE.Mesh(footGeo, paleSkinMat);
    rightFoot.position.set(-0.18, 0.05, 0.2);
    this.enableShadows(rightFoot);
    this.lowerRobePivot.add(rightFoot);

    // Upper torso pivot (waist y = 1.48)
    this.torsoPivot = new THREE.Group();
    this.torsoPivot.position.set(0, 1.48, 0);
    this.bodyPivot.add(this.torsoPivot);

    const waistGeo = this.trackGeo(new THREE.CylinderGeometry(0.28, 0.33, 0.52, 8));
    const waistMesh = new THREE.Mesh(waistGeo, robeWhiteMat);
    waistMesh.position.set(0, 0.24, 0);
    this.enableShadows(waistMesh);
    this.torsoPivot.add(waistMesh);

    const chestGeo = this.trackGeo(new THREE.CylinderGeometry(0.35, 0.27, 0.56, 8));
    const chestMesh = new THREE.Mesh(chestGeo, cloakOuterMat);
    chestMesh.position.set(0, 0.7, 0);
    chestMesh.scale.set(1.06, 1.0, 0.85);
    this.enableShadows(chestMesh);
    this.torsoPivot.add(chestMesh);

    // Flowing furred mantle & shoulder collar
    const mantleGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.48, 0));
    const mantleMesh = new THREE.Mesh(mantleGeo, furMat);
    mantleMesh.position.set(0, 0.92, -0.02);
    mantleMesh.scale.set(1.22, 0.54, 0.92);
    this.enableShadows(mantleMesh);
    this.torsoPivot.add(mantleMesh);

    const collarSpuffGeo = this.trackGeo(new THREE.ConeGeometry(0.26, 0.52, 6));
    const leftCollar = new THREE.Mesh(collarSpuffGeo, furMat);
    leftCollar.position.set(0.36, 0.98, -0.04);
    leftCollar.rotation.set(-0.22, 0, -0.45);
    this.enableShadows(leftCollar);
    this.torsoPivot.add(leftCollar);

    const rightCollar = new THREE.Mesh(collarSpuffGeo, furMat);
    rightCollar.position.set(-0.36, 0.98, -0.04);
    rightCollar.rotation.set(-0.22, 0, 0.45);
    this.enableShadows(rightCollar);
    this.torsoPivot.add(rightCollar);

    const upperCloakGeo = this.trackGeo(new THREE.CylinderGeometry(0.44, 0.7, 1.0, 8, 1, true));
    const upperCloakMesh = new THREE.Mesh(upperCloakGeo, cloakOuterMat);
    upperCloakMesh.position.set(0, 0.46, -0.1);
    upperCloakMesh.rotation.x = 0.1;
    upperCloakMesh.scale.set(1.02, 1.0, 0.78);
    this.enableShadows(upperCloakMesh);
    this.torsoPivot.add(upperCloakMesh);

    // Fluffy pale dragon tail attached to lower back (sways behind her along -Z)
    let tailParent: THREE.Object3D = this.torsoPivot;
    const tailOffsets = [
      new THREE.Vector3(0, -0.16, -0.28),
      new THREE.Vector3(0, -0.06, -0.42),
      new THREE.Vector3(0, 0.02, -0.44),
      new THREE.Vector3(0, 0.08, -0.42),
      new THREE.Vector3(0, 0.1, -0.38),
    ];
    const tailRadii = [0.22, 0.25, 0.22, 0.17, 0.11];
    for (let i = 0; i < tailOffsets.length; i++) {
      const segPivot = new THREE.Group();
      segPivot.position.copy(tailOffsets[i]);
      tailParent.add(segPivot);
      this.tailSegments.push(segPivot);

      const segGeo = this.trackGeo(new THREE.DodecahedronGeometry(tailRadii[i], 0));
      const segMesh = new THREE.Mesh(segGeo, furMat);
      segMesh.scale.set(0.92, 0.9, 1.65);
      segMesh.position.set(0, 0, -0.18);
      this.enableShadows(segMesh);
      segPivot.add(segMesh);

      if (i >= 2) {
        const tuftGeo = this.trackGeo(new THREE.ConeGeometry(tailRadii[i] * 0.85, 0.36, 5));
        const tuftMesh = new THREE.Mesh(tuftGeo, cloakOuterMat);
        tuftMesh.rotation.x = -Math.PI * 0.45;
        tuftMesh.position.set(0, 0.08, -0.26);
        this.enableShadows(tuftMesh);
        segPivot.add(tuftMesh);
      }

      tailParent = segPivot;
    }

    // Neck & Head (~y = 2.50..3.32)
    this.neckPivot = new THREE.Group();
    this.neckPivot.position.set(0, 1.02, 0.02);
    this.torsoPivot.add(this.neckPivot);

    const neckGeo = this.trackGeo(new THREE.CylinderGeometry(0.1, 0.13, 0.24, 7));
    const neckMesh = new THREE.Mesh(neckGeo, paleSkinMat);
    neckMesh.position.set(0, 0.1, 0);
    this.enableShadows(neckMesh);
    this.neckPivot.add(neckMesh);

    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.24, 0.02);
    this.neckPivot.add(this.headPivot);

    const headGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.21, 0));
    const headMesh = new THREE.Mesh(headGeo, paleSkinMat);
    headMesh.position.set(0, 0.14, 0.03);
    headMesh.scale.set(0.86, 1.08, 0.95);
    this.enableShadows(headMesh);
    this.headPivot.add(headMesh);

    // Tall snow-white hood reaching ~3.32 units total height
    const hoodBackGeo = this.trackGeo(new THREE.ConeGeometry(0.32, 0.72, 7));
    const hoodBackMesh = new THREE.Mesh(hoodBackGeo, cloakOuterMat);
    hoodBackMesh.position.set(0, 0.26, -0.04);
    hoodBackMesh.rotation.x = -0.24;
    hoodBackMesh.scale.set(1.0, 1.0, 1.12);
    this.enableShadows(hoodBackMesh);
    this.headPivot.add(hoodBackMesh);

    const hoodRimGeo = this.trackGeo(new THREE.TorusGeometry(0.23, 0.065, 5, 8));
    const hoodRimMesh = new THREE.Mesh(hoodRimGeo, furMat);
    hoodRimMesh.position.set(0, 0.16, 0.12);
    hoodRimMesh.scale.set(0.95, 1.25, 0.85);
    this.enableShadows(hoodRimMesh);
    this.headPivot.add(hoodRimMesh);

    // Flowing pale-silver hair strands framing her face
    const hairStrandGeo = this.trackGeo(new THREE.ConeGeometry(0.08, 0.48, 5));
    const leftHair = new THREE.Mesh(hairStrandGeo, hairMat);
    leftHair.position.set(0.15, -0.02, 0.1);
    leftHair.rotation.set(0.1, 0, 0.14);
    this.enableShadows(leftHair);
    this.headPivot.add(leftHair);

    const rightHair = new THREE.Mesh(hairStrandGeo, hairMat);
    rightHair.position.set(-0.15, -0.02, 0.1);
    rightHair.rotation.set(0.1, 0, -0.14);
    this.enableShadows(rightHair);
    this.headPivot.add(rightHair);

    // Icy pale-blue glowing eyes
    const eyeGeo = this.trackGeo(new THREE.SphereGeometry(0.032, 6, 6));
    const leftEye = new THREE.Mesh(eyeGeo, this.eyeMat);
    leftEye.position.set(0.068, 0.15, 0.21);
    leftEye.scale.set(1.15, 0.75, 0.7);
    this.headPivot.add(leftEye);

    const rightEye = new THREE.Mesh(eyeGeo, this.eyeMat);
    rightEye.position.set(-0.068, 0.15, 0.21);
    rightEye.scale.set(1.15, 0.75, 0.7);
    this.headPivot.add(rightEye);

    this.breathOriginAnchor = new THREE.Object3D();
    this.breathOriginAnchor.position.set(0, 0.09, 0.26);
    this.headPivot.add(this.breathOriginAnchor);

    // Left arm (+X)
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(0.42, 0.88, 0.02);
    this.torsoPivot.add(this.leftArmPivot);

    const sleeveGeo = this.trackGeo(new THREE.ConeGeometry(0.18, 0.86, 6));
    const leftSleeve = new THREE.Mesh(sleeveGeo, robeWhiteMat);
    leftSleeve.position.set(0.05, -0.4, 0.04);
    leftSleeve.rotation.z = 0.1;
    this.enableShadows(leftSleeve);
    this.leftArmPivot.add(leftSleeve);

    const handGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.08, 0));
    const leftHand = new THREE.Mesh(handGeo, paleSkinMat);
    leftHand.position.set(0.09, -0.84, 0.08);
    this.enableShadows(leftHand);
    this.leftArmPivot.add(leftHand);

    // Right arm (-X) wielding the Lifehunt Scythe
    this.rightShoulderPivot = new THREE.Group();
    this.rightShoulderPivot.position.set(-0.42, 0.88, 0.04);
    this.torsoPivot.add(this.rightShoulderPivot);

    const upperArmGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.46, 6));
    const rightUpperArm = new THREE.Mesh(upperArmGeo, robeWhiteMat);
    rightUpperArm.position.set(0, -0.22, 0);
    this.enableShadows(rightUpperArm);
    this.rightShoulderPivot.add(rightUpperArm);

    this.rightElbowPivot = new THREE.Group();
    this.rightElbowPivot.position.set(0, -0.44, 0.04);
    this.rightShoulderPivot.add(this.rightElbowPivot);

    const forearmGeo = this.trackGeo(new THREE.ConeGeometry(0.16, 0.48, 6));
    const rightForearm = new THREE.Mesh(forearmGeo, robeWhiteMat);
    rightForearm.position.set(0, -0.22, 0.06);
    rightForearm.rotation.x = -0.2;
    this.enableShadows(rightForearm);
    this.rightElbowPivot.add(rightForearm);

    const rightHand = new THREE.Mesh(handGeo, paleSkinMat);
    rightHand.position.set(0, -0.44, 0.12);
    this.enableShadows(rightHand);
    this.rightElbowPivot.add(rightHand);

    // Lifehunt Scythe (local +Z points toward blade end)
    this.scythePivot = new THREE.Group();
    this.scythePivot.position.set(0, -0.44, 0.12);
    this.rightElbowPivot.add(this.scythePivot);

    // Dark curved polearm shaft
    const buttShaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.036, 0.042, 1.35, 6));
    const buttShaft = new THREE.Mesh(buttShaftGeo, shaftMat);
    buttShaft.rotation.x = Math.PI * 0.5;
    buttShaft.position.set(0, 0, -0.52);
    this.enableShadows(buttShaft);
    this.scythePivot.add(buttShaft);

    const midShaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.038, 0.036, 1.3, 6));
    const midShaft = new THREE.Mesh(midShaftGeo, shaftMat);
    midShaft.rotation.x = Math.PI * 0.5 - 0.08;
    midShaft.position.set(0, 0.05, 0.78);
    this.enableShadows(midShaft);
    this.scythePivot.add(midShaft);

    const upperShaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.044, 0.038, 1.05, 6));
    const upperShaft = new THREE.Mesh(upperShaftGeo, shaftMat);
    upperShaft.rotation.x = Math.PI * 0.5 - 0.22;
    upperShaft.position.set(0, 0.2, 1.9);
    this.enableShadows(upperShaft);
    this.scythePivot.add(upperShaft);

    // Ornate scythe collar & spine crest
    const collarGeo = this.trackGeo(new THREE.CylinderGeometry(0.075, 0.065, 0.22, 6));
    const scytheCollar = new THREE.Mesh(collarGeo, ornamentMat);
    scytheCollar.rotation.x = Math.PI * 0.5 - 0.24;
    scytheCollar.position.set(0, 0.31, 2.38);
    this.enableShadows(scytheCollar);
    this.scythePivot.add(scytheCollar);

    // Wide pale-silver crescent scythe blade curving outward/back in -X/+Y plane
    const bladeRootGeo = this.trackGeo(new THREE.BoxGeometry(0.75, 0.14, 0.36));
    const bladeRoot = new THREE.Mesh(bladeRootGeo, this.bladeMat);
    bladeRoot.position.set(0.32, 0.34, 2.46);
    bladeRoot.rotation.set(0.08, -0.28, -0.1);
    this.enableShadows(bladeRoot);
    this.scythePivot.add(bladeRoot);

    const bladeMidGeo = this.trackGeo(new THREE.BoxGeometry(0.86, 0.1, 0.28));
    const bladeMid = new THREE.Mesh(bladeMidGeo, this.bladeMat);
    bladeMid.position.set(0.92, 0.3, 2.26);
    bladeMid.rotation.set(0.06, -0.78, -0.08);
    this.enableShadows(bladeMid);
    this.scythePivot.add(bladeMid);

    const bladeTipGeo = this.trackGeo(new THREE.ConeGeometry(0.14, 0.92, 4));
    const bladeTip = new THREE.Mesh(bladeTipGeo, this.bladeMat);
    bladeTip.position.set(1.36, 0.24, 1.72);
    bladeTip.rotation.set(-Math.PI * 0.5, 0.15, -0.58);
    bladeTip.scale.set(0.65, 1.0, 1.45);
    this.enableShadows(bladeTip);
    this.scythePivot.add(bladeTip);

    // Scythe tip anchor for hitbox sync
    this.scytheTipAnchor = new THREE.Object3D();
    this.scytheTipAnchor.position.set(1.06, 0.28, 2.15);
    this.scythePivot.add(this.scytheTipAnchor);

    // Crimson/frost glint mesh at the scythe tip
    this.glintMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xbef2ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const glintGeo = this.trackGeo(new THREE.OctahedronGeometry(0.34, 0));
    this.glintMesh = new THREE.Mesh(glintGeo, this.glintMat);
    this.glintMesh.position.copy(this.scytheTipAnchor.position);
    this.glintMesh.visible = false;
    this.scythePivot.add(this.glintMesh);

    this.glintCoreMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff5a7a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const glintCoreGeo = this.trackGeo(new THREE.OctahedronGeometry(0.2, 0));
    this.glintCoreMesh = new THREE.Mesh(glintCoreGeo, this.glintCoreMat);
    this.glintCoreMesh.position.copy(this.scytheTipAnchor.position);
    this.glintCoreMesh.visible = false;
    this.scythePivot.add(this.glintCoreMesh);

    // Subtle sweeping crescent slash trail around body
    const slashTrailGeo = this.trackGeo(
      new THREE.RingGeometry(2.05, 3.1, 20, 1, -Math.PI * 0.35, Math.PI * 0.95)
    );
    this.slashTrailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xcbeeff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.slashTrailMesh = new THREE.Mesh(slashTrailGeo, this.slashTrailMat);
    this.slashTrailMesh.rotation.x = -Math.PI * 0.5;
    this.slashTrailMesh.position.set(0, 1.35, 0.25);
    this.slashTrailMesh.visible = false;
    this.group.add(this.slashTrailMesh);

    // Translucent frost cone telegraph for frost_breath
    this.frostConePivot = new THREE.Group();
    this.frostConePivot.position.set(0, 1.45, 0.32);
    this.group.add(this.frostConePivot);

    const frostConeGeo = this.trackGeo(new THREE.ConeGeometry(1.75, 4.6, 10, 1, true));
    this.frostConeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xb8ecff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.frostConeMesh = new THREE.Mesh(frostConeGeo, this.frostConeMat);
    this.frostConeMesh.rotation.x = -Math.PI * 0.5;
    this.frostConeMesh.position.set(0, -0.15, 2.3);
    this.frostConeMesh.visible = false;
    this.frostConePivot.add(this.frostConeMesh);

    scene.add(this.group);
    this.reset();
  }

  private createFadeMat(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        ...params,
        transparent: true,
        opacity: params.opacity ?? 1.0,
      })
    );
    this.fadeEntries.push({
      mat,
      baseOpacity: params.opacity ?? 1.0,
      baseEmissive: mat.emissive.clone(),
      baseEmissiveIntensity: mat.emissiveIntensity,
    });
    return mat;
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
          this.group.position.y + 2.0,
          this.group.position.z
        ),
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
    this.elapsedTime = 0;
    this.recoverDuration = 0.72;
    this.walkCycle = 0;
    this.strafeDir = 1;
    this.strafeSwitchTimer = 2.2;
    this.chaseMinTimer = 0.45;
    this.hitFlashTimer = 0;
    this.lastAttack = null;
    this.repeatCount = 0;

    this.isInvisible = false;
    this.currentOpacity = 1.0;
    this.invisPoiseDamage = 0;
    this.invisCooldown = 0;
    this.hitsSinceVisible = 0;
    this.timeSinceVisible = 0;
    this.footprintTimer = 0;
    this.footprintSide = 1;
    this.pendingInvisBreak = false;

    this.event1Fired = false;
    this.event2Fired = false;
    this.twirlHitIdAssigned = false;
    this.breathParticleTimer = 0;
    this.breathHitRefreshTimer = 0;
    this.breathSweepYaw = 0;

    this.clearHitboxes();

    this.glintMesh.visible = false;
    this.glintCoreMesh.visible = false;
    this.glintMat.opacity = 0;
    this.glintCoreMat.opacity = 0;
    this.slashTrailMesh.visible = false;
    this.slashTrailMat.opacity = 0;
    this.frostConeMesh.visible = false;
    this.frostConeMat.opacity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.lowerRobePivot.rotation.set(0, 0, 0);
    this.torsoPivot.rotation.set(0, 0, 0);
    this.neckPivot.rotation.set(0, 0, 0);
    this.headPivot.rotation.set(0, 0, 0);
    this.leftArmPivot.rotation.set(0.18, 0, 0.14);
    this.rightShoulderPivot.rotation.set(0.32, -0.1, -0.18);
    this.rightElbowPivot.rotation.set(-0.55, 0, 0);
    this.scythePivot.rotation.set(-1.05, 0, -0.2);

    this.applyFadeAndFlash(1.0);
    this.group.updateMatrixWorld(true);
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    _onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.elapsedTime += clampedDt;

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - clampedDt);
    }

    if (this.isDead || this.state === 'dead') {
      this.isDead = true;
      this.state = 'dead';
      this.isInvisible = false;
      this.clearHitboxes();
      this.glintMesh.visible = false;
      this.glintCoreMesh.visible = false;
      this.slashTrailMesh.visible = false;
      this.frostConeMesh.visible = false;
      this.stateTimer += clampedDt;
      this.currentOpacity = THREE.MathUtils.lerp(
        this.currentOpacity,
        1.0,
        Math.min(1, clampedDt * 8.0)
      );
      this.animateDead();
      this.applyFadeAndFlash(this.currentOpacity);
      this.group.rotation.y = this.rotationY;
      this.group.updateMatrixWorld(true);
      return;
    }

    // Handle deferred invisibility break roar + snow burst triggered in takeDamage
    if (this.pendingInvisBreak) {
      this.pendingInvisBreak = false;
      sound.playBossRoar();
      onParticle?.(
        new THREE.Vector3(this.position.x, this.position.y + 1.8, this.position.z),
        0xdff4ff,
        24,
        5.5
      );
    }

    // Phase 2 transition (<= 50% HP)
    if (!this.phase2Triggered && this.hp <= this.maxHp * 0.5) {
      this.phase2Triggered = true;
      this.phase = 2;
      sound.playBossRoar();
      onParticle?.(
        new THREE.Vector3(this.position.x, this.position.y + 2.0, this.position.z),
        0xdff4ff,
        24,
        6.5
      );
    }

    // Invisibility timer & trigger logic
    if (!this.isInvisible) {
      if (this.invisCooldown > 0) {
        this.invisCooldown = Math.max(0, this.invisCooldown - clampedDt);
      } else {
        this.timeSinceVisible += clampedDt;
      }

      if (
        this.state !== 'stagger' &&
        this.invisCooldown <= 0 &&
        (this.hitsSinceVisible >= 2 || this.timeSinceVisible >= 4.0)
      ) {
        this.enterInvisibility(onParticle);
      }
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));

    const prevX = this.position.x;
    const prevZ = this.position.z;

    switch (this.state) {
      case 'idle': {
        this.clearHitboxes();
        this.state = 'chase';
        this.stateTimer = 0;
        break;
      }

      case 'stagger': {
        this.clearHitboxes();
        this.stateTimer += clampedDt;
        if (this.stateTimer >= STAGGER_DURATION) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = 0.25;
        }
        break;
      }

      case 'chase': {
        this.clearHitboxes();
        this.stateTimer += clampedDt;
        this.chaseMinTimer = Math.max(0, this.chaseMinTimer - clampedDt);
        this.strafeSwitchTimer -= clampedDt;
        if (this.strafeSwitchTimer <= 0) {
          this.strafeDir *= -1;
          this.strafeSwitchTimer =
            this.phase === 2 ? 1.5 + Math.random() * 0.9 : 2.0 + Math.random() * 1.2;
        }

        const turnRate = this.phase === 2 ? TURN_SPEED_P2 : TURN_SPEED_P1;
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, turnRate * clampedDt);

        const moveSpeed = this.phase === 2 ? STALK_SPEED_P2 : STALK_SPEED_P1;
        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        const rightX = Math.cos(this.rotationY);
        const rightZ = -Math.sin(this.rotationY);

        if (dist > 6.8) {
          const rushScale = this.phase === 2 ? 1.24 : 1.12;
          this.position.x += fwdX * moveSpeed * rushScale * clampedDt;
          this.position.z += fwdZ * moveSpeed * rushScale * clampedDt;
          this.walkCycle += clampedDt * 5.8;
        } else if (dist > 3.6) {
          this.position.x += (fwdX * 0.54 + rightX * this.strafeDir * 0.78) * moveSpeed * clampedDt;
          this.position.z += (fwdZ * 0.54 + rightZ * this.strafeDir * 0.78) * moveSpeed * clampedDt;
          this.walkCycle += clampedDt * 4.8;
        } else {
          this.position.x += rightX * this.strafeDir * moveSpeed * 0.72 * clampedDt;
          this.position.z += rightZ * this.strafeDir * moveSpeed * 0.72 * clampedDt;
          this.walkCycle += clampedDt * 4.2;
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'scythe_sweep': {
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        // Track player slightly during early windup only
        if (t < 0.44) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.2 * clampedDt);
        }

        // Gliding lunge during sweep arc (0.62..0.92s)
        if (t >= 0.62 && t <= 0.92) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 5.4 * clampedDt;
          this.position.z += fwdZ * 5.4 * clampedDt;
        }

        if (!this.event1Fired && t >= 0.62) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        if (t >= 0.92) {
          this.clearHitboxes();
          this.enterRecover(0.72);
        }
        break;
      }

      case 'double_scythe': {
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.42) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.4 * clampedDt);
        } else if (t >= 0.80 && t < 1.06) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 4.2 * clampedDt);
        }

        // Forward glide during Slash 1 (0.56..0.80s) and Slash 2 (1.10..1.36s)
        if ((t >= 0.56 && t <= 0.80) || (t >= 1.10 && t <= 1.36)) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          const stepSpeed = t >= 1.10 ? 5.6 : 4.6;
          this.position.x += fwdX * stepSpeed * clampedDt;
          this.position.z += fwdZ * stepSpeed * clampedDt;
        }

        if (!this.event1Fired && t >= 0.56) {
          this.event1Fired = true;
          sound.playSwordSwing(false);
        }

        // Twirl phase (0.80..1.08s) assigns fresh hitId for Slash 2
        if (!this.twirlHitIdAssigned && t >= 0.84) {
          this.twirlHitIdAssigned = true;
          this.activeHitbox.hitId = ++this.hitIdCounter;
        }

        if (!this.event2Fired && t >= 1.10) {
          this.event2Fired = true;
          sound.playSwordSwing(true);
        }

        if (t >= 1.38) {
          this.clearHitboxes();
          this.enterRecover(0.85);
        }
        break;
      }

      case 'frost_breath': {
        this.stateTimer += clampedDt;
        const t = this.stateTimer;

        if (t < 0.54) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.5 * clampedDt);
        }

        if (t >= 0.65 && t <= 1.65) {
          const breathProgress = (t - 0.65) / 1.0;
          this.breathSweepYaw = Math.sin(breathProgress * Math.PI * 1.45 - Math.PI * 0.22) * 0.45;

          this.breathHitRefreshTimer += clampedDt;
          if (this.breathHitRefreshTimer >= 0.45) {
            this.breathHitRefreshTimer -= 0.45;
            this.activeHitbox.hitId = ++this.hitIdCounter;
          }

          this.breathParticleTimer += clampedDt;
          if (this.breathParticleTimer >= 0.045) {
            this.breathParticleTimer = 0;
            this.breathOriginAnchor.getWorldPosition(this.forwardVec);
            const aimYaw = this.rotationY + this.breathSweepYaw;
            const aimX = Math.sin(aimYaw);
            const aimZ = Math.cos(aimYaw);
            const reach = 0.8 + Math.random() * 2.4;
            const spawnPos = new THREE.Vector3(
              this.forwardVec.x + aimX * reach,
              Math.max(0.45, this.forwardVec.y - 0.65 + (Math.random() - 0.5) * 0.45),
              this.forwardVec.z + aimZ * reach
            );
            onParticle?.(spawnPos, 0xb8ecff, 6, 6.5);
          }
        } else {
          this.breathSweepYaw = 0;
        }

        if (t >= 1.65) {
          this.clearHitboxes();
          this.enterRecover(0.85);
        }
        break;
      }

      case 'recover': {
        this.clearHitboxes();
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.26 : 0.42;
        }
        break;
      }
    }

    // Snow footprints while invisible & moving
    const movedDist = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
    if (this.isInvisible && movedDist > 0.004) {
      this.footprintTimer += clampedDt;
      if (this.footprintTimer >= FOOTPRINT_INTERVAL) {
        this.footprintTimer -= FOOTPRINT_INTERVAL;
        this.footprintSide *= -1;
        const rightX = Math.cos(this.rotationY);
        const rightZ = -Math.sin(this.rotationY);
        const footPos = new THREE.Vector3(
          this.position.x + rightX * this.footprintSide * 0.24,
          0.06,
          this.position.z + rightZ * this.footprintSide * 0.24
        );
        onParticle?.(footPos, 0xc8eeff, 5, 0.8);
      }
    } else if (!this.isInvisible) {
      this.footprintTimer = 0;
    }

    // Smooth opacity transition (0.08 when invisible, 1.0 when visible)
    const targetOpacity = this.isInvisible ? INVIS_OPACITY : 1.0;
    this.currentOpacity = THREE.MathUtils.lerp(
      this.currentOpacity,
      targetOpacity,
      Math.min(1, clampedDt * 6.5)
    );
    const shimmer = this.isInvisible ? Math.sin(this.elapsedTime * 7.5) * 0.02 : 0;
    const effectiveOpacity = THREE.MathUtils.clamp(this.currentOpacity + shimmer, 0.05, 1.0);

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;

    this.updateVisuals(clampedDt);
    this.applyFadeAndFlash(effectiveOpacity);
    this.group.updateMatrixWorld(true);
    this.syncHitboxes();
  }

  private enterInvisibility(
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void {
    this.isInvisible = true;
    this.invisPoiseDamage = 0;
    this.hitsSinceVisible = 0;
    this.timeSinceVisible = 0;
    this.footprintTimer = FOOTPRINT_INTERVAL * 0.5;
    onParticle?.(
      new THREE.Vector3(this.position.x, this.position.y + 1.65, this.position.z),
      0xdff4ff,
      22,
      4
    );
  }

  private syncHitboxes(): void {
    const t = this.stateTimer;

    if (this.state === 'scythe_sweep') {
      // Strictly NO hitbox during windup 0.00..0.62s; active only 0.66..0.90s
      if (t >= 0.66 && t <= 0.90) {
        this.scytheTipAnchor.getWorldPosition(this.scytheTipPos);
        this.activeHitbox.active = true;
        this.activeHitbox.origin.copy(this.scytheTipPos);
        this.activeHitbox.radius = 1.55;
        this.activeHitbox.damage = 30;
        this.activeHitbox.staminaDamage = 30;
        this.activeHitbox.knockback = 7.8;
        this.activeHitbox.isShockwave = false;
      } else {
        this.clearHitboxes();
      }
      return;
    }

    if (this.state === 'double_scythe') {
      const slash1Active = t >= 0.56 && t <= 0.80;
      const slash2Active = t >= 1.10 && t <= 1.36;
      if (slash1Active || slash2Active) {
        this.scytheTipAnchor.getWorldPosition(this.scytheTipPos);
        this.activeHitbox.active = true;
        this.activeHitbox.origin.copy(this.scytheTipPos);
        this.activeHitbox.radius = slash2Active ? 1.6 : 1.5;
        this.activeHitbox.damage = slash2Active ? 32 : 26;
        this.activeHitbox.staminaDamage = slash2Active ? 32 : 26;
        this.activeHitbox.knockback = slash2Active ? 8.0 : 6.4;
        this.activeHitbox.isShockwave = false;
      } else {
        this.clearHitboxes();
      }
      return;
    }

    if (this.state === 'frost_breath') {
      // Strictly NO hitbox during windup 0.00..0.65s; active only 0.65..1.65s
      if (t >= 0.65 && t <= 1.65) {
        const aimYaw = this.rotationY + this.breathSweepYaw;
        this.forwardVec.set(Math.sin(aimYaw), 0, Math.cos(aimYaw));
        this.activeHitbox.active = true;
        this.activeHitbox.origin.set(
          this.position.x + this.forwardVec.x * 3.4,
          1.15,
          this.position.z + this.forwardVec.z * 3.4
        );
        this.activeHitbox.radius = 1.85;
        this.activeHitbox.damage = 18;
        this.activeHitbox.staminaDamage = 18;
        this.activeHitbox.knockback = 4.5;
        this.activeHitbox.isShockwave = false;
      } else {
        this.clearHitboxes();
      }
      return;
    }

    this.clearHitboxes();
  }

  private clearHitboxes(): void {
    this.activeHitbox.active = false;
  }

  public takeDamage(amount: number, isHeavy: boolean, targetId?: string): boolean {
    if (this.isDead || this.state === 'dead') return false;
    if (targetId && targetId !== this.id) return false;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = isHeavy ? 0.18 : 0.11;

    if (this.hp <= 0) {
      this.hp = 0;
      this.isDead = true;
      this.isInvisible = false;
      this.state = 'dead';
      this.stateTimer = 0;
      this.clearHitboxes();
      this.glintMesh.visible = false;
      this.glintCoreMesh.visible = false;
      this.slashTrailMesh.visible = false;
      this.frostConeMesh.visible = false;
      return true;
    }

    if (this.isInvisible) {
      this.invisPoiseDamage += amount;
      if (this.invisPoiseDamage >= INVIS_POISE_THRESHOLD) {
        this.isInvisible = false;
        this.invisPoiseDamage = 0;
        this.invisCooldown = INVIS_COOLDOWN;
        this.hitsSinceVisible = 0;
        this.timeSinceVisible = 0;
        this.pendingInvisBreak = true;

        this.clearHitboxes();
        this.state = 'stagger';
        this.stateTimer = 0;
      }
    } else if (this.invisCooldown <= 0) {
      this.hitsSinceVisible += 1;
    }

    return false;
  }

  private trySelectAttack(dist: number, angleDiff: number): void {
    let chosen: PriscillaAttackKind | null = null;

    if (dist >= 4.0 && dist <= 8.5 && angleDiff < 1.15 && Math.random() < 0.34) {
      chosen = 'frost_breath';
    } else if (dist < 5.5) {
      chosen = Math.random() < 0.52 ? 'double_scythe' : 'scythe_sweep';
    } else if (dist < 6.0) {
      chosen = 'scythe_sweep';
    }

    if (!chosen) return;

    if (chosen === this.lastAttack && this.repeatCount >= 2) {
      if (dist < 5.5) {
        chosen = chosen === 'double_scythe' ? 'scythe_sweep' : 'double_scythe';
      } else if (dist <= 8.5) {
        chosen = 'frost_breath';
      }
    }

    if (chosen === this.lastAttack) {
      this.repeatCount += 1;
    } else {
      this.lastAttack = chosen;
      this.repeatCount = 1;
    }

    this.startAttack(chosen);
  }

  private startAttack(kind: PriscillaAttackKind): void {
    this.state = kind;
    this.stateTimer = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.twirlHitIdAssigned = false;
    this.breathParticleTimer = 0;
    this.breathHitRefreshTimer = 0;
    this.breathSweepYaw = 0;

    this.activeHitbox.hitId = ++this.hitIdCounter;
    this.clearHitboxes();
  }

  private enterRecover(baseDuration: number): void {
    this.state = 'recover';
    this.stateTimer = 0;
    this.recoverDuration = baseDuration * (this.phase === 2 ? 0.82 : 1.0);
    this.clearHitboxes();
  }

  private updateVisuals(dt: number): void {
    const t = this.stateTimer;

    let bodyY = 0;
    let bodyYaw = 0;
    let bodyPitch = 0;
    let bodyRoll = 0;
    let torsoYaw = 0;
    let torsoPitch = 0;
    let headPitch = 0;
    let headYaw = 0;

    let leftArmRotX = 0.16;
    let leftArmRotZ = 0.14;

    let rShoulderX = 0.3;
    let rShoulderY = -0.1;
    let rShoulderZ = -0.18;
    let rElbowX = -0.55;
    let scytheRotX = -1.05;
    let scytheRotY = 0;
    let scytheRotZ = -0.2;

    let glintOpacity = 0;
    let glintScale = 0.85;
    let trailOpacity = 0;
    let trailRotZ = 0;
    let coneOpacity = 0;

    if (this.state === 'chase' || this.state === 'idle') {
      const floatBob = Math.sin(this.walkCycle) * 0.045;
      const sway = Math.cos(this.walkCycle * 0.5) * 0.04;
      bodyY = floatBob;
      torsoPitch = 0.06;
      bodyRoll = sway;
      leftArmRotX = 0.18 + Math.sin(this.walkCycle) * 0.1;
      rShoulderX = 0.32 - Math.sin(this.walkCycle) * 0.08;
      this.lowerRobePivot.rotation.x = Math.sin(this.walkCycle) * 0.06;
      this.lowerRobePivot.rotation.z = sway * 0.7;
    } else if (this.state === 'stagger') {
      const p = Math.min(1, t / STAGGER_DURATION);
      const recoil = Math.sin(p * Math.PI);
      bodyPitch = -0.26 * recoil;
      bodyY = -0.16 * recoil;
      torsoPitch = -0.18 * recoil;
      headPitch = -0.28 * recoil;
      leftArmRotX = -0.45 * recoil;
      leftArmRotZ = 0.55 * recoil;
      rShoulderX = 0.55 * recoil;
      rShoulderZ = -0.55 * recoil;
    } else if (this.state === 'scythe_sweep') {
      if (t < 0.62) {
        // Windup 0.00..0.62s: pulls scythe back to right side
        const p = t / 0.62;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoYaw = -0.88 * ease;
        torsoPitch = 0.12 * ease;
        rShoulderX = THREE.MathUtils.lerp(0.3, -0.95, ease);
        rShoulderY = THREE.MathUtils.lerp(-0.1, -0.92, ease);
        rShoulderZ = THREE.MathUtils.lerp(-0.18, -0.55, ease);
        rElbowX = THREE.MathUtils.lerp(-0.55, -0.22, ease);
        scytheRotX = THREE.MathUtils.lerp(-1.05, 0.25, ease);
        scytheRotZ = THREE.MathUtils.lerp(-0.2, 1.38, ease);
        glintOpacity = p > 0.2 ? Math.sin(((p - 0.2) / 0.8) * Math.PI) * 0.85 : 0;
        glintScale = 0.85 + p * 0.75;
      } else {
        // Wide sweeping arc 0.62..0.92s
        const p = Math.min(1, (t - 0.62) / 0.3);
        const swing = 1 - Math.pow(1 - p, 2.2);
        torsoYaw = THREE.MathUtils.lerp(-0.88, 1.05, swing);
        torsoPitch = 0.2;
        rShoulderX = -1.22;
        rShoulderY = THREE.MathUtils.lerp(-0.92, 1.25, swing);
        rShoulderZ = -0.2;
        rElbowX = -0.1;
        scytheRotX = 0.15;
        scytheRotZ = 1.48;
        trailOpacity = 0.62 * Math.sin(p * Math.PI);
        trailRotZ = THREE.MathUtils.lerp(-1.05, 0.95, swing);
        glintOpacity = 0.65 * Math.sin(p * Math.PI);
      }
    } else if (this.state === 'double_scythe') {
      if (t < 0.56) {
        // Windup 1: 0.00..0.56s
        const p = t / 0.56;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoYaw = -0.78 * ease;
        rShoulderX = THREE.MathUtils.lerp(0.3, -1.02, ease);
        rShoulderY = THREE.MathUtils.lerp(-0.1, -0.82, ease);
        rShoulderZ = -0.42 * ease;
        rElbowX = -0.2;
        scytheRotX = THREE.MathUtils.lerp(-1.05, 0.2, ease);
        scytheRotZ = THREE.MathUtils.lerp(-0.2, 1.4, ease);
        glintOpacity = p > 0.2 ? Math.sin(((p - 0.2) / 0.8) * Math.PI) * 0.82 : 0;
        glintScale = 0.8 + p * 0.65;
      } else if (t < 0.80) {
        // Slash 1: 0.56..0.80s
        const p = (t - 0.56) / 0.24;
        const swing = 1 - Math.pow(1 - p, 2);
        torsoYaw = THREE.MathUtils.lerp(-0.78, 0.92, swing);
        torsoPitch = 0.18;
        rShoulderX = -1.18;
        rShoulderY = THREE.MathUtils.lerp(-0.82, 1.12, swing);
        rShoulderZ = -0.15;
        rElbowX = -0.1;
        scytheRotX = 0.18;
        scytheRotZ = 1.44;
        trailOpacity = 0.55 * Math.sin(p * Math.PI);
        trailRotZ = THREE.MathUtils.lerp(-0.9, 0.85, swing);
        glintOpacity = 0.58;
      } else if (t < 1.10) {
        // Twirl transition: 0.80..1.08s..1.10s
        const p = (t - 0.80) / 0.30;
        bodyYaw = p * Math.PI * 1.65;
        torsoYaw = THREE.MathUtils.lerp(0.92, 0.35, p);
        bodyY = Math.sin(p * Math.PI) * 0.18;
        rShoulderX = -1.15;
        rShoulderY = THREE.MathUtils.lerp(1.12, 0.9, p);
        rElbowX = -0.15;
        scytheRotX = 0.12;
        scytheRotZ = THREE.MathUtils.lerp(1.44, -1.35, p);
        glintOpacity = 0.62;
      } else {
        // Slash 2: 1.10..1.36s..1.38s
        const p = Math.min(1, (t - 1.10) / 0.26);
        const swing = 1 - Math.pow(1 - p, 2.2);
        bodyYaw = THREE.MathUtils.lerp(Math.PI * 1.65, Math.PI * 2.0, swing);
        torsoYaw = THREE.MathUtils.lerp(0.35, -0.9, swing);
        torsoPitch = 0.22;
        rShoulderX = -1.22;
        rShoulderY = THREE.MathUtils.lerp(0.9, -1.05, swing);
        rShoulderZ = -0.18;
        rElbowX = -0.08;
        scytheRotX = 0.15;
        scytheRotZ = -1.42;
        trailOpacity = 0.68 * Math.sin(p * Math.PI);
        trailRotZ = THREE.MathUtils.lerp(0.95, -0.95, swing);
        glintOpacity = 0.65 * Math.sin(p * Math.PI);
      }
    } else if (this.state === 'frost_breath') {
      if (t < 0.65) {
        // Windup 0.00..0.65s: raises head, icy glow
        const p = t / 0.65;
        const ease = 1 - Math.pow(1 - p, 2);
        torsoPitch = -0.16 * ease;
        headPitch = -0.45 * ease;
        leftArmRotX = -0.35 * ease;
        leftArmRotZ = 0.42 * ease;
        rShoulderX = THREE.MathUtils.lerp(0.3, 0.55, ease);
        glintOpacity = p > 0.25 ? 0.55 : 0;
      } else {
        // Exhale sweeping cone 0.65..1.65s
        const p = Math.min(1, (t - 0.65) / 1.0);
        torsoPitch = 0.22;
        torsoYaw = this.breathSweepYaw * 0.7;
        headPitch = 0.18;
        headYaw = this.breathSweepYaw * 0.45;
        leftArmRotX = -0.22;
        leftArmRotZ = 0.48;
        coneOpacity = Math.sin(p * Math.PI) * 0.28;
        this.frostConePivot.rotation.y = this.breathSweepYaw;
        glintOpacity = 0.45;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      torsoPitch = THREE.MathUtils.lerp(0.14, 0, p);
    }

    // Ensure readable glint flicker during attacks even while invisible
    const isAttacking =
      this.state === 'scythe_sweep' ||
      this.state === 'double_scythe' ||
      this.state === 'frost_breath';
    if (this.isInvisible && isAttacking) {
      const flicker = 0.55 + Math.sin(this.elapsedTime * 28.0) * 0.1;
      glintOpacity = Math.max(glintOpacity, Math.max(0.55, flicker));
    }

    const blend = isAttacking ? Math.min(1, dt * 32) : Math.min(1, dt * 11);

    if (this.state === 'double_scythe' && t >= 0.80) {
      this.bodyPivot.rotation.y = bodyYaw;
    } else {
      this.bodyPivot.rotation.y = THREE.MathUtils.lerp(this.bodyPivot.rotation.y, bodyYaw, blend);
    }

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, bodyPitch, blend);
    this.bodyPivot.rotation.z = THREE.MathUtils.lerp(this.bodyPivot.rotation.z, bodyRoll, blend);

    this.torsoPivot.rotation.y = THREE.MathUtils.lerp(this.torsoPivot.rotation.y, torsoYaw, blend);
    this.torsoPivot.rotation.x = THREE.MathUtils.lerp(
      this.torsoPivot.rotation.x,
      torsoPitch,
      blend
    );
    this.headPivot.rotation.x = THREE.MathUtils.lerp(this.headPivot.rotation.x, headPitch, blend);
    this.headPivot.rotation.y = THREE.MathUtils.lerp(this.headPivot.rotation.y, headYaw, blend);

    this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
      this.leftArmPivot.rotation.x,
      leftArmRotX,
      blend
    );
    this.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
      this.leftArmPivot.rotation.z,
      leftArmRotZ,
      blend
    );

    this.rightShoulderPivot.rotation.x = THREE.MathUtils.lerp(
      this.rightShoulderPivot.rotation.x,
      rShoulderX,
      blend
    );
    this.rightShoulderPivot.rotation.y = THREE.MathUtils.lerp(
      this.rightShoulderPivot.rotation.y,
      rShoulderY,
      blend
    );
    this.rightShoulderPivot.rotation.z = THREE.MathUtils.lerp(
      this.rightShoulderPivot.rotation.z,
      rShoulderZ,
      blend
    );
    this.rightElbowPivot.rotation.x = THREE.MathUtils.lerp(
      this.rightElbowPivot.rotation.x,
      rElbowX,
      blend
    );

    this.scythePivot.rotation.x = THREE.MathUtils.lerp(
      this.scythePivot.rotation.x,
      scytheRotX,
      blend
    );
    this.scythePivot.rotation.y = THREE.MathUtils.lerp(
      this.scythePivot.rotation.y,
      scytheRotY,
      blend
    );
    this.scythePivot.rotation.z = THREE.MathUtils.lerp(
      this.scythePivot.rotation.z,
      scytheRotZ,
      blend
    );

    // Swaying fluffy dragon tail
    const tailTime = this.elapsedTime * 3.1;
    for (let i = 0; i < this.tailSegments.length; i++) {
      this.tailSegments[i].rotation.y = Math.sin(tailTime - i * 0.55) * 0.2;
      this.tailSegments[i].rotation.x = 0.06 + Math.cos(tailTime - i * 0.45) * 0.05;
    }

    // Glint, slash trail & frost cone visibility
    const showGlint = glintOpacity > 0.02;
    this.glintMesh.visible = showGlint;
    this.glintCoreMesh.visible = showGlint;
    this.glintMat.opacity = glintOpacity;
    this.glintCoreMat.opacity = glintOpacity * 0.72;
    this.glintMesh.scale.setScalar(glintScale);
    this.glintCoreMesh.scale.setScalar(glintScale * 0.75);

    this.slashTrailMesh.visible = trailOpacity > 0.02 && !this.isInvisible;
    this.slashTrailMat.opacity = trailOpacity;
    this.slashTrailMesh.rotation.z = trailRotZ;

    this.frostConeMesh.visible = coneOpacity > 0.01;
    this.frostConeMat.opacity = coneOpacity;
  }

  private applyFadeAndFlash(opacity: number): void {
    const flashing = this.hitFlashTimer > 0 && !this.isDead;
    const isFrostWindup =
      this.state === 'frost_breath' && this.stateTimer >= 0.0 && this.stateTimer < 0.65;

    for (const entry of this.fadeEntries) {
      entry.mat.opacity = entry.baseOpacity * opacity;
      entry.mat.depthWrite = opacity > 0.75;

      if (flashing) {
        entry.mat.emissive.setHex(0xffffff);
        entry.mat.emissiveIntensity = 0.75;
      } else if (!this.isDead) {
        entry.mat.emissive.copy(entry.baseEmissive);
        if (entry.mat === this.eyeMat) {
          entry.mat.emissiveIntensity = isFrostWindup ? 3.8 : 2.3;
        } else {
          entry.mat.emissiveIntensity = entry.baseEmissiveIntensity;
        }
      }
    }
  }

  private animateDead(): void {
    this.position.y = Math.max(0, this.position.y - 8 * 0.016);
    const p = Math.min(1, this.stateTimer / 1.5);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.rotation.x = eased * (Math.PI * 0.44);
    this.bodyPivot.rotation.z = eased * 0.22;
    this.bodyPivot.position.y = -eased * 1.1;
    this.torsoPivot.rotation.x = eased * 0.2;
    this.headPivot.rotation.x = eased * 0.25;
    this.rightShoulderPivot.rotation.z = -0.55 * eased;

    this.eyeMat.emissiveIntensity = Math.max(0, 2.3 * (1 - p));
    this.bladeMat.emissiveIntensity = Math.max(0, 0.36 * (1 - p));
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);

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
