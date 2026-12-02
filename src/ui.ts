import { getBossBarName, getBossLocale, getLang, type Lang, t } from './i18n';
import { formatTime, getTimeUntilNextDay } from './soulsle';
import type { BossHealthBar, DailyState } from './types';

export interface UICallbacks {
  onStart: () => void;
  onRetry: () => void;
  onToggleTouch: () => void;
  onChangeLang: (lang: Lang) => void;
  onShareNative: () => void;
  onShareInstagramStory: () => void;
  onShareX: () => void;
  onShareWhatsApp: () => void;
  onCopyResult: () => void;
  onOpenResults: () => void;
}

export interface HUDUpdateData {
  playerHp: number;
  playerMaxHp: number;
  playerStamina: number;
  playerMaxStamina: number;
  estus: number;
  maxEstus: number;
  bossBars: BossHealthBar[];
  elapsedSec: number;
  daily: DailyState;
  lockedOn: boolean;
}

function getRequiredEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element: #${id}`);
  }
  return el as T;
}

function clampPct(value: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(100, Math.max(0, (value / max) * 100));
}

export class GameUI {
  private readonly callbacks: UICallbacks;

  private readonly hud: HTMLElement;
  private readonly playerHpFill: HTMLElement;
  private readonly playerHpTrail: HTMLElement;
  private readonly playerStaminaFill: HTMLElement;
  private readonly playerStaminaTrail: HTMLElement;
  private readonly estusCount: HTMLElement;
  private readonly estusSlot: HTMLElement;
  private readonly hudDayLabel: HTMLElement;
  private readonly hudTimer: HTMLElement;
  private readonly hudAttempts: HTMLElement;
  private readonly bossHud: HTMLElement;
  private readonly lockonReticle: HTMLElement;

  private readonly bannerOverlay: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerSubtitle: HTMLElement;
  private readonly bannerActions: HTMLElement;

  private readonly startModal: HTMLElement;
  private readonly startDayBadge: HTMLElement;
  private readonly startBossTitle: HTMLElement;
  private readonly startMaxAttempts: HTMLElement;
  private readonly startHistory: HTMLElement;
  private readonly btnStart: HTMLButtonElement;
  private readonly btnToggleTouch: HTMLButtonElement;
  private readonly btnViewResults: HTMLButtonElement;

  private readonly resultModal: HTMLElement;
  private readonly resultEyebrow: HTMLElement;
  private readonly resultTitle: HTMLElement;
  private readonly resultNoHitChip: HTMLElement;
  private readonly resultStats: HTMLElement;
  private readonly resultGrid: HTMLElement;
  private readonly nextBossCountdown: HTMLElement;
  private readonly btnShareNative: HTMLButtonElement;
  private readonly btnShareIg: HTMLButtonElement;
  private readonly btnShareX: HTMLButtonElement;
  private readonly btnShareWa: HTMLButtonElement;
  private readonly btnCopyResult: HTMLButtonElement;
  private readonly copyFeedback: HTMLElement;
  private countdownTimer: number | null = null;

  private bossBarEls = new Map<
    string,
    {
      row: HTMLElement;
      nameEl: HTMLElement;
      popupEl: HTMLElement;
      fillEl: HTMLElement;
      trailEl: HTMLElement;
      cumulativeDamage: number;
      damageTimer: number | null;
    }
  >();
  private lastBossBarsKey = '';
  private lastPipsKey = '';
  private touchEnabled = false;

