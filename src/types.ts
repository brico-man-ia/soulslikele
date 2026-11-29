import * as THREE from 'three';
import type { SoundEngine } from './audio';

export type GamePhase = 'menu' | 'playing' | 'paused' | 'died' | 'victory' | 'failed';

export type BossId =
  | 'asylum_demon'
  | 'taurus_demon'
  | 'bell_gargoyles'
  | 'sif'
  | 'quelaag'
  | 'iron_golem'
  | 'ornstein_smough'
  | 'priscilla'
  | 'nito'
  | 'four_kings'
  | 'gwyn'
  | 'artorias';

export type ArenaTheme =
  | 'asylum'
  | 'rampart'
  | 'rooftop'
  | 'darkroot'
  | 'chaos'
  | 'sen'
  | 'anor_londo'
  | 'painted_world'
  | 'tomb'
  | 'abyss'
  | 'kiln'
  | 'oolacile';

export interface BossMeta {
  id: BossId;
  name: string;
  subtitle: string;
  arenaTheme: ArenaTheme;
  maxHp: number;
  difficulty: string;
}

export interface BossTarget {
  id: string;
  position: THREE.Vector3;
  radius: number;
  lockOnPoint: THREE.Vector3;
  isAlive: boolean;
}

export interface BossHealthBar {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  enraged?: boolean;
}

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  block: boolean;
  rollPressed: boolean;
  lightAttackPressed: boolean;
  heavyAttackPressed: boolean;
  estusPressed: boolean;
  lockOnPressed: boolean;
  mouseDeltaX: number;
  mouseDeltaY: number;
}

export interface ArenaPillar {
  id: number;
  position: THREE.Vector3;
  radius: number;
  intact: boolean;
  mesh: THREE.Group;
  rubbleMesh: THREE.Group;
}

export interface AttackHitbox {
  active: boolean;
  origin: THREE.Vector3;
  radius: number;
  damage: number;
  staminaDamage: number;
  knockback: number;
  isShockwave?: boolean;
  hitId: number;
}

export interface IBoss {
  readonly id: BossId;
  readonly name: string;
  readonly arenaTheme: ArenaTheme;
  readonly group: THREE.Group;
  readonly maxHp: number;
  hp: number;
  phase: 1 | 2;
  isDead: boolean;
  getTargets(): BossTarget[];
  getHealthBars?(): BossHealthBar[];
  getProgressPercent?(): number;
  getActiveHitboxes(): AttackHitbox[];
  resolveArenaCollision(resolveCircle: (pos: THREE.Vector3, radius: number) => void): void;
  reset(): void;
  update(
    dt: number,
    playerPos: THREE.Vector3,
    sound: SoundEngine,
    onShockwave?: (pos: THREE.Vector3, radius: number, strength: number) => void,
    onParticle?: (pos: THREE.Vector3, color: number, count: number, speed: number) => void
  ): void;
  takeDamage(amount: number, isHeavy: boolean, targetId?: string): boolean;
  dispose(scene: THREE.Scene): void;
}

export interface AttemptRecord {
  attemptNumber: number;
  bossDamagePercent: number; // 0..100
  victory: boolean;
  noHit?: boolean;
  durationSec: number;
  estusLeft: number;
}

export interface DailyState {
  dateKey: string;
  dayNumber: number;
  bossId: BossId;
  bossName: string;
  maxAttempts: number;
  attempts: AttemptRecord[];
  completed: boolean;
  won: boolean;
}
