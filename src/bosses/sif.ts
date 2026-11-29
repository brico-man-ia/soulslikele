import * as THREE from 'three';
import type { SoundEngine } from '../audio';
import type { AttackHitbox, BossTarget, IBoss } from '../types';

export type SifState =
  | 'idle'
  | 'chase'
  | 'double_spin'
  | 'backstep_lunge'
  | 'overhead_cleave'
  | 'recover'
  | 'dead';

type SifAttackKind = 'double_spin' | 'backstep_lunge' | 'overhead_cleave';

const STALK_SPEED_P1 = 5.6;
const STALK_SPEED_P2 = 6.6;
const LIMP_SPEED_SCALE = 0.52;
const TURN_SPEED_P1 = 4.2;
const TURN_SPEED_P2 = 5.2;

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

export class GreatGreyWolfSif implements IBoss {
  public readonly id = 'sif' as const;
  public readonly name = 'Sif, el Gran Lobo Gris';
  public readonly arenaTheme = 'darkroot' as const;
  public readonly group: THREE.Group;
  public readonly position: THREE.Vector3;
  public readonly radius = 1.5;
  public readonly maxHp = 900;

  public hp = 900;
  public phase: 1 | 2 = 1;
  public isDead = false;
  public rotationY = 0;
  public state: SifState = 'chase';

  // Hitboxes (mid-blade + tip for sweeping sword attacks, single front sphere for overhead slam)
  private readonly primaryHitbox: AttackHitbox;
  private readonly tipHitbox: AttackHitbox;
  private readonly bladeMidPos = new THREE.Vector3();
  private readonly bladeTipPos = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();

  // Rig pivots
  private readonly bodyPivot: THREE.Group;
  private readonly torsoGroup: THREE.Group;
  private readonly neckPivot: THREE.Group;
  private readonly headPivot: THREE.Group;
  private readonly jawPivot: THREE.Group;
  private readonly swordPivot: THREE.Group;
  private readonly bladeMidAnchor: THREE.Object3D;
  private readonly bladeTipMesh: THREE.Mesh;
  private readonly bladeGlintMesh: THREE.Mesh;
  private readonly bladeGlintMat: THREE.MeshBasicMaterial;
  private readonly slashTrailMesh: THREE.Mesh;
  private readonly slashTrailMat: THREE.MeshBasicMaterial;

  private readonly frontLeftLeg: LegRig;
  private readonly frontRightLeg: LegRig;
  private readonly backLeftLeg: LegRig;
  private readonly backRightLeg: LegRig;
  private readonly tailSegments: THREE.Group[] = [];

  // World-space shockwave mesh
  private readonly shockwaveMesh: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;
  private shockwaveActive = false;
  private shockwaveTimer = 0;
  private shockwaveDuration = 0.48;
  private shockwaveMaxRadius = 3.2;

  // Materials for hit-flash & cleanup
  private readonly furMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly eyeMat: THREE.MeshStandardMaterial;
  private readonly bladeMat: THREE.MeshStandardMaterial;
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  // AI & combat state
  private stateTimer = 0;
  private recoverDuration = 0.85;
  private walkCycle = 0;
  private strafeDir = 1;
  private strafeSwitchTimer = 2.4;
  private chaseMinTimer = 0.45;
  private backstepCooldown = 2.5;
  private hitFlashTimer = 0;
  private hitIdCounter = 1;
  private phase2Triggered = false;
  private lastAttack: SifAttackKind | null = null;
  private repeatCount = 0;
  private stumbleOnRecover = false;

  // Per-attack event flags
  private event1Fired = false;
  private event2Fired = false;
  private spin2HitIdAssigned = false;

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.position = this.group.position;

