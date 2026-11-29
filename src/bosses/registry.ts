import * as THREE from 'three';
import { AsylumDemon } from '../boss';
import type { BossId, BossMeta, IBoss } from '../types';
import { KnightArtorias } from './artorias';
import { BellGargoyles } from './bellGargoyles';
import { FourKings } from './fourKings';
import { GwynLordOfCinder } from './gwyn';
import { IronGolem } from './ironGolem';
import { GravelordNito } from './nito';
import { OrnsteinAndSmough } from './ornsteinSmough';
import { CrossbreedPriscilla } from './priscilla';
import { ChaosWitchQuelaag } from './quelaag';
import { GreatGreyWolfSif } from './sif';
import { TaurusDemon } from './taurusDemon';

export const BOSS_ROSTER: BossMeta[] = [
  {
    id: 'asylum_demon',
    name: 'Demonio del Refugio',
    subtitle: 'Refugio de los No Muertos',
    arenaTheme: 'asylum',
    maxHp: 850,
    difficulty: '★☆☆',
  },
  {
    id: 'taurus_demon',
    name: 'Demonio de Tauro',
    subtitle: 'Burgo de los No Muertos',
    arenaTheme: 'rampart',
    maxHp: 950,
    difficulty: '★★☆',
  },
  {
    id: 'bell_gargoyles',
    name: 'Gárgolas de la Campana',
    subtitle: 'Parroquia · Dúo',
    arenaTheme: 'rooftop',
    maxHp: 880,
    difficulty: '★★★',
  },
  {
    id: 'sif',
    name: 'Sif, el Gran Lobo Gris',
    subtitle: 'Jardín Tenebroso',
    arenaTheme: 'darkroot',
    maxHp: 900,
    difficulty: '★★★',
  },
  {
    id: 'quelaag',
    name: 'Quelaag, la Bruja del Caos',
    subtitle: 'Dominios de Quelaag',
    arenaTheme: 'chaos',
    maxHp: 1020,
    difficulty: '★★★',
  },
  {
    id: 'iron_golem',
    name: 'Gólem de Hierro',
    subtitle: 'Fortaleza de Sen',
    arenaTheme: 'sen',
    maxHp: 1150,
    difficulty: '★★☆',
  },
  {
    id: 'ornstein_smough',
    name: 'Ornstein y Smough',
    subtitle: 'Anor Londo · Dúo',
    arenaTheme: 'anor_londo',
    maxHp: 1040,
    difficulty: '★★★',
  },
  {
    id: 'priscilla',
    name: 'Priscilla la Mestiza',
    subtitle: 'Mundo Pintado de Ariamis',
    arenaTheme: 'painted_world',
    maxHp: 880,
    difficulty: '★★☆',
  },
  {
    id: 'nito',
    name: 'Nito, el Rey del Cementerio',
    subtitle: 'Tumba de los Gigantes',
    arenaTheme: 'tomb',
    maxHp: 1100,
    difficulty: '★★★',
  },
  {
    id: 'four_kings',
    name: 'Los Cuatro Reyes',
    subtitle: 'El Abismo · Contrarreloj',
    arenaTheme: 'abyss',
    maxHp: 1280,
    difficulty: '★★★',
  },
  {
    id: 'gwyn',
    name: 'Gwyn, Señor de la Ceniza',
    subtitle: 'Horno de la Primera Llama',
    arenaTheme: 'kiln',
    maxHp: 1120,
    difficulty: '★★★',
  },
  {
    id: 'artorias',
    name: 'Caballero Artorias',
    subtitle: 'DLC · Oolacile',
    arenaTheme: 'oolacile',
    maxHp: 1180,
    difficulty: '★★★',
  },
];

export function getBossMeta(id: BossId): BossMeta {
  return BOSS_ROSTER.find((b) => b.id === id) ?? BOSS_ROSTER[0];
}

export function getDailyFeaturedBossId(dayNumber: number): BossId {
  const index = Math.abs(dayNumber - 1) % BOSS_ROSTER.length;
  return BOSS_ROSTER[index].id;
}

export function createBoss(id: BossId, scene: THREE.Scene): IBoss {
  switch (id) {
    case 'taurus_demon':
      return new TaurusDemon(scene);
    case 'bell_gargoyles':
      return new BellGargoyles(scene);
    case 'sif':
      return new GreatGreyWolfSif(scene);
    case 'quelaag':
      return new ChaosWitchQuelaag(scene);
    case 'iron_golem':
      return new IronGolem(scene);
    case 'ornstein_smough':
      return new OrnsteinAndSmough(scene);
    case 'priscilla':
      return new CrossbreedPriscilla(scene);
    case 'nito':
      return new GravelordNito(scene);
    case 'four_kings':
      return new FourKings(scene);
    case 'gwyn':
      return new GwynLordOfCinder(scene);
    case 'artorias':
      return new KnightArtorias(scene);
    case 'asylum_demon':
    default:
      return new AsylumDemon(scene);
  }
}
