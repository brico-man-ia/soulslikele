import { BOSS_ROSTER, getBossMeta } from './bosses/registry';
import type { AttemptRecord, BossId, DailyState } from './types';

const STORAGE_PREFIX = 'soulsle_daily_v3';
const EPOCH_DATE = '2026-11-29';
export const MAX_ATTEMPTS = 5;
export const PUBLIC_GAME_URL = 'https://brico-man-ia.github.io/soulslikele/';

function getLocalDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateKeyToUtcMs(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  return Date.UTC(y, m - 1, d);
}

function computeDayNumber(dateKey: string): number {
  const diffMs = parseDateKeyToUtcMs(dateKey) - parseDateKeyToUtcMs(EPOCH_DATE);
  const daysSinceEpoch = Math.floor(diffMs / 86_400_000);
  return Math.max(1, daysSinceEpoch + 1);
}

/**
 * Deterministic daily boss order across the full roster so every player
 * faces the exact same boss each day without repeating until a full cycle.
 */
export function getDailyBossId(now: Date = new Date()): BossId {
  const dayNumber = computeDayNumber(getLocalDateKey(now));
  const len = BOSS_ROSTER.length;
  // Coprime stride (5 is coprime with 12) gives a varied non-sequential cycle
  const index = ((dayNumber - 1) * 5) % len;
  return BOSS_ROSTER[index].id;
}

export function getTimeUntilNextDay(now: Date = new Date()): string {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0
  );
  const diffSec = Math.max(0, Math.floor((nextMidnight.getTime() - now.getTime()) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getStorageKey(dateKey: string): string {
  return `${STORAGE_PREFIX}_${dateKey}`;
}

function createFreshDailyState(dateKey: string, bossId: BossId): DailyState {
  const meta = getBossMeta(bossId);
  return {
    dateKey,
    dayNumber: computeDayNumber(dateKey),
    bossId: meta.id,
    bossName: meta.name,
    maxAttempts: MAX_ATTEMPTS,
    attempts: [],
    completed: false,
    won: false,
  };
}

function saveDailyState(state: DailyState): void {
  try {
    window.localStorage.setItem(getStorageKey(state.dateKey), JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadDailyState(): DailyState {
  const todayKey = getLocalDateKey();
  const bossId = getDailyBossId();
  const fresh = createFreshDailyState(todayKey, bossId);

  try {
    const raw = window.localStorage.getItem(getStorageKey(todayKey));
    if (!raw) return fresh;

    const parsed = JSON.parse(raw) as Partial<DailyState>;
    if (
      !parsed ||
      parsed.dateKey !== todayKey ||
      parsed.bossId !== bossId ||
      !Array.isArray(parsed.attempts)
    ) {
      return fresh;
    }

    const attempts: AttemptRecord[] = parsed.attempts.map((a, idx) => ({
      attemptNumber:
        typeof a.attemptNumber === 'number' ? a.attemptNumber : idx + 1,
      bossDamagePercent: Math.min(
        100,
        Math.max(0, Math.round(Number(a.bossDamagePercent) || 0))
      ),
      victory: Boolean(a.victory),
      noHit: Boolean(a.noHit),
      durationSec: Math.max(0, Number(a.durationSec) || 0),
      estusLeft: Math.max(0, Math.round(Number(a.estusLeft) || 0)),
    }));

    const won = attempts.some((a) => a.victory);
    const completed = won || attempts.length >= MAX_ATTEMPTS;

    return {
      dateKey: todayKey,
      dayNumber: computeDayNumber(todayKey),
      bossId: fresh.bossId,
      bossName: fresh.bossName,
      maxAttempts: MAX_ATTEMPTS,
      attempts,
      completed,
      won,
    };
  } catch {
    return fresh;
  }
}

export function recordAttempt(
  state: DailyState,
  bossDamagePercent: number,
  victory: boolean,
  durationSec: number,
  estusLeft: number,
  noHit = false
): DailyState {
  const clampedPct = victory
    ? 100
    : Math.min(99, Math.max(0, Math.round(bossDamagePercent)));

  const nextRecord: AttemptRecord = {
    attemptNumber: state.attempts.length + 1,
    bossDamagePercent: clampedPct,
    victory,
    noHit: victory && noHit,
    durationSec: Math.max(0, Math.round(durationSec)),
    estusLeft: Math.max(0, Math.round(estusLeft)),
  };

  const attempts = [...state.attempts, nextRecord];
  const won = state.won || victory;
  const completed = won || attempts.length >= state.maxAttempts;

  const updated: DailyState = {
    ...state,
    attempts,
    won,
    completed,
  };

  saveDailyState(updated);
  return updated;
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildProgressBar(percent: number): string {
  const clamped = Math.min(100, Math.max(0, percent));
  const filled = Math.round(clamped / 10);
  return `${'█'.repeat(filled)}${'░'.repeat(10 - filled)}`;
}

export function buildShareText(state: DailyState): string {
  const totalAttempts = state.attempts.length;
  const bestDamage = state.attempts.reduce(
    (max, a) => Math.max(max, a.bossDamagePercent),
    0
  );

  const keyAttempt =
    state.attempts.find((a) => a.victory) ?? state.attempts[state.attempts.length - 1];
  const isNoHitWin = Boolean(state.won && keyAttempt?.noHit);

  const headline = isNoHitWin
    ? '✨ ¡NO-HIT! ¡He vencido sin recibir daño al jefe del día en SoulsLikeLe!'
    : state.won
      ? '⚔️ ¡He vencido al jefe del día en SoulsLikeLe!'
      : '💀 He caído ante el jefe del día en SoulsLikeLe...';

  const summaryHeader = state.won
    ? `SoulsLikeLe #${state.dayNumber} — ${state.bossName} (${totalAttempts}/${state.maxAttempts} intentos)`
    : `SoulsLikeLe #${state.dayNumber} — ${state.bossName} (X/${state.maxAttempts} intentos · Mejor: ${bestDamage}%)`;

  const lines: string[] = [headline, summaryHeader, ''];

  for (const attempt of state.attempts) {
    const icon = attempt.victory ? '🏆' : '💀';
    const bar = buildProgressBar(attempt.bossDamagePercent);
    const suffix = attempt.victory && attempt.noHit ? ' ✨ NO-HIT' : '';
    lines.push(`${attempt.attemptNumber}. ${icon} ${bar} ${attempt.bossDamagePercent}%${suffix}`);
  }

  if (keyAttempt) {
    lines.push('');
    lines.push(
      `⏱️ ${formatTime(keyAttempt.durationSec)} | 🍾 ${keyAttempt.estusLeft}/5 Estus`
    );
  }

  lines.push(`👉 ${PUBLIC_GAME_URL}`);

  return lines.join('\n');
}
