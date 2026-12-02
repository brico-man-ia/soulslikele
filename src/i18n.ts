import type { BossId } from './types';

export type Lang = 'en' | 'es';

const LANG_STORAGE_KEY = 'soulslikele_lang_v1';

let currentLang: Lang = loadSavedLang();

function loadSavedLang(): Lang {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'es') {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'en';
}

export function getLang(): Lang {
  return currentLang;
}

export function setLang(lang: Lang): void {
  currentLang = lang;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors
  }
  document.documentElement.lang = lang;
  document.title = t().pageTitle;
}

export interface BossLocale {
  name: string;
  subtitle: string;
}

const BOSS_STRINGS: Record<Lang, Record<BossId, BossLocale>> = {
  en: {
    asylum_demon: { name: 'Asylum Demon', subtitle: 'Undead Asylum' },
    taurus_demon: { name: 'Taurus Demon', subtitle: 'Undead Burg' },
    bell_gargoyles: { name: 'Bell Gargoyles', subtitle: 'Undead Parish · Duo' },
    sif: { name: 'Great Grey Wolf Sif', subtitle: 'Darkroot Garden' },
    quelaag: { name: 'Chaos Witch Quelaag', subtitle: "Quelaag's Domain" },
    iron_golem: { name: 'Iron Golem', subtitle: "Sen's Fortress" },
    ornstein_smough: { name: 'Ornstein & Smough', subtitle: 'Anor Londo · Duo' },
    priscilla: { name: 'Crossbreed Priscilla', subtitle: 'Painted World of Ariamis' },
    nito: { name: 'Gravelord Nito', subtitle: 'Tomb of the Giants' },
    four_kings: { name: 'The Four Kings', subtitle: 'The Abyss · DPS Race' },
    gwyn: { name: 'Gwyn, Lord of Cinder', subtitle: 'Kiln of the First Flame' },
    artorias: { name: 'Knight Artorias', subtitle: 'DLC · Oolacile' },
  },
  es: {
    asylum_demon: { name: 'Demonio del Refugio', subtitle: 'Refugio de los No Muertos' },
    taurus_demon: { name: 'Demonio de Tauro', subtitle: 'Burgo de los No Muertos' },
    bell_gargoyles: { name: 'Gárgolas de la Campana', subtitle: 'Parroquia · Dúo' },
    sif: { name: 'Sif, el Gran Lobo Gris', subtitle: 'Jardín Tenebroso' },
    quelaag: { name: 'Quelaag, la Bruja del Caos', subtitle: 'Dominios de Quelaag' },
    iron_golem: { name: 'Gólem de Hierro', subtitle: 'Fortaleza de Sen' },
    ornstein_smough: { name: 'Ornstein y Smough', subtitle: 'Anor Londo · Dúo' },
    priscilla: { name: 'Priscilla la Mestiza', subtitle: 'Mundo Pintado de Ariamis' },
    nito: { name: 'Nito, el Rey del Cementerio', subtitle: 'Tumba de los Gigantes' },
    four_kings: { name: 'Los Cuatro Reyes', subtitle: 'El Abismo · Contrarreloj' },
    gwyn: { name: 'Gwyn, Señor de la Ceniza', subtitle: 'Horno de la Primera Llama' },
    artorias: { name: 'Caballero Artorias', subtitle: 'DLC · Oolacile' },
  },
};

export function getBossLocale(bossId: BossId, lang: Lang = currentLang): BossLocale {
  return BOSS_STRINGS[lang][bossId];
}

export function getBossBarName(barId: string, fallbackName: string, lang: Lang = currentLang): string {
  const map: Record<Lang, Record<string, string>> = {
    en: {
      gargoyle_1: 'Bell Gargoyle',
      gargoyle_2: 'Bell Gargoyle II',
      ornstein: 'Dragonslayer Ornstein',
      smough: 'Executioner Smough',
    },
    es: {
      gargoyle_1: 'Gárgola de la Campana',
      gargoyle_2: 'Gárgola de la Campana II',
      ornstein: 'Ornstein, Asesino de Dragones',
      smough: 'Smough, el Verdugo',
    },
  };
  if (map[lang][barId]) return map[lang][barId];
  if (barId in BOSS_STRINGS[lang]) {
    return BOSS_STRINGS[lang][barId as BossId].name;
  }
  return fallbackName;
}

