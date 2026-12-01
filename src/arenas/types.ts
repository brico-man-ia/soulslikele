import * as THREE from 'three';
import type { ArenaPillar } from '../types';

export interface ArenaBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** When defined, arena perimeter is a circle of this radius centered at (0, 0). */
  circularRadius?: number;
}

export interface ArenaLightPreset {
  bgColor: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  moonColor: number;
  moonIntensity: number;
  moonPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  emberColor: number;
  /** True for downward drifting particles (e.g. snowfall in Painted World). */
  emberFalling?: boolean;
}

export interface ArenaTorchVisual {
  outerFlame: THREE.Mesh;
  innerFlame: THREE.Mesh;
  phase: number;
  baseScaleY: number;
}

export interface ArenaTorchLight {
  light: THREE.PointLight;
  baseIntensity: number;
  phase: number;
}

export interface BuiltArena {
  root: THREE.Group;
  bounds: ArenaBounds;
  pillars: ArenaPillar[];
  torches: ArenaTorchVisual[];
  torchLights: ArenaTorchLight[];
  lighting: ArenaLightPreset;
  updateExtra?: (dt: number, elapsed: number) => void;
}