    this.primaryHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.75,
      damage: 28,
      staminaDamage: 32,
      knockback: 8.0,
      isShockwave: false,
      hitId: 0,
    };
    this.tipHitbox = {
      active: false,
      origin: new THREE.Vector3(),
      radius: 1.75,
      damage: 28,
      staminaDamage: 32,
      knockback: 8.0,
      isShockwave: false,
      hitId: 0,
    };

    // Materials
    const silverGreyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6f7782,
        roughness: 0.86,
        metalness: 0.06,
      })
    );
    const darkBackMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b525c,
        roughness: 0.88,
        metalness: 0.08,
      })
    );
    const ashManeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa6aeb8,
        roughness: 0.9,
        metalness: 0.04,
      })
    );
    const snoutMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x26292f,
        roughness: 0.78,
        metalness: 0.1,
      })
    );
    this.furMaterials.push(silverGreyMat, darkBackMat, ashManeMat, snoutMat);

    this.eyeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6f2b8,
        emissive: 0xcbe8ff,
        emissiveIntensity: 2.0,
        roughness: 0.2,
      })
    );

    const hiltMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3a404d,
        roughness: 0.42,
        metalness: 0.78,
      })
    );
    const leatherGripMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x252836,
        roughness: 0.85,
        metalness: 0.12,
      })
    );
    this.bladeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc7d8eb,
        emissive: 0x2a4566,
        emissiveIntensity: 0.35,
        roughness: 0.24,
        metalness: 0.88,
      })
    );

    // Body root (shoulder ~3.6 units tall, ~4.8 units long)
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 2.35, 0);
    this.bodyPivot.add(this.torsoGroup);

    // Chest / ribcage
    const chestGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.08, 0));
    const chestMesh = new THREE.Mesh(chestGeo, silverGreyMat);
    chestMesh.scale.set(0.92, 0.96, 1.38);
    chestMesh.position.set(0, 0.1, 0.72);
    this.enableShadows(chestMesh);
    this.torsoGroup.add(chestMesh);

    // Darker dorsal fur ridge
    const dorsalGeo = this.trackGeo(new THREE.BoxGeometry(0.95, 0.42, 2.55));
    const dorsalMesh = new THREE.Mesh(dorsalGeo, darkBackMat);
    dorsalMesh.position.set(0, 0.82, -0.05);
    dorsalMesh.rotation.x = 0.08;
    this.enableShadows(dorsalMesh);
    this.torsoGroup.add(dorsalMesh);

    // Lean wolf abdomen & hindquarters
    const waistGeo = this.trackGeo(new THREE.CylinderGeometry(0.72, 0.88, 1.75, 7));
    const waistMesh = new THREE.Mesh(waistGeo, silverGreyMat);
    waistMesh.rotation.x = Math.PI / 2;
    waistMesh.scale.set(0.92, 1.0, 0.88);
    waistMesh.position.set(0, -0.02, -0.78);
    this.enableShadows(waistMesh);
    this.torsoGroup.add(waistMesh);

    const pelvisGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.84, 0));
    const pelvisMesh = new THREE.Mesh(pelvisGeo, darkBackMat);
    pelvisMesh.scale.set(0.88, 0.86, 1.05);
    pelvisMesh.position.set(0, -0.06, -1.55);
    this.enableShadows(pelvisMesh);
    this.torsoGroup.add(pelvisMesh);

    // Ash-grey chest fur & shoulder mane ruff (brings shoulder silhouette up to ~3.6)
    const ruffGeo = this.trackGeo(new THREE.ConeGeometry(0.98, 1.35, 7));
    const ruffMesh = new THREE.Mesh(ruffGeo, ashManeMat);
    ruffMesh.position.set(0, 0.25, 1.35);
    ruffMesh.rotation.x = Math.PI * 0.62;
    ruffMesh.scale.set(1.12, 1.0, 0.95);
    this.enableShadows(ruffMesh);
    this.torsoGroup.add(ruffMesh);

    const shoulderTuftGeo = this.trackGeo(new THREE.ConeGeometry(0.55, 1.15, 6));
    const leftTuft = new THREE.Mesh(shoulderTuftGeo, ashManeMat);
    leftTuft.position.set(-0.68, 0.72, 0.92);
    leftTuft.rotation.set(-0.55, 0, 0.42);
    this.enableShadows(leftTuft);
    this.torsoGroup.add(leftTuft);

    const rightTuft = new THREE.Mesh(shoulderTuftGeo, ashManeMat);
    rightTuft.position.set(0.68, 0.72, 0.92);
    rightTuft.rotation.set(-0.55, 0, -0.42);
    this.enableShadows(rightTuft);
    this.torsoGroup.add(rightTuft);

    const chestBeardGeo = this.trackGeo(new THREE.ConeGeometry(0.68, 1.25, 6));
    const chestBeard = new THREE.Mesh(chestBeardGeo, ashManeMat);
    chestBeard.position.set(0, -0.58, 1.38);
    chestBeard.rotation.x = Math.PI * 0.92;
    this.enableShadows(chestBeard);
    this.torsoGroup.add(chestBeard);

    // Neck & expressive wolf head
    this.neckPivot = new THREE.Group();
    this.neckPivot.position.set(0, 0.48, 1.48);
    this.torsoGroup.add(this.neckPivot);

    const neckGeo = this.trackGeo(new THREE.CylinderGeometry(0.56, 0.78, 1.15, 7));
    const neckMesh = new THREE.Mesh(neckGeo, silverGreyMat);
    neckMesh.position.set(0, 0.28, 0.35);
    neckMesh.rotation.x = 0.68;
    this.enableShadows(neckMesh);
    this.neckPivot.add(neckMesh);

    const neckRuffGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.64, 0));
    const neckRuffMesh = new THREE.Mesh(neckRuffGeo, ashManeMat);
    neckRuffMesh.scale.set(1.08, 0.85, 1.15);
    neckRuffMesh.position.set(0, 0.08, 0.22);
    this.enableShadows(neckRuffMesh);
    this.neckPivot.add(neckRuffMesh);

    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.52, 0.78);
    this.neckPivot.add(this.headPivot);

    // Cranium
    const craniumGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.62, 0));
    const craniumMesh = new THREE.Mesh(craniumGeo, silverGreyMat);
    craniumMesh.scale.set(0.95, 0.85, 1.15);
    craniumMesh.position.set(0, 0.08, 0.15);
    this.enableShadows(craniumMesh);
    this.headPivot.add(craniumMesh);

    // Cheek fur tufts
    const cheekGeo = this.trackGeo(new THREE.ConeGeometry(0.3, 0.72, 5));
    const leftCheek = new THREE.Mesh(cheekGeo, ashManeMat);
    leftCheek.position.set(-0.56, -0.06, 0.05);
    leftCheek.rotation.set(0.35, 0, 1.1);
    this.enableShadows(leftCheek);
    this.headPivot.add(leftCheek);

    const rightCheek = new THREE.Mesh(cheekGeo, ashManeMat);
    rightCheek.position.set(0.56, -0.06, 0.05);
    rightCheek.rotation.set(0.35, 0, -1.1);
    this.enableShadows(rightCheek);
    this.headPivot.add(rightCheek);

    // Upper snout & dark nose
    const upperSnoutGeo = this.trackGeo(new THREE.BoxGeometry(0.5, 0.34, 0.92));
    const upperSnout = new THREE.Mesh(upperSnoutGeo, silverGreyMat);
    upperSnout.position.set(0, 0.02, 0.78);
    upperSnout.rotation.x = 0.08;
    this.enableShadows(upperSnout);
    this.headPivot.add(upperSnout);

    const snoutBridgeGeo = this.trackGeo(new THREE.BoxGeometry(0.34, 0.18, 0.82));
    const snoutBridge = new THREE.Mesh(snoutBridgeGeo, darkBackMat);
    snoutBridge.position.set(0, 0.18, 0.76);
    snoutBridge.rotation.x = 0.12;
    this.enableShadows(snoutBridge);
    this.headPivot.add(snoutBridge);

    const noseGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.18, 0.2));
    const noseMesh = new THREE.Mesh(noseGeo, snoutMat);
    noseMesh.position.set(0, 0.04, 1.24);
    this.enableShadows(noseMesh);
    this.headPivot.add(noseMesh);

    // Pointed wolf ears
    const earGeo = this.trackGeo(new THREE.ConeGeometry(0.2, 0.65, 4));
    const leftEar = new THREE.Mesh(earGeo, darkBackMat);
    leftEar.position.set(-0.34, 0.64, -0.05);
    leftEar.rotation.set(-0.15, 0, 0.24);
    this.enableShadows(leftEar);
    this.headPivot.add(leftEar);

    const rightEar = new THREE.Mesh(earGeo, darkBackMat);
    rightEar.position.set(0.34, 0.64, -0.05);
    rightEar.rotation.set(-0.15, 0, -0.24);
    this.enableShadows(rightEar);
    this.headPivot.add(rightEar);

    // Glowing pale-gold/ice eyes
    const eyeGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.09, 0.16));
    const leftEye = new THREE.Mesh(eyeGeo, this.eyeMat);
    leftEye.position.set(-0.31, 0.2, 0.56);
    leftEye.rotation.set(0.12, -0.22, -0.18);
    this.headPivot.add(leftEye);

    const rightEye = new THREE.Mesh(eyeGeo, this.eyeMat);
    rightEye.position.set(0.31, 0.2, 0.56);
    rightEye.rotation.set(0.12, 0.22, 0.18);
    this.headPivot.add(rightEye);

    // Lower jaw (clenching Greatsword of Artorias)
    this.jawPivot = new THREE.Group();
    this.jawPivot.position.set(0, -0.12, 0.35);
    this.jawPivot.rotation.x = 0.22;
    this.headPivot.add(this.jawPivot);

    const lowerJawGeo = this.trackGeo(new THREE.BoxGeometry(0.4, 0.18, 0.78));
    const lowerJaw = new THREE.Mesh(lowerJawGeo, snoutMat);
    lowerJaw.position.set(0, -0.04, 0.42);
    this.enableShadows(lowerJaw);
    this.jawPivot.add(lowerJaw);

    // Greatsword of Artorias clenched horizontally in Sif's jaws!
    this.swordPivot = new THREE.Group();
    this.swordPivot.position.set(0, 0.04, 0.52);
    this.jawPivot.add(this.swordPivot);

    // Leather grip held inside teeth along X axis
    const gripGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 1.35, 8));
    const gripMesh = new THREE.Mesh(gripGeo, leatherGripMat);
    gripMesh.rotation.z = Math.PI / 2;
    gripMesh.position.set(-0.22, 0, 0);
    this.enableShadows(gripMesh);
    this.swordPivot.add(gripMesh);

    // Steel pommel on -X side
    const pommelGeo = this.trackGeo(new THREE.OctahedronGeometry(0.17, 0));
    const pommelMesh = new THREE.Mesh(pommelGeo, hiltMat);
    pommelMesh.position.set(-0.95, 0, 0);
    this.enableShadows(pommelMesh);
    this.swordPivot.add(pommelMesh);

    // Ornate steel crossguard on +X side of jaws
    const guardCoreGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.26, 0.92));
    const guardCore = new THREE.Mesh(guardCoreGeo, hiltMat);
    guardCore.position.set(0.48, 0, 0);
    this.enableShadows(guardCore);
    this.swordPivot.add(guardCore);

    const guardWingGeo = this.trackGeo(new THREE.ConeGeometry(0.13, 0.56, 4));
    const guardWingFront = new THREE.Mesh(guardWingGeo, hiltMat);
    guardWingFront.position.set(0.62, 0, 0.52);
    guardWingFront.rotation.set(Math.PI * 0.35, 0, -Math.PI * 0.28);
    this.enableShadows(guardWingFront);
    this.swordPivot.add(guardWingFront);

    const guardWingBack = new THREE.Mesh(guardWingGeo, hiltMat);
    guardWingBack.position.set(0.62, 0, -0.52);
    guardWingBack.rotation.set(-Math.PI * 0.35, 0, -Math.PI * 0.28);
    this.enableShadows(guardWingBack);
    this.swordPivot.add(guardWingBack);

    // Broad shining silver-blue greatsword blade (~5.2 units long!)
    const bladeLength = 5.2;
    const bladeBodyGeo = this.trackGeo(new THREE.BoxGeometry(bladeLength - 0.85, 0.09, 0.44));
    const bladeBody = new THREE.Mesh(bladeBodyGeo, this.bladeMat);
    bladeBody.position.set(0.58 + (bladeLength - 0.85) * 0.5, 0, 0);
    this.enableShadows(bladeBody);
    this.swordPivot.add(bladeBody);

    const bladeSpineGeo = this.trackGeo(new THREE.BoxGeometry(bladeLength - 1.1, 0.14, 0.14));
    const bladeSpine = new THREE.Mesh(bladeSpineGeo, hiltMat);
    bladeSpine.position.set(0.58 + (bladeLength - 1.1) * 0.5, 0, 0);
    this.swordPivot.add(bladeSpine);

    const bladePointGeo = this.trackGeo(new THREE.ConeGeometry(0.23, 0.92, 4));
    const bladePoint = new THREE.Mesh(bladePointGeo, this.bladeMat);
    bladePoint.rotation.z = -Math.PI / 2;
    bladePoint.scale.set(0.22, 1.0, 1.0);
    bladePoint.position.set(0.58 + bladeLength - 0.42, 0, 0);
    this.enableShadows(bladePoint);
    this.swordPivot.add(bladePoint);

    // Anchors for exact world-space hitbox sync
    this.bladeMidAnchor = new THREE.Object3D();
    this.bladeMidAnchor.position.set(3.05, 0, 0);
    this.swordPivot.add(this.bladeMidAnchor);

    // Tip marker & telegraph glint mesh at sword tip
    this.bladeGlintMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xbfe6ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const tipGeo = this.trackGeo(new THREE.OctahedronGeometry(0.55, 1));
    this.bladeTipMesh = new THREE.Mesh(tipGeo, this.bladeGlintMat);
    this.bladeTipMesh.position.set(5.35, 0, 0);
    this.bladeTipMesh.visible = false;
    this.swordPivot.add(this.bladeTipMesh);

    const glintGeo = this.trackGeo(new THREE.OctahedronGeometry(0.85, 0));
    this.bladeGlintMesh = new THREE.Mesh(glintGeo, this.bladeGlintMat);
    this.bladeGlintMesh.position.set(4.95, 0, 0);
    this.bladeGlintMesh.visible = false;
    this.swordPivot.add(this.bladeGlintMesh);

    // Translucent crescent slash trail attached to bodyPivot for sweeping arcs
    const trailGeo = this.trackGeo(new THREE.RingGeometry(3.4, 6.2, 32, 1, -Math.PI * 0.45, Math.PI * 1.15));
    this.slashTrailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xaad8ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.slashTrailMesh = new THREE.Mesh(trailGeo, this.slashTrailMat);
    this.slashTrailMesh.rotation.x = -Math.PI / 2;
    this.slashTrailMesh.position.set(0, 1.95, 0.8);
    this.slashTrailMesh.visible = false;
    this.bodyPivot.add(this.slashTrailMesh);

    // 4 Articulated Wolf Legs
    this.frontLeftLeg = this.buildLeg(silverGreyMat, ashManeMat, snoutMat, -0.74, 2.02, 1.18, true);
    this.frontRightLeg = this.buildLeg(silverGreyMat, ashManeMat, snoutMat, 0.74, 2.02, 1.18, true);
    this.backLeftLeg = this.buildLeg(darkBackMat, silverGreyMat, snoutMat, -0.68, 1.92, -1.42, false);
    this.backRightLeg = this.buildLeg(darkBackMat, silverGreyMat, snoutMat, 0.68, 1.92, -1.42, false);

    // Bushy silver tail (3 articulated segments)
    let tailParent: THREE.Group = this.torsoGroup;
    const tailSpecs = [
      { pos: [0, 0.12, -1.92], rTop: 0.36, rBot: 0.24, len: 0.85, mat: darkBackMat },
      { pos: [0, -0.08, -0.76], rTop: 0.34, rBot: 0.22, len: 0.85, mat: silverGreyMat },
      { pos: [0, -0.06, -0.74], rTop: 0.26, rBot: 0.06, len: 0.8, mat: ashManeMat },
    ] as const;

    for (const spec of tailSpecs) {
      const segPivot = new THREE.Group();
      segPivot.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
      tailParent.add(segPivot);

      const segGeo = this.trackGeo(new THREE.CylinderGeometry(spec.rBot, spec.rTop, spec.len, 6));
      const segMesh = new THREE.Mesh(segGeo, spec.mat);
      segMesh.rotation.x = Math.PI / 2;
      segMesh.position.set(0, 0, -spec.len * 0.48);
      this.enableShadows(segMesh);
      segPivot.add(segMesh);

      this.tailSegments.push(segPivot);
      tailParent = segPivot;
    }

    // World-space shockwave ring mesh (cleaned up in dispose)
    const shockGeo = this.trackGeo(new THREE.RingGeometry(0.58, 1.0, 32));
    this.shockwaveMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xb8dcff,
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

    scene.add(this.group);
    this.reset();
  }

  private buildLeg(
    upperMat: THREE.MeshStandardMaterial,
    lowerMat: THREE.MeshStandardMaterial,
    pawMat: THREE.MeshStandardMaterial,
    x: number,
    y: number,
    z: number,
    isFront: boolean
  ): LegRig {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(x, y, z);
    this.bodyPivot.add(hipPivot);

    const upperLen = isFront ? 1.08 : 1.04;
    const upperGeo = this.trackGeo(
      new THREE.CylinderGeometry(isFront ? 0.34 : 0.38, 0.24, upperLen, 7)
    );
    const upperMesh = new THREE.Mesh(upperGeo, upperMat);
    upperMesh.position.set(0, -upperLen * 0.5, 0);
    this.enableShadows(upperMesh);
    hipPivot.add(upperMesh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -upperLen, 0);
    hipPivot.add(kneePivot);

    const lowerLen = isFront ? 0.94 : 0.88;
    const lowerGeo = this.trackGeo(new THREE.CylinderGeometry(0.21, 0.16, lowerLen, 6));
    const lowerMesh = new THREE.Mesh(lowerGeo, lowerMat);
    lowerMesh.position.set(0, -lowerLen * 0.5, 0);
    this.enableShadows(lowerMesh);
    kneePivot.add(lowerMesh);

    const pawGeo = this.trackGeo(new THREE.BoxGeometry(0.36, 0.18, 0.5));
    const pawMesh = new THREE.Mesh(pawGeo, pawMat);
    pawMesh.position.set(0, -lowerLen + 0.06, 0.1);
    this.enableShadows(pawMesh);
    kneePivot.add(pawMesh);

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
    const out: AttackHitbox[] = [];
    if (this.primaryHitbox.active) out.push(this.primaryHitbox);
    if (this.tipHitbox.active) out.push(this.tipHitbox);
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
    this.recoverDuration = 0.85;
    this.walkCycle = 0;
    this.strafeDir = 1;
    this.strafeSwitchTimer = 2.4;
    this.chaseMinTimer = 0.45;
    this.backstepCooldown = 2.5;
    this.hitFlashTimer = 0;
    this.lastAttack = null;
    this.repeatCount = 0;
    this.stumbleOnRecover = false;
    this.event1Fired = false;
    this.event2Fired = false;
    this.spin2HitIdAssigned = false;

    this.clearHitboxes();

    this.shockwaveActive = false;
    this.shockwaveMesh.visible = false;
    this.shockwaveMat.opacity = 0;
    this.bladeTipMesh.visible = false;
    this.bladeGlintMesh.visible = false;
    this.bladeGlintMat.opacity = 0;
    this.slashTrailMesh.visible = false;
    this.slashTrailMat.opacity = 0;

    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0, 0, 0);
    this.neckPivot.rotation.set(0, 0, 0);
    this.headPivot.rotation.set(0, 0, 0);
    this.swordPivot.rotation.set(0, -0.32, -0.14);

    this.eyeMat.emissiveIntensity = 2.0;
    this.bladeMat.emissiveIntensity = 0.35;
    this.setFurEmissive(0x000000, 0);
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
      this.clearHitboxes();
      this.bladeTipMesh.visible = false;
      this.bladeGlintMesh.visible = false;
      this.slashTrailMesh.visible = false;
      this.stateTimer += clampedDt;
      this.animateDead();
      this.group.rotation.y = this.rotationY;
      this.group.updateMatrixWorld(true);
      return;
    }

    // Phase 2 transition (< 50% HP)
    if (!this.phase2Triggered && this.hp < this.maxHp * 0.5) {
      this.phase2Triggered = true;
      this.phase = 2;
      sound.playBossRoar();
      onParticle?.(
        new THREE.Vector3(this.position.x, this.position.y + 2.4, this.position.z),
        0xb8dcff,
        22,
        7.5
      );
    }

    const isLimping = this.hp > 0 && this.hp < this.maxHp * 0.18;

    if (this.backstepCooldown > 0) {
      this.backstepCooldown = Math.max(0, this.backstepCooldown - clampedDt);
    }

    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const angleToPlayer = Math.atan2(dx, dz);
    const angleDiff = Math.abs(normalizeAngle(angleToPlayer - this.rotationY));

    const comboSpeed = this.phase === 2 ? 1.12 : 1.0;

    switch (this.state) {
      case 'idle': {
        this.clearHitboxes();
        this.state = 'chase';
        this.stateTimer = 0;
        break;
      }

      case 'chase': {
        this.clearHitboxes();
        this.stateTimer += clampedDt;
        this.chaseMinTimer = Math.max(0, this.chaseMinTimer - clampedDt);
        this.strafeSwitchTimer -= clampedDt;
        if (this.strafeSwitchTimer <= 0) {
          this.strafeDir *= -1;
          this.strafeSwitchTimer = this.phase === 2 ? 1.6 + Math.random() * 1.1 : 2.1 + Math.random() * 1.4;
        }

        const turnRate = (this.phase === 2 ? TURN_SPEED_P2 : TURN_SPEED_P1) * (isLimping ? 0.72 : 1.0);
        this.rotationY = rotateToward(this.rotationY, angleToPlayer, turnRate * clampedDt);

        const baseSpeed = this.phase === 2 ? STALK_SPEED_P2 : STALK_SPEED_P1;
        const moveSpeed = baseSpeed * (isLimping ? LIMP_SPEED_SCALE : 1.0);
        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        const rightX = Math.cos(this.rotationY);
        const rightZ = -Math.sin(this.rotationY);

        if (dist > 7.2) {
          // Agile wolf bound forward to close gap
          const leapScale = isLimping ? 0.85 : this.phase === 2 ? 1.32 : 1.18;
          this.position.x += fwdX * moveSpeed * leapScale * clampedDt;
          this.position.z += fwdZ * moveSpeed * leapScale * clampedDt;
          this.walkCycle += clampedDt * (isLimping ? 4.4 : 7.6);
        } else if (dist > 4.2) {
          // Circle / stalk laterally while closing slowly
          this.position.x += (fwdX * 0.48 + rightX * this.strafeDir * 0.85) * moveSpeed * clampedDt;
          this.position.z += (fwdZ * 0.48 + rightZ * this.strafeDir * 0.85) * moveSpeed * clampedDt;
          this.walkCycle += clampedDt * (isLimping ? 3.8 : 6.2);
        } else {
          // Close-range prowling strafe
          this.position.x += rightX * this.strafeDir * moveSpeed * 0.75 * clampedDt;
          this.position.z += rightZ * this.strafeDir * moveSpeed * 0.75 * clampedDt;
          this.walkCycle += clampedDt * (isLimping ? 3.2 : 5.2);
        }

        if (this.chaseMinTimer <= 0) {
          this.trySelectAttack(dist, angleDiff);
        }
        break;
      }

      case 'double_spin': {
        this.stateTimer += clampedDt * comboSpeed;
        const t = this.stateTimer;

        // Track player slightly during initial windup only
        if (t < 0.42) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.0 * clampedDt);
        }

        // Spin 1 forward lunge impulse (0.62..0.92)
        if (t >= 0.62 && t <= 0.92) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 4.8 * clampedDt;
          this.position.z += fwdZ * 4.8 * clampedDt;
        }
        // Spin 2 forward lunge impulse (1.16..1.48)
        if (t >= 1.16 && t <= 1.48) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 5.2 * clampedDt;
          this.position.z += fwdZ * 5.2 * clampedDt;
        }

        if (!this.event1Fired && t >= 0.62) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }
        if (!this.spin2HitIdAssigned && t >= 0.95) {
          this.spin2HitIdAssigned = true;
          const nextId = ++this.hitIdCounter;
          this.primaryHitbox.hitId = nextId;
          this.tipHitbox.hitId = nextId;
        }
        if (!this.event2Fired && t >= 1.16) {
          this.event2Fired = true;
          sound.playSwordSwing(true);
        }

        if (t >= 1.48) {
          this.clearHitboxes();
          this.stumbleOnRecover = isLimping;
          this.enterRecover(isLimping ? 1.45 : 0.85);
        }
        break;
      }

      case 'backstep_lunge': {
        this.stateTimer += clampedDt * comboSpeed;
        const t = this.stateTimer;

        // 0.00..0.38: rapid backward leap (no hitbox)
        if (t < 0.38) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 4.5 * clampedDt);
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          const leapBackSpeed = this.phase === 2 ? 15.5 : 13.5;
          this.position.x -= fwdX * leapBackSpeed * clampedDt;
          this.position.z -= fwdZ * leapBackSpeed * clampedDt;
          const arcP = t / 0.38;
          this.position.y = Math.sin(arcP * Math.PI) * 1.45;
          if (!this.event1Fired) {
            this.event1Fired = true;
            onParticle?.(
              new THREE.Vector3(this.position.x, 0.15, this.position.z),
              0x9aa6b5,
              10,
              4.2
            );
          }
        } else if (t < 0.64) {
          // 0.38..0.64: landing pause aiming at player (glint!)
          this.position.y = 0;
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 7.5 * clampedDt);
        } else if (t < 0.94) {
          // 0.64..0.94: high-speed forward dash & cleave
          this.position.y = 0;
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          const dashSpeed = this.phase === 2 ? 23.0 : 20.5;
          this.position.x += fwdX * dashSpeed * clampedDt;
          this.position.z += fwdZ * dashSpeed * clampedDt;
          if (!this.event2Fired && t >= 0.65) {
            this.event2Fired = true;
            sound.playSwordSwing(true);
          }
        } else {
          this.position.y = 0;
          this.clearHitboxes();
          this.backstepCooldown = this.phase === 2 ? 4.2 : 5.6;
          this.stumbleOnRecover = false;
          this.enterRecover(0.78);
        }
        break;
      }

      case 'overhead_cleave': {
        this.stateTimer += clampedDt * comboSpeed;
        const t = this.stateTimer;

        if (t < 0.52) {
          this.rotationY = rotateToward(this.rotationY, angleToPlayer, 3.6 * clampedDt);
        }
        if (t >= 0.68 && t <= 0.84) {
          const fwdX = Math.sin(this.rotationY);
          const fwdZ = Math.cos(this.rotationY);
          this.position.x += fwdX * 5.2 * clampedDt;
          this.position.z += fwdZ * 5.2 * clampedDt;
        }

        if (!this.event1Fired && t >= 0.68) {
          this.event1Fired = true;
          sound.playSwordSwing(true);
        }

        if (!this.event2Fired && t >= 0.82) {
          this.event2Fired = true;
          this.forwardVec.set(Math.sin(this.rotationY), 0, Math.cos(this.rotationY));
          const impactPos = new THREE.Vector3(
            this.position.x + this.forwardVec.x * 3.2,
            0.1,
            this.position.z + this.forwardVec.z * 3.2
          );
          sound.playBossSlam();
          this.spawnShockwave(impactPos, 2.9, 0.44);
          onShockwave?.(impactPos.clone(), 2.6, 0.8);
          onParticle?.(impactPos.clone(), 0xc4ddf5, 16, 6.0);
        }

        if (t >= 0.98) {
          this.clearHitboxes();
          this.stumbleOnRecover = false;
          this.enterRecover(0.72);
        }
        break;
      }

      case 'recover': {
        this.clearHitboxes();
        this.stateTimer += clampedDt;
        if (this.stateTimer >= this.recoverDuration) {
          this.stumbleOnRecover = false;
          this.state = 'chase';
          this.stateTimer = 0;
          this.chaseMinTimer = this.phase === 2 ? 0.25 : 0.42;
        }
        break;
      }
    }

    this.group.position.y = this.position.y;
    this.group.rotation.y = this.rotationY;

    // Update rig animations first, then force world matrix update, then sync hitboxes to exact sword world pos
    this.updateVisuals(clampedDt, comboSpeed, isLimping);
    this.group.updateMatrixWorld(true);
    this.syncHitboxes();
  }

  private syncHitboxes(): void {
    const t = this.stateTimer;

    if (this.state === 'double_spin') {
      const spin1Active = t >= 0.65 && t <= 0.90;
      const spin2Active = t >= 1.19 && t <= 1.45;
      if (spin1Active || spin2Active) {
        this.bladeMidAnchor.getWorldPosition(this.bladeMidPos);
        this.bladeTipMesh.getWorldPosition(this.bladeTipPos);

        const radius = spin2Active ? 1.8 : 1.75;
        const damage = spin2Active ? 32 : 28;
        const staminaDamage = spin2Active ? 36 : 32;
        const knockback = spin2Active ? 8.5 : 8.0;

        this.primaryHitbox.active = true;
        this.primaryHitbox.origin.copy(this.bladeMidPos);
        this.primaryHitbox.radius = radius;
        this.primaryHitbox.damage = damage;
        this.primaryHitbox.staminaDamage = staminaDamage;
        this.primaryHitbox.knockback = knockback;
        this.primaryHitbox.isShockwave = false;

        this.tipHitbox.active = true;
        this.tipHitbox.origin.copy(this.bladeTipPos);
        this.tipHitbox.radius = radius;
        this.tipHitbox.damage = damage;
        this.tipHitbox.staminaDamage = staminaDamage;
        this.tipHitbox.knockback = knockback;
        this.tipHitbox.isShockwave = false;
      } else {
        this.clearHitboxes();
      }
      return;
    }

    if (this.state === 'backstep_lunge') {
      if (t >= 0.68 && t <= 0.92) {
        this.bladeMidAnchor.getWorldPosition(this.bladeMidPos);
        this.bladeTipMesh.getWorldPosition(this.bladeTipPos);

        this.primaryHitbox.active = true;
        this.primaryHitbox.origin.copy(this.bladeMidPos);
        this.primaryHitbox.radius = 1.7;
        this.primaryHitbox.damage = 34;
        this.primaryHitbox.staminaDamage = 36;
        this.primaryHitbox.knockback = 9.0;
        this.primaryHitbox.isShockwave = false;

        this.tipHitbox.active = true;
        this.tipHitbox.origin.copy(this.bladeTipPos);
        this.tipHitbox.radius = 1.7;
        this.tipHitbox.damage = 34;
        this.tipHitbox.staminaDamage = 36;
        this.tipHitbox.knockback = 9.0;
        this.tipHitbox.isShockwave = false;
      } else {
        this.clearHitboxes();
      }
      return;
    }

    if (this.state === 'overhead_cleave') {
      if (t >= 0.82 && t <= 0.96) {
        const fwdX = Math.sin(this.rotationY);
        const fwdZ = Math.cos(this.rotationY);
        this.primaryHitbox.active = true;
        this.primaryHitbox.origin.set(
          this.position.x + fwdX * 3.1,
          0.85,
          this.position.z + fwdZ * 3.1
        );
        this.primaryHitbox.radius = 1.85;
        this.primaryHitbox.damage = 36;
        this.primaryHitbox.staminaDamage = 42;
        this.primaryHitbox.knockback = 9.5;
        this.primaryHitbox.isShockwave = false;

        this.tipHitbox.active = false;
      } else {
        this.clearHitboxes();
      }
      return;
    }

    this.clearHitboxes();
  }

  private clearHitboxes(): void {
    this.primaryHitbox.active = false;
    this.tipHitbox.active = false;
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
      this.clearHitboxes();
      this.bladeTipMesh.visible = false;
      this.bladeGlintMesh.visible = false;
      this.slashTrailMesh.visible = false;
      return true;
    }

    return false;
  }

  private trySelectAttack(dist: number, angleDiff: number): void {
    let chosen: SifAttackKind | null = null;

    if (dist < 4.4 && this.backstepCooldown <= 0 && Math.random() < (this.phase === 2 ? 0.45 : 0.34)) {
      chosen = 'backstep_lunge';
    } else if (dist < 6.4) {
      const roll = Math.random();
      const spinWeight = this.phase === 2 ? 0.52 : 0.44;
      if (roll < spinWeight) {
        chosen = 'double_spin';
      } else if (angleDiff < 1.15) {
        chosen = 'overhead_cleave';
      } else {
        chosen = 'double_spin';
      }
    } else if (dist < 10.5 && this.backstepCooldown <= 0 && angleDiff < 1.0) {
      chosen = 'backstep_lunge';
    }

    if (chosen) {
      if (chosen === this.lastAttack && this.repeatCount >= 2) {
        chosen = chosen === 'double_spin' ? 'overhead_cleave' : 'double_spin';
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

  private startAttack(kind: SifAttackKind): void {
    this.state = kind;
    this.stateTimer = 0;
    this.event1Fired = false;
    this.event2Fired = false;
    this.spin2HitIdAssigned = false;
    this.stumbleOnRecover = false;

    const nextId = ++this.hitIdCounter;
    this.primaryHitbox.hitId = nextId;
    this.tipHitbox.hitId = nextId;
    this.clearHitboxes();
  }

  private enterRecover(duration: number): void {
    this.state = 'recover';
    this.stateTimer = 0;
    this.recoverDuration = duration;
    this.clearHitboxes();
  }

  private spawnShockwave(pos: THREE.Vector3, maxRadius: number, duration: number): void {
    this.shockwaveActive = true;
    this.shockwaveTimer = 0;
    this.shockwaveDuration = duration;
    this.shockwaveMaxRadius = maxRadius;
    this.shockwaveMesh.position.set(pos.x, 0.08, pos.z);
    this.shockwaveMesh.scale.set(0.4, 0.4, 1);
    this.shockwaveMesh.visible = true;
    this.shockwaveMat.opacity = 0.88;
  }

  private updateShockwaveVisual(dt: number): void {
    if (!this.shockwaveActive) return;
    this.shockwaveTimer += dt;
    const p = Math.min(1, this.shockwaveTimer / this.shockwaveDuration);
    const eased = 1 - Math.pow(1 - p, 2);
    const rScale = 0.4 + eased * (this.shockwaveMaxRadius - 0.4);
    this.shockwaveMesh.scale.set(rScale, rScale, 1);
    this.shockwaveMat.opacity = (1 - p) * 0.88;
    if (p >= 1) {
      this.shockwaveActive = false;
      this.shockwaveMesh.visible = false;
    }
  }

  private setFurEmissive(color: number, intensity: number): void {
    for (const mat of this.furMaterials) {
      mat.emissive.setHex(color);
      mat.emissiveIntensity = intensity;
    }
  }

  private updateVisuals(dt: number, comboSpeed: number, isLimping: boolean): void {
    if (this.hitFlashTimer > 0) {
      this.setFurEmissive(0xffffff, 0.72 * (this.hitFlashTimer / 0.18));
    } else {
      this.setFurEmissive(0x000000, 0);
    }

    this.eyeMat.emissiveIntensity = this.phase === 2 ? 2.8 : 2.0;
    this.bladeMat.emissiveIntensity = this.phase === 2 ? 0.52 : 0.35;

    let bodyYaw = 0;
    let bodyPitch = 0;
    let bodyRoll = 0;
    let bodyY = 0;
    let torsoPitch = 0;
    let neckPitch = 0;
    let neckYaw = 0;
    let headPitch = 0;
    let headYaw = 0;
    let swordRotX = 0;
    let swordRotY = -0.32;
    let swordRotZ = -0.14;

    let flHip = 0;
    let flKnee = 0;
    let frHip = 0;
    let frKnee = 0;
    let blHip = 0;
    let blKnee = 0;
    let brHip = 0;
    let brKnee = 0;

    let glintOpacity = 0;
    let glintScale = 0.5;
    let trailOpacity = 0;
    let trailRotZ = 0;

    const t = this.stateTimer;

    if (this.state === 'chase') {
      const s = Math.sin(this.walkCycle);
      const c = Math.cos(this.walkCycle);
      // Wolf trotting gait
      flHip = s * 0.42;
      flKnee = Math.max(0, -c) * 0.45;
      brHip = s * 0.42;
      brKnee = Math.max(0, -c) * 0.42;

      frHip = -s * 0.42;
      frKnee = Math.max(0, c) * 0.45;
      blHip = -s * 0.42;
      blKnee = Math.max(0, c) * 0.42;

      bodyY = Math.abs(s) * 0.12;
      neckPitch = -0.06 + s * 0.05;

      if (isLimping) {
        // DS1 homage: heavy limp tilt and dragging step
        const limpDip = Math.max(0, Math.sin(this.walkCycle * 0.5));
        bodyRoll = -0.16 - limpDip * 0.14;
        bodyY -= limpDip * 0.24;
        neckPitch = 0.22 + limpDip * 0.1;
        headPitch = 0.15;
        swordRotZ = -0.28;
        frHip *= 0.45;
        brHip *= 0.55;
      }
    } else if (this.state === 'double_spin') {
      if (t < 0.62) {
        // Coil right and lower head; blade glints
        const p = t / 0.62;
        const ease = p * p;
        bodyYaw = -0.65 * ease;
        bodyY = -0.26 * ease;
        neckPitch = 0.34 * ease;
        neckYaw = -0.38 * ease;
        swordRotY = THREE.MathUtils.lerp(-0.32, 0.05, ease);
        swordRotZ = THREE.MathUtils.lerp(-0.14, 0.0, ease);
        flHip = 0.35 * ease;
        frHip = -0.25 * ease;
        blHip = -0.3 * ease;
        brHip = 0.3 * ease;
        glintOpacity = p > 0.3 ? Math.sin(((p - 0.3) / 0.7) * Math.PI) * 0.92 : 0;
        glintScale = 0.7 + p * 0.95;
      } else if (t < 0.92) {
        // Spin 1: rapid 360-degree sweep
        const p = (t - 0.62) / 0.3;
        bodyYaw = -0.65 + p * Math.PI * 2;
        bodyY = 0.18 * Math.sin(p * Math.PI);
        neckPitch = 0.3;
        neckYaw = 0.2;
        swordRotY = 0.04;
        swordRotZ = 0.02;
        trailOpacity = 0.62 * Math.sin(p * Math.PI);
        trailRotZ = -Math.PI * 0.45;
      } else if (t < 1.16) {
        // Brief coil before Spin 2
        const p = (t - 0.92) / 0.24;
        bodyYaw = THREE.MathUtils.lerp(-0.65 + Math.PI * 2, Math.PI * 2 - 0.72, p);
        bodyY = -0.24 * Math.sin(p * Math.PI);
        neckPitch = 0.34;
        neckYaw = -0.32;
        swordRotY = 0.04;
        swordRotZ = 0.0;
        glintOpacity = 0.75 * Math.sin(p * Math.PI);
        glintScale = 1.25;
      } else {
        // Spin 2: second 360-degree sweep
        const p = Math.min(1, (t - 1.16) / 0.32);
        bodyYaw = -0.72 + p * Math.PI * 2;
        bodyY = 0.22 * Math.sin(p * Math.PI);
        neckPitch = 0.3;
        neckYaw = 0.24;
        swordRotY = 0.05;
        swordRotZ = 0.02;
        trailOpacity = 0.72 * Math.sin(p * Math.PI);
        trailRotZ = -Math.PI * 0.45;
      }
    } else if (this.state === 'backstep_lunge') {
      if (t < 0.38) {
        // Agile leap backward
        const p = t / 0.38;
        bodyPitch = -0.28 * Math.sin(p * Math.PI);
        neckPitch = -0.22;
        flHip = -0.65 * Math.sin(p * Math.PI);
        frHip = -0.65 * Math.sin(p * Math.PI);
        blHip = 0.55 * Math.sin(p * Math.PI);
        brHip = 0.55 * Math.sin(p * Math.PI);
        swordRotY = -0.45;
      } else if (t < 0.64) {
        // Crouched aim + glint telegraph
        const p = (t - 0.38) / 0.26;
        bodyY = -0.35;
        bodyPitch = 0.14;
        neckPitch = 0.26;
        neckYaw = -0.72;
        headYaw = -0.38;
        swordRotY = -0.22;
        swordRotZ = 0.04;
        flHip = 0.42;
        frHip = 0.42;
        blHip = -0.48;
        brHip = -0.48;
        glintOpacity = Math.sin(p * Math.PI) * 0.95;
        glintScale = 0.8 + p * 1.1;
      } else {
        // High-speed forward dash + wide horizontal cleave
        const p = Math.min(1, (t - 0.64) / 0.3);
        const swing = 1 - Math.pow(1 - p, 2);
        bodyPitch = 0.18 * (1 - p);
        neckPitch = 0.34;
        neckYaw = THREE.MathUtils.lerp(-0.95, 1.15, swing);
        headYaw = THREE.MathUtils.lerp(-0.45, 0.65, swing);
        swordRotY = THREE.MathUtils.lerp(-0.3, 0.28, swing);
        swordRotZ = 0.02;
        flHip = -0.55 * (1 - p);
        frHip = -0.35 * (1 - p);
        blHip = 0.62 * (1 - p);
        brHip = 0.5 * (1 - p);
        trailOpacity = 0.68 * Math.sin(p * Math.PI);
        trailRotZ = THREE.MathUtils.lerp(-1.2, 1.1, swing);
      }
    } else if (this.state === 'overhead_cleave') {
      if (t < 0.68) {
        // Rears head up high raising greatsword skyward
        const p = t / 0.68;
        const ease = 1 - Math.pow(1 - p, 2);
        bodyY = 0.2 * ease;
        bodyPitch = -0.22 * ease;
        neckPitch = -0.92 * ease;
        headPitch = -0.38 * ease;
        swordRotY = THREE.MathUtils.lerp(-0.32, -Math.PI * 0.5, ease);
        swordRotZ = THREE.MathUtils.lerp(-0.14, 0.92, ease);
        flHip = -0.45 * ease;
        frHip = -0.45 * ease;
        glintOpacity = p > 0.35 ? Math.sin(((p - 0.35) / 0.65) * Math.PI) * 0.85 : 0;
        glintScale = 0.7 + p * 0.8;
      } else if (t < 0.84) {
        // Fast downward slam
        const p = (t - 0.68) / 0.16;
        const slam = p * p;
        bodyY = THREE.MathUtils.lerp(0.2, -0.32, slam);
        bodyPitch = THREE.MathUtils.lerp(-0.22, 0.24, slam);
        neckPitch = THREE.MathUtils.lerp(-0.92, 0.58, slam);
        headPitch = THREE.MathUtils.lerp(-0.38, 0.28, slam);
        swordRotY = -Math.PI * 0.5;
        swordRotZ = THREE.MathUtils.lerp(0.92, -0.46, slam);
        flHip = 0.4 * slam;
        frHip = 0.4 * slam;
      } else {
        // Grounded impact hold
        bodyY = -0.3;
        bodyPitch = 0.22;
        neckPitch = 0.54;
        headPitch = 0.24;
        swordRotY = -Math.PI * 0.5;
        swordRotZ = -0.42;
        flHip = 0.38;
        frHip = 0.38;
      }
    } else if (this.state === 'recover') {
      const p = Math.min(1, t / Math.max(0.1, this.recoverDuration));
      if (this.stumbleOnRecover) {
        // Iconic low-HP stumble / collapse to one side after double_spin
        const collapse = Math.sin(p * Math.PI);
        bodyRoll = 0.48 * collapse;
        bodyY = -0.58 * collapse;
        neckPitch = 0.38 * collapse;
        headPitch = 0.25 * collapse;
        swordRotZ = -0.36 * collapse;
        flHip = 0.45 * collapse;
        frHip = -0.35 * collapse;
        blHip = 0.35 * collapse;
        brHip = -0.25 * collapse;
      } else {
        bodyY = THREE.MathUtils.lerp(-0.18, 0, p);
        neckPitch = THREE.MathUtils.lerp(0.22, 0, p);
      }
    }

    const isAttacking =
      this.state === 'double_spin' ||
      this.state === 'backstep_lunge' ||
      this.state === 'overhead_cleave';

    // Crisp dt * 34 attack animation blending so hitbox matches visual blade 100%
    const blend = isAttacking ? Math.min(1, dt * 34 * comboSpeed) : Math.min(1, dt * 12 * comboSpeed);

    // For double_spin, set bodyPivot.rotation.y directly so full 360-degree revolutions never unwrap backwards
    if (this.state === 'double_spin') {
      this.bodyPivot.rotation.y = bodyYaw;
    } else {
      this.bodyPivot.rotation.y = THREE.MathUtils.lerp(this.bodyPivot.rotation.y, bodyYaw, blend);
    }

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, blend);
    this.bodyPivot.rotation.x = THREE.MathUtils.lerp(this.bodyPivot.rotation.x, bodyPitch, blend);
    this.bodyPivot.rotation.z = THREE.MathUtils.lerp(this.bodyPivot.rotation.z, bodyRoll, blend);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, torsoPitch, blend);

    this.neckPivot.rotation.x = THREE.MathUtils.lerp(this.neckPivot.rotation.x, neckPitch, blend);
    this.neckPivot.rotation.y = THREE.MathUtils.lerp(this.neckPivot.rotation.y, neckYaw, blend);
    this.headPivot.rotation.x = THREE.MathUtils.lerp(this.headPivot.rotation.x, headPitch, blend);
    this.headPivot.rotation.y = THREE.MathUtils.lerp(this.headPivot.rotation.y, headYaw, blend);

    this.swordPivot.rotation.x = THREE.MathUtils.lerp(this.swordPivot.rotation.x, swordRotX, blend);
    this.swordPivot.rotation.y = THREE.MathUtils.lerp(this.swordPivot.rotation.y, swordRotY, blend);
    this.swordPivot.rotation.z = THREE.MathUtils.lerp(this.swordPivot.rotation.z, swordRotZ, blend);

    this.frontLeftLeg.hipPivot.rotation.x = THREE.MathUtils.lerp(this.frontLeftLeg.hipPivot.rotation.x, flHip, blend);
    this.frontLeftLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(this.frontLeftLeg.kneePivot.rotation.x, flKnee, blend);
    this.frontRightLeg.hipPivot.rotation.x = THREE.MathUtils.lerp(this.frontRightLeg.hipPivot.rotation.x, frHip, blend);
    this.frontRightLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(this.frontRightLeg.kneePivot.rotation.x, frKnee, blend);
    this.backLeftLeg.hipPivot.rotation.x = THREE.MathUtils.lerp(this.backLeftLeg.hipPivot.rotation.x, blHip, blend);
    this.backLeftLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(this.backLeftLeg.kneePivot.rotation.x, blKnee, blend);
    this.backRightLeg.hipPivot.rotation.x = THREE.MathUtils.lerp(this.backRightLeg.hipPivot.rotation.x, brHip, blend);
    this.backRightLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(this.backRightLeg.kneePivot.rotation.x, brKnee, blend);

    // Tail sway
    const tailTime = performance.now() * 0.0032;
    const tailAmp = isLimping ? 0.07 : 0.22;
    for (let i = 0; i < this.tailSegments.length; i++) {
      this.tailSegments[i].rotation.y = Math.sin(tailTime - i * 0.65) * tailAmp;
      this.tailSegments[i].rotation.x = isLimping ? -0.18 : 0.08 + Math.cos(tailTime - i * 0.5) * 0.06;
    }

    // Sword tip glint & crescent slash trail
    const showGlint = glintOpacity > 0.02;
    this.bladeTipMesh.visible = showGlint;
    this.bladeGlintMesh.visible = showGlint;
    this.bladeGlintMat.opacity = glintOpacity;
    this.bladeTipMesh.scale.setScalar(glintScale * 0.72);
    this.bladeGlintMesh.scale.setScalar(glintScale);

    this.slashTrailMesh.visible = trailOpacity > 0.02;
    this.slashTrailMat.opacity = trailOpacity;
    this.slashTrailMesh.rotation.z = trailRotZ;
  }

  private animateDead(): void {
    this.position.y = Math.max(0, this.position.y - 8 * 0.016);
    const p = Math.min(1, this.stateTimer / 1.55);
    const eased = 1 - Math.pow(1 - p, 2);

    this.bodyPivot.rotation.z = eased * (Math.PI * 0.45);
    this.bodyPivot.rotation.x = eased * 0.14;
    this.bodyPivot.position.y = -eased * 1.15;
    this.neckPivot.rotation.x = eased * 0.35;
    this.headPivot.rotation.x = eased * 0.22;
    this.swordPivot.rotation.z = -0.35 * eased;

    this.eyeMat.emissiveIntensity = Math.max(0, 2.0 * (1 - p));
    this.bladeMat.emissiveIntensity = Math.max(0, 0.35 * (1 - p));
    this.setFurEmissive(0x000000, 0);
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    scene.remove(this.shockwaveMesh);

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