const STRINGS = {
  en: {
    pageTitle: 'SoulsLikeLe — Daily Boss',
    estusFlask: 'Estus Flask',
    lockOnHint: 'O: Lock-on · Esc: Pause',
    enragedSuffix: 'Fury',
    // Controls strip & grid
    ctrlMove: 'Move',
    ctrlMovement: 'Movement',
    ctrlSprint: 'Sprint',
    ctrlLight: 'Light',
    ctrlLightFull: 'Light Attack',
    ctrlHeavy: 'Heavy',
    ctrlHeavyFull: 'Heavy Attack',
    ctrlRoll: 'Roll',
    ctrlRollFull: 'Roll (i-frames)',
    ctrlEstus: 'Estus',
    ctrlEstusFull: 'Drink Estus',
    ctrlBlock: 'Shield',
    ctrlBlockFull: 'Shield Block',
    ctrlLock: 'Lock-on',
    ctrlLockFull: 'Lock-on Target',
    // Touch buttons & legend
    touchLock: 'LOCK',
    touchEstus: 'ESTUS',
    touchHeavy: 'HEAVY',
    touchBlock: 'SHIELD',
    touchLight: 'ATTACK',
    touchRoll: 'ROLL',
    touchLegendMoveLabel: 'Left Joystick',
    touchLegendMoveDesc: 'Move & sprint',
    touchLegendActLabel: 'Right Buttons',
    touchLegendActDesc: 'Roll · Attack · Shield · Estus',
    touchToggleOn: 'Touch Controls: ON',
    touchToggleOff: 'Touch Controls: OFF',
    // Start / Pause modal
    startDescPrefix: 'You have',
    startDescSuffix:
      'attempts today to defeat the daily boss. Learn its patterns, manage your stamina, and share your result.',
    btnEnterFog: 'ENTER THE FOG',
    btnContinue: 'RESUME',
    btnDailyDone: 'DAILY COMPLETE',
    btnNextAttempt: (next: number, max: number) => `NEXT ATTEMPT (${next}/${max})`,
    btnViewResults: "VIEW TODAY'S RESULT",
    historyHeading: "Today's attempts",
    historyAttempt: (n: number) => `Attempt ${n}`,
    historyDmg: (pct: number) => `${pct}% dmg`,
    // Banners
    bannerDied: 'YOU DIED',
    bannerVictory: 'VICTORY ACHIEVED',
    bannerFailed: 'OUT OF ATTEMPTS',
    bannerRetry: 'RETRY (Enter)',
    bannerViewResult: 'VIEW SOULSLIKELE RESULT',
    diedSubtitle: (boss: string, pct: number, rem: number) =>
      `Damage dealt to ${boss}: ${pct}% · ${rem} ${rem === 1 ? 'attempt' : 'attempts'} left today`,
    failedSubtitle: (boss: string, max: number, pct: number) =>
      `You used all ${max} attempts against ${boss} today (last: ${pct}%)`,
    victorySubtitle: (boss: string, attempt: number, max: number, estus: number, maxEstus: number, noHit: boolean) =>
      `${boss} felled on attempt ${attempt}/${max} · Estus: ${estus}/${maxEstus}${noHit ? ' · ✨ NO-HIT!' : ''}`,
    // Result modal
    resultVictoryTitle: 'VICTORY ACHIEVED',
    resultDefeatTitle: 'FALLEN IN BATTLE',
    noHitChip: '✦ NO-HIT · NO DAMAGE TAKEN ✦',
    statAttempts: 'Attempts',
    statBestDmg: 'Best dmg',
    statTime: 'Time',
    statEstus: 'Estus',
    nextBossIn: (hms: string) => `Next daily boss in ${hms}`,
    btnShareNative: 'SHARE RESULT',
    btnShareIg: 'IG Story',
    btnShareX: 'X / Twitter',
    btnShareWa: 'WhatsApp',
    btnCopyText: 'Copy text',
    // Feedbacks
    fbShared: 'Result shared!',
    fbCopied: 'Text copied to clipboard.',
    fbCopyFail: 'Could not copy automatically; select the text above.',
    fbGeneratingStory: 'Generating 9:16 Instagram Story card...',
    fbStoryShared: 'Card shared! Choose Instagram Stories.',
    fbStoryDownloadedAndCopied: '9:16 Story PNG downloaded and link copied!',
    fbStoryDownloaded: '9:16 Story PNG downloaded for Instagram Stories.',
    fbStoryError: 'Could not generate Story image.',
    // Share text & Story card
    shareWinNoHit: "✨ NO-HIT! I defeated today's boss without taking damage in SoulsLikeLe!",
    shareWin: "⚔️ I defeated today's boss in SoulsLikeLe!",
    shareLoss: "💀 I fell to today's boss in SoulsLikeLe...",
    shareAttemptsWon: (n: number, max: number) => `${n}/${max} attempts`,
    shareAttemptsLost: (max: number, best: number) => `X/${max} attempts · Best: ${best}%`,
    storySubtitleWin: "I defeated today's boss in SoulsLikeLe!",
    storySubtitleLoss: "I couldn't defeat today's boss in SoulsLikeLe...",
    storyHistoryHeading: 'COMBAT LOG',
    storyAttemptLabel: (n: number) => `Attempt ${n}`,
    storyFooterCta: "Can you defeat today's boss?",
    creatorBridge: 'Built by Brico-Man-IA — explore more experiments →',
  },
  es: {
    pageTitle: 'SoulsLikeLe — Jefe Diario',
    estusFlask: 'Frasco de Estus',
    lockOnHint: 'O: Fijar objetivo · Esc: Pausa',
    enragedSuffix: 'Furia',
    // Controls strip & grid
    ctrlMove: 'Mover',
    ctrlMovement: 'Movimiento',
    ctrlSprint: 'Esprintar',
    ctrlLight: 'Ligero',
    ctrlLightFull: 'Ataque ligero',
    ctrlHeavy: 'Pesado',
    ctrlHeavyFull: 'Ataque pesado',
    ctrlRoll: 'Rodar',
    ctrlRollFull: 'Rodar (i-frames)',
    ctrlEstus: 'Estus',
    ctrlEstusFull: 'Beber Estus',
    ctrlBlock: 'Escudo',
    ctrlBlockFull: 'Bloquear escudo',
    ctrlLock: 'Fijar',
    ctrlLockFull: 'Fijar objetivo',
    // Touch buttons & legend
    touchLock: 'FIJAR',
    touchEstus: 'ESTUS',
    touchHeavy: 'PESADO',
    touchBlock: 'ESCUDO',
    touchLight: 'ATAQUE',
    touchRoll: 'RODAR',
    touchLegendMoveLabel: 'Joystick izq.',
    touchLegendMoveDesc: 'Mover y esprintar',
    touchLegendActLabel: 'Botones der.',
    touchLegendActDesc: 'Rodar · Atacar · Escudo · Estus',
    touchToggleOn: 'Mando táctil: ON',
    touchToggleOff: 'Mando táctil: OFF',
    // Start / Pause modal
    startDescPrefix: 'Tienes',
    startDescSuffix:
      'intentos hoy para derrotar al jefe diario. Aprende sus patrones, gestiona tu estamina y comparte tu resultado.',
    btnEnterFog: 'ENTRAR A LA NIEBLA',
    btnContinue: 'CONTINUAR',
    btnDailyDone: 'RETO COMPLETADO',
    btnNextAttempt: (next: number, max: number) => `SIGUIENTE INTENTO (${next}/${max})`,
    btnViewResults: 'VER RESULTADO DEL DÍA',
    historyHeading: 'Intentos de hoy',
    historyAttempt: (n: number) => `Intento ${n}`,
    historyDmg: (pct: number) => `${pct}% daño`,
    // Banners
    bannerDied: 'HAS MUERTO',
    bannerVictory: 'VICTORIA LOGRADA',
    bannerFailed: 'SIN INTENTOS',
    bannerRetry: 'REINTENTAR (Enter)',
    bannerViewResult: 'VER RESULTADO SOULSLIKELE',
    diedSubtitle: (boss: string, pct: number, rem: number) =>
      `Daño infligido a ${boss}: ${pct}% · Te quedan ${rem} ${rem === 1 ? 'intento' : 'intentos'} hoy`,
    failedSubtitle: (boss: string, max: number, pct: number) =>
      `Has agotado tus ${max} intentos de hoy contra ${boss} (último: ${pct}%)`,
    victorySubtitle: (boss: string, attempt: number, max: number, estus: number, maxEstus: number, noHit: boolean) =>
      `${boss} derrotado en el intento ${attempt}/${max} · Estus: ${estus}/${maxEstus}${noHit ? ' · ✨ ¡NO-HIT!' : ''}`,
    // Result modal
    resultVictoryTitle: 'VICTORIA LOGRADA',
    resultDefeatTitle: 'HAS CAÍDO',
    noHitChip: '✦ NO-HIT · SIN RECIBIR DAÑO ✦',
    statAttempts: 'Intentos',
    statBestDmg: 'Mejor daño',
    statTime: 'Tiempo',
    statEstus: 'Estus',
    nextBossIn: (hms: string) => `Próximo jefe diario en ${hms}`,
    btnShareNative: 'COMPARTIR RESULTADO',
    btnShareIg: 'Historia IG',
    btnShareX: 'X / Twitter',
    btnShareWa: 'WhatsApp',
    btnCopyText: 'Copiar texto',
    // Feedbacks
    fbShared: '¡Resultado compartido!',
    fbCopied: 'Texto copiado al portapapeles.',
    fbCopyFail: 'No se pudo copiar automáticamente; selecciona el texto de arriba.',
    fbGeneratingStory: 'Generando tarjeta 9:16 para Historia de Instagram...',
    fbStoryShared: '¡Tarjeta compartida! Elige Historias de Instagram.',
    fbStoryDownloadedAndCopied:
      'Imagen 9:16 descargada para tu Historia de Instagram y enlace copiado.',
    fbStoryDownloaded:
      'Imagen 9:16 descargada lista para subir a tu Historia de Instagram.',
    fbStoryError: 'No se pudo generar la imagen de Historia.',
    // Share text & Story card
    shareWinNoHit:
      '✨ ¡NO-HIT! ¡He vencido sin recibir daño al jefe del día en SoulsLikeLe!',
    shareWin: '⚔️ ¡He vencido al jefe del día en SoulsLikeLe!',
    shareLoss: '💀 He caído ante el jefe del día en SoulsLikeLe...',
    shareAttemptsWon: (n: number, max: number) => `${n}/${max} intentos`,
    shareAttemptsLost: (max: number, best: number) => `X/${max} intentos · Mejor: ${best}%`,
    storySubtitleWin: '¡He vencido al jefe del día en SoulsLikeLe!',
    storySubtitleLoss: 'No pude derrotar al jefe del día en SoulsLikeLe...',
    storyHistoryHeading: 'HISTORIAL DE COMBATE',
    storyAttemptLabel: (n: number) => `Intento ${n}`,
    storyFooterCta: '¿Puedes vencer al jefe de hoy?',
    creatorBridge: 'Hecho por Brico-Man-IA — ver más experimentos →',
  },
} as const;

export function t(lang: Lang = currentLang) {
  return STRINGS[lang];
}