  constructor(callbacks: UICallbacks) {
    this.callbacks = callbacks;

    this.hud = getRequiredEl('hud');
    this.playerHpFill = getRequiredEl('player-hp-fill');
    this.playerHpTrail = getRequiredEl('player-hp-trail');
    this.playerStaminaFill = getRequiredEl('player-stamina-fill');
    this.playerStaminaTrail = getRequiredEl('player-stamina-trail');
    this.estusCount = getRequiredEl('estus-count');
    this.estusSlot = getRequiredEl('estus-slot');
    this.hudDayLabel = getRequiredEl('hud-day-label');
    this.hudTimer = getRequiredEl('hud-timer');
    this.hudAttempts = getRequiredEl('hud-attempts');
    this.bossHud = getRequiredEl('boss-hud');
    this.lockonReticle = getRequiredEl('lockon-reticle');

    this.bannerOverlay = getRequiredEl('banner-overlay');
    this.bannerTitle = getRequiredEl('banner-title');
    this.bannerSubtitle = getRequiredEl('banner-subtitle');
    this.bannerActions = getRequiredEl('banner-actions');

    this.startModal = getRequiredEl('start-modal');
    this.startDayBadge = getRequiredEl('start-day-badge');
    this.startBossTitle = getRequiredEl('start-boss-title');
    this.startMaxAttempts = getRequiredEl('start-max-attempts');
    this.startHistory = getRequiredEl('start-history');
    this.btnStart = getRequiredEl<HTMLButtonElement>('btn-start');
    this.btnToggleTouch = getRequiredEl<HTMLButtonElement>('btn-toggle-touch');
    this.btnViewResults = getRequiredEl<HTMLButtonElement>('btn-view-results');

    this.resultModal = getRequiredEl('result-modal');
    this.resultEyebrow = getRequiredEl('result-eyebrow');
    this.resultTitle = getRequiredEl('result-title');
    this.resultNoHitChip = getRequiredEl('result-nohit-chip');
    this.resultStats = getRequiredEl('result-stats');
    this.resultGrid = getRequiredEl('result-grid');
    this.nextBossCountdown = getRequiredEl('next-boss-countdown');
    this.btnShareNative = getRequiredEl<HTMLButtonElement>('btn-share-native');
    this.btnShareIg = getRequiredEl<HTMLButtonElement>('btn-share-ig');
    this.btnShareX = getRequiredEl<HTMLButtonElement>('btn-share-x');
    this.btnShareWa = getRequiredEl<HTMLButtonElement>('btn-share-wa');
    this.btnCopyResult = getRequiredEl<HTMLButtonElement>('btn-copy-result');
    this.copyFeedback = getRequiredEl('copy-feedback');

    this.btnStart.addEventListener('click', () => this.callbacks.onStart());
    this.btnToggleTouch.addEventListener('click', () => this.callbacks.onToggleTouch());
    this.btnViewResults.addEventListener('click', () => this.callbacks.onOpenResults());
    this.btnShareNative.addEventListener('click', () => this.callbacks.onShareNative());
    this.btnShareIg.addEventListener('click', () => this.callbacks.onShareInstagramStory());
    this.btnShareX.addEventListener('click', () => this.callbacks.onShareX());
    this.btnShareWa.addEventListener('click', () => this.callbacks.onShareWhatsApp());
    this.btnCopyResult.addEventListener('click', () => this.callbacks.onCopyResult());

    document.querySelectorAll<HTMLButtonElement>('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lang = btn.dataset.lang === 'es' ? 'es' : 'en';
        if (lang !== getLang()) {
          this.callbacks.onChangeLang(lang);
        }
      });
    });

    this.applyLanguage();
  }

  public applyLanguage(): void {
    const lang = getLang();
    const s = t(lang);

    document.documentElement.lang = lang;
    document.title = s.pageTitle;

    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n as keyof typeof s | undefined;
      if (!key) return;
      const val = s[key];
      if (typeof val === 'string') {
        el.textContent = val;
      }
    });

    document.querySelectorAll<HTMLButtonElement>('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
    });

    this.btnViewResults.textContent = s.btnViewResults;
    this.setTouchMode(this.touchEnabled);
  }

  public updateHUD(data: HUDUpdateData): void {
    const hpPct = `${clampPct(data.playerHp, data.playerMaxHp).toFixed(2)}%`;
    const staminaPct = `${clampPct(data.playerStamina, data.playerMaxStamina).toFixed(2)}%`;

    this.playerHpFill.style.width = hpPct;
    this.playerHpTrail.style.width = hpPct;

    this.playerStaminaFill.style.width = staminaPct;
    this.playerStaminaTrail.style.width = staminaPct;

    this.estusCount.textContent = `${data.estus} / ${data.maxEstus}`;
    this.estusSlot.classList.toggle('empty', data.estus <= 0);

    this.hudDayLabel.textContent = `SoulsLikeLe #${data.daily.dayNumber}`;
    this.hudTimer.textContent = formatTime(data.elapsedSec);

    this.renderBossBars(data.bossBars);

    this.hud.classList.toggle('locked-on', data.lockedOn);
    this.renderAttemptPips(data.daily);
  }

  private renderBossBars(bars: BossHealthBar[]): void {
    const key = bars.map((b) => b.id).join('|');
    if (key !== this.lastBossBarsKey) {
      this.lastBossBarsKey = key;
      for (const entry of this.bossBarEls.values()) {
        if (entry.damageTimer !== null) window.clearTimeout(entry.damageTimer);
      }
      this.bossBarEls.clear();
      this.bossHud.innerHTML = '';

      for (const bar of bars) {
        const row = document.createElement('div');
        row.className = 'boss-bar-group';

        const header = document.createElement('div');
        header.className = 'boss-header';

        const nameEl = document.createElement('span');
        nameEl.className = 'boss-name';

        const popupEl = document.createElement('span');
        popupEl.className = 'boss-damage-popup';

        header.append(nameEl, popupEl);

        const track = document.createElement('div');
        track.className = 'boss-bar-track';

        const trailEl = document.createElement('div');
        trailEl.className = 'bar-trail boss-trail';

        const fillEl = document.createElement('div');
        fillEl.className = 'bar-fill boss-fill';

        track.append(trailEl, fillEl);
        row.append(header, track);
        this.bossHud.appendChild(row);

        this.bossBarEls.set(bar.id, {
          row,
          nameEl,
          popupEl,
          fillEl,
          trailEl,
          cumulativeDamage: 0,
          damageTimer: null,
        });
      }
    }

    for (const bar of bars) {
      const entry = this.bossBarEls.get(bar.id);
      if (!entry) continue;
      const pct = `${clampPct(bar.hp, bar.maxHp).toFixed(2)}%`;
      entry.fillEl.style.width = pct;
      entry.trailEl.style.width = pct;
      const enraged = Boolean(bar.enraged);
      const localizedName = getBossBarName(bar.id, bar.name);
      entry.nameEl.textContent = enraged
        ? `${localizedName} · ${t().enragedSuffix}`
        : localizedName;
      entry.nameEl.classList.toggle('enraged', enraged);
      entry.fillEl.classList.toggle('enraged', enraged);
    }
  }

  private renderAttemptPips(daily: DailyState): void {
    const pipsKey = `${daily.dateKey}:${daily.maxAttempts}:${daily.attempts.length}:${daily.completed}:${daily.won}`;
    if (pipsKey === this.lastPipsKey) {
      return;
    }
    this.lastPipsKey = pipsKey;

    this.hudAttempts.innerHTML = '';
    for (let i = 0; i < daily.maxAttempts; i++) {
      const pip = document.createElement('span');
      pip.className = 'attempt-pip';

      const attempt = daily.attempts[i];
      if (attempt) {
        pip.classList.add(attempt.victory ? 'pip-victory' : 'pip-fail');
        pip.title = `Intento ${attempt.attemptNumber}: ${attempt.bossDamagePercent}%`;
      } else if (i === daily.attempts.length && !daily.completed) {
        pip.classList.add('pip-current');
        pip.title = `Intento actual (${i + 1}/${daily.maxAttempts})`;
      } else {
        pip.classList.add('pip-remaining');
      }

      this.hudAttempts.appendChild(pip);
    }
  }

  public showBossDamage(amount: number, targetId?: string): void {
    const rounded = Math.round(amount);
    if (rounded <= 0) return;

    const entry =
      (targetId ? this.bossBarEls.get(targetId) : undefined) ??
      this.bossBarEls.values().next().value;
    if (!entry) return;

    entry.cumulativeDamage += rounded;
    entry.popupEl.textContent = `${entry.cumulativeDamage}`;
    entry.popupEl.classList.remove('visible');
    void entry.popupEl.offsetWidth;
    entry.popupEl.classList.add('visible');

    if (entry.damageTimer !== null) {
      window.clearTimeout(entry.damageTimer);
    }

    entry.damageTimer = window.setTimeout(() => {
      entry.cumulativeDamage = 0;
      entry.popupEl.classList.remove('visible');
      entry.popupEl.textContent = '';
      entry.damageTimer = null;
    }, 1600);
  }

  public setTouchMode(enabled: boolean): void {
    this.touchEnabled = enabled;
    const s = t();
    this.btnToggleTouch.textContent = enabled ? s.touchToggleOn : s.touchToggleOff;
  }

  public updateLockOnReticle(visible: boolean, screenX: number, screenY: number): void {
    this.lockonReticle.classList.toggle('hidden', !visible);
    if (visible) {
      this.lockonReticle.style.left = `${screenX}px`;
      this.lockonReticle.style.top = `${screenY}px`;
    }
  }

  public showStartModal(daily: DailyState, isPause = false): void {
    this.hideBanner();
    this.stopCountdown();
    this.resultModal.classList.add('hidden');
    this.hud.classList.add('hidden');
    this.startModal.classList.remove('hidden');

    const s = t();
    const bossLoc = getBossLocale(daily.bossId);
    this.startDayBadge.textContent = `SOULSLIKELE #${daily.dayNumber} · ${bossLoc.subtitle.toUpperCase()}`;
    this.startBossTitle.textContent = bossLoc.name.toUpperCase();
    this.startMaxAttempts.textContent = String(daily.maxAttempts);

    if (isPause) {
      this.btnStart.textContent = s.btnContinue;
      this.btnStart.disabled = false;
    } else if (daily.completed) {
      this.btnStart.textContent = s.btnDailyDone;
      this.btnStart.disabled = true;
    } else if (daily.attempts.length === 0) {
      this.btnStart.textContent = s.btnEnterFog;
      this.btnStart.disabled = false;
    } else {
      this.btnStart.textContent = s.btnNextAttempt(daily.attempts.length + 1, daily.maxAttempts);
      this.btnStart.disabled = false;
    }

    this.btnViewResults.classList.toggle('hidden', !daily.completed);
    this.renderStartHistory(daily);
  }

  private renderStartHistory(daily: DailyState): void {
    if (daily.attempts.length === 0) {
      this.startHistory.classList.add('hidden');
      this.startHistory.innerHTML = '';
      return;
    }

    const s = t();
    this.startHistory.classList.remove('hidden');
    this.startHistory.innerHTML = '';

    const heading = document.createElement('div');
    heading.className = 'history-heading';
    heading.textContent = s.historyHeading;
    this.startHistory.appendChild(heading);

    for (const attempt of daily.attempts) {
      const row = document.createElement('div');
      row.className = `history-row ${attempt.victory ? 'is-victory' : 'is-fail'}`;

      const label = document.createElement('span');
      label.className = 'history-attempt';
      label.textContent = `${attempt.victory ? '🏆' : '💀'} ${s.historyAttempt(attempt.attemptNumber)}`;

      const dmg = document.createElement('span');
      dmg.className = 'history-dmg';
      dmg.textContent = s.historyDmg(attempt.bossDamagePercent);

      const meta = document.createElement('span');
      meta.className = 'history-meta';
      meta.textContent = `${formatTime(attempt.durationSec)} · ${attempt.estusLeft} Estus`;

      row.append(label, dmg, meta);
      this.startHistory.appendChild(row);
    }
  }

  public hideModals(): void {
    this.startModal.classList.add('hidden');
    this.resultModal.classList.add('hidden');
    this.hud.classList.remove('hidden');
  }

  public showBanner(
    type: 'died' | 'victory' | 'failed',
    subtitle: string,
    canRetry: boolean,
  ): void {
    const s = t();
    this.bannerOverlay.classList.remove('hidden', 'banner-died', 'banner-victory', 'banner-failed');
    this.bannerOverlay.classList.add(`banner-${type}`);

    if (type === 'victory') {
      this.bannerTitle.textContent = s.bannerVictory;
    } else if (type === 'failed') {
      this.bannerTitle.textContent = s.bannerFailed;
    } else {
      this.bannerTitle.textContent = s.bannerDied;
    }

    this.bannerSubtitle.textContent = subtitle;
    this.bannerActions.innerHTML = '';

    const actionBtn = document.createElement('button');
    actionBtn.className = 'btn-primary';

    if (canRetry) {
      actionBtn.textContent = s.bannerRetry;
      actionBtn.addEventListener('click', () => this.callbacks.onRetry());
    } else {
      actionBtn.textContent = s.bannerViewResult;
      actionBtn.addEventListener('click', () => this.callbacks.onOpenResults());
    }

    this.bannerActions.appendChild(actionBtn);
  }

  public hideBanner(): void {
    this.bannerOverlay.classList.add('hidden');
    this.bannerOverlay.classList.remove('banner-died', 'banner-victory', 'banner-failed');
    this.bannerActions.innerHTML = '';
  }

  public showResultModal(daily: DailyState, shareText: string): void {
    this.hideBanner();
    this.startModal.classList.add('hidden');
    this.hud.classList.add('hidden');
    this.resultModal.classList.remove('hidden');

    const s = t();
    this.resultEyebrow.textContent = `SOULSLIKELE #${daily.dayNumber} · ${daily.dateKey}`;
    this.resultTitle.textContent = daily.won ? s.resultVictoryTitle : s.resultDefeatTitle;
    this.resultTitle.classList.toggle('title-victory', daily.won);
    this.resultTitle.classList.toggle('title-defeat', !daily.won);

    const bestDamage = daily.attempts.reduce(
      (max, attempt) => Math.max(max, attempt.bossDamagePercent),
      0,
    );
    const keyAttempt =
      daily.attempts.find((a) => a.victory) ??
      daily.attempts[daily.attempts.length - 1];
    const isNoHit = Boolean(daily.won && keyAttempt?.noHit);
    this.resultNoHitChip.classList.toggle('hidden', !isNoHit);

    this.resultStats.innerHTML = '';
    const stats = [
      {
        label: s.statAttempts,
        value: daily.won
          ? `${daily.attempts.length}/${daily.maxAttempts}`
          : `X/${daily.maxAttempts}`,
      },
      { label: s.statBestDmg, value: `${bestDamage}%` },
      { label: s.statTime, value: keyAttempt ? formatTime(keyAttempt.durationSec) : '00:00' },
      { label: s.statEstus, value: keyAttempt ? `${keyAttempt.estusLeft}/5` : '0/5' },
    ];

    for (const stat of stats) {
      const box = document.createElement('div');
      box.className = 'stat-box';

      const val = document.createElement('span');
      val.className = 'stat-value';
      val.textContent = stat.value;

      const lbl = document.createElement('span');
      lbl.className = 'stat-label';
      lbl.textContent = stat.label;

      box.append(val, lbl);
      this.resultStats.appendChild(box);
    }

    this.resultGrid.textContent = shareText;
    this.copyFeedback.textContent = '';

    this.stopCountdown();
    const updateCountdown = () => {
      this.nextBossCountdown.textContent = t().nextBossIn(getTimeUntilNextDay());
    };
    updateCountdown();
    this.countdownTimer = window.setInterval(updateCountdown, 1000);
  }

  private stopCountdown(): void {
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  public setCopyFeedback(msg: string): void {
    this.copyFeedback.textContent = msg;
  }
}
