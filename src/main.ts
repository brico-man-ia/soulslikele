import * as THREE from 'three';
import './style.css';
import { AsylumArena } from './arena';
import { SoundEngine } from './audio';
import { createBoss } from './bosses/registry';
import { getBossLocale, type Lang, setLang, t } from './i18n';
import { PlayerController } from './player';
import {
  buildShareText,
  loadDailyState,
  PUBLIC_GAME_URL,
  recordAttempt,
} from './soulsle';
import { generateStoryCardBlob } from './storyCard';
import { TouchControls } from './touchControls';
import type { BossTarget, DailyState, GamePhase, IBoss, InputState } from './types';
import { GameUI } from './ui';

class SoulsLeGame {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sound: SoundEngine;
  private arena: AsylumArena;
  private player: PlayerController;
  private boss!: IBoss;
  private ui: GameUI;
  private touchControls: TouchControls;

  private daily: DailyState;
  private phase: GamePhase = 'menu';
  private lockedOn = true;
  private lockedTargetId: string | null = null;

  private cameraYaw = 0; // 0 looks toward -Z
  private cameraPitch = 0.28;
  private cameraPos = new THREE.Vector3(0, 4, 18);
  private cameraLookAt = new THREE.Vector3(0, 1.5, 0);

  private shakeIntensity = 0;
  private hitstopTimer = 0;
  private attemptElapsed = 0;
  private totalElapsed = 0;
  private lastTime = performance.now();

  private lastPlayerHitId = -1;
  private hitsTaken = 0;
  private consumedBossHitIds = new Set<number>();
  private isPointerLocked = false;
  private menuOrbitAngle = 0;

  private input: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    sprint: false,
    block: false,
    rollPressed: false,
    lightAttackPressed: false,
    heavyAttackPressed: false,
    estusPressed: false,
    lockOnPressed: false,
    mouseDeltaX: 0,
    mouseDeltaY: 0,
  };

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    const initialAspect = window.innerWidth / window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(
      this.getResponsiveFov(initialAspect),
      initialAspect,
      0.1,
      120
    );

    this.sound = new SoundEngine();
    this.arena = new AsylumArena(this.scene);
    this.player = new PlayerController(this.scene);
    this.daily = loadDailyState();

    this.ui = new GameUI({
      onStart: () => this.handleStartOrResume(),
      onRetry: () => this.startNewAttempt(),
      onToggleTouch: () => this.touchControls.toggleEnabled(),
      onChangeLang: (lang) => this.handleChangeLang(lang),
      onShareNative: () => this.handleShareNative(),
      onShareInstagramStory: () => this.handleShareInstagramStory(),
      onShareX: () => this.handleShareX(),
      onShareWhatsApp: () => this.handleShareWhatsApp(),
      onCopyResult: () => this.handleCopyResult(),
      onOpenResults: () => this.openResultModal(),
    });

    this.boss = createBoss(this.daily.bossId, this.scene);
    this.arena.setTheme(this.boss.arenaTheme);
    this.touchControls = new TouchControls(this.input, {
      onPause: () => {
        if (this.phase === 'playing') {
          this.phase = 'paused';
          this.touchControls.setVisible(false);
          this.ui.showStartModal(this.daily, true);
        }
      },
      onEnabledChange: (enabled) => {
        this.ui.setTouchMode(enabled);
      },
    });
    this.ui.setTouchMode(this.touchControls.isTouchDevice);
    this.resetBattleEntities();
    this.bindEvents(canvas);
    this.ui.showStartModal(this.daily, false);
    this.syncHUD();

    requestAnimationFrame((now) => this.loop(now));
  }

  private resetBattleEntities(): void {
    this.arena.reset();
    this.player.reset();
    this.boss.reset();
    this.attemptElapsed = 0;
    this.lastPlayerHitId = -1;
    this.hitsTaken = 0;
    this.consumedBossHitIds.clear();
    this.shakeIntensity = 0;
    this.hitstopTimer = 0;
    this.lockedOn = true;
    this.lockedTargetId = null;
    this.cameraYaw = 0;
    this.cameraPitch = 0.26;
    this.cameraPos.set(0, 3.8, 17.5);
    this.cameraLookAt.set(0, 2.0, -4);
  }

  private getActiveLockTarget(): BossTarget | null {
    if (!this.lockedOn || this.boss.isDead) return null;
    const alive = this.boss.getTargets().filter((t) => t.isAlive);
    if (alive.length === 0) return null;

    if (this.lockedTargetId) {
      const existing = alive.find((t) => t.id === this.lockedTargetId);
      if (existing) return existing;
    }

    // Pick closest alive target
    let closest = alive[0];
    let bestDist = Infinity;
    for (const t of alive) {
      const d = Math.hypot(
        t.position.x - this.player.position.x,
        t.position.z - this.player.position.z
      );
      if (d < bestDist) {
        bestDist = d;
        closest = t;
      }
    }
    this.lockedTargetId = closest.id;
    return closest;
  }

  private handleStartOrResume(): void {
    this.sound.unlock();
    this.sound.startAmbient();

    if (this.phase === 'paused') {
      this.phase = 'playing';
      this.ui.hideModals();
      this.touchControls.setVisible(true);
      this.requestPointerLockSafe();
      return;
    }

    if (this.daily.completed) {
      this.openResultModal();
      return;
    }

    this.startNewAttempt();
  }

  private startNewAttempt(): void {
    if (this.daily.completed) {
      this.openResultModal();
      return;
    }

    this.sound.unlock();
    this.sound.startAmbient();
    this.resetBattleEntities();
    this.phase = 'playing';
    this.ui.hideBanner();
    this.ui.hideModals();
    this.touchControls.setVisible(true);
    this.requestPointerLockSafe();
    this.syncHUD();
  }

  private openResultModal(): void {
    this.releasePointerLockSafe();
    this.ui.hideBanner();
    this.ui.showResultModal(this.daily, buildShareText(this.daily));
  }

  private handleChangeLang(lang: Lang): void {
    setLang(lang);
    this.ui.applyLanguage();
    this.syncHUD();

    const resultOpen = !document.getElementById('result-modal')?.classList.contains('hidden');
    if (resultOpen) {
      this.ui.showResultModal(this.daily, buildShareText(this.daily));
    } else if (this.phase === 'menu' || this.phase === 'paused') {
      this.ui.showStartModal(this.daily, this.phase === 'paused');
    }
  }

  private async handleShareNative(): Promise<void> {
    const s = t();
    const bossName = getBossLocale(this.daily.bossId).name;
    const text = buildShareText(this.daily);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `SoulsLikeLe #${this.daily.dayNumber} — ${bossName}`,
          text,
        });
        this.ui.setCopyFeedback(s.fbShared);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }
    await this.handleCopyResult();
  }

  private async handleShareInstagramStory(): Promise<void> {
    const s = t();
    this.ui.setCopyFeedback(s.fbGeneratingStory);
    try {
      const blob = await generateStoryCardBlob(this.daily);
      const filename = `soulslikele-story-${this.daily.dayNumber}.png`;
      const file = new File([blob], filename, { type: 'image/png' });

      if (
        typeof navigator.canShare === 'function' &&
        typeof navigator.share === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({
            files: [file],
            title: `SoulsLikeLe #${this.daily.dayNumber}`,
            text: buildShareText(this.daily),
          });
          this.ui.setCopyFeedback(s.fbStoryShared);
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            this.ui.setCopyFeedback('');
            return;
          }
        }
      }

      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

      try {
        await navigator.clipboard.writeText(PUBLIC_GAME_URL);
        this.ui.setCopyFeedback(s.fbStoryDownloadedAndCopied);
      } catch {
        this.ui.setCopyFeedback(s.fbStoryDownloaded);
      }
    } catch {
      this.ui.setCopyFeedback(s.fbStoryError);
    }
  }

  private handleShareX(): void {
    const text = buildShareText(this.daily);
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  private handleShareWhatsApp(): void {
    const text = buildShareText(this.daily);
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  private async handleCopyResult(): Promise<void> {
    const s = t();
    const text = buildShareText(this.daily);
    try {
      await navigator.clipboard.writeText(text);
      this.ui.setCopyFeedback(s.fbCopied);
    } catch {
      this.ui.setCopyFeedback(s.fbCopyFail);
    }
  }

  private requestPointerLockSafe(): void {
    if (this.touchControls.isTouchDevice) return;
    const canvas = this.renderer.domElement;
    if (canvas.requestPointerLock) {
      try {
        const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Pointer lock optional
          });
        }
      } catch {
        // Ignore
      }
    }
  }

  private releasePointerLockSafe(): void {
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
  }

  private bindEvents(canvas: HTMLCanvasElement): void {
    window.addEventListener('resize', () => {
      const aspect = window.innerWidth / window.innerHeight;
      this.camera.aspect = aspect;
      this.camera.fov = this.getResponsiveFov(aspect);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === canvas;
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('mousedown', (e) => {
      if (this.phase !== 'playing') return;
      this.sound.unlock();
      if (!this.isPointerLocked) {
        this.requestPointerLockSafe();
      }
      if (e.button === 0) {
        if (this.input.sprint) {
          this.input.heavyAttackPressed = true;
        } else {
          this.input.lightAttackPressed = true;
        }
      } else if (e.button === 1) {
        e.preventDefault();
        this.input.lockOnPressed = true;
      } else if (e.button === 2) {
        this.input.block = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) {
        this.input.block = false;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.phase !== 'playing') return;
      if (this.isPointerLocked) {
        this.input.mouseDeltaX += e.movementX;
        this.input.mouseDeltaY += e.movementY;
      }
    });

    window.addEventListener('keydown', (e) => {
      if (
        e.repeat &&
        (e.code === 'Space' ||
          e.code === 'KeyK' ||
          e.code === 'KeyI' ||
          e.code === 'KeyO' ||
          e.code === 'KeyJ' ||
          e.code === 'KeyU' ||
          e.code === 'Tab')
      ) {
        return;
      }

      if (e.code === 'Escape') {
        if (this.phase === 'playing') {
          this.phase = 'paused';
          this.releasePointerLockSafe();
          this.ui.showStartModal(this.daily, true);
        } else if (this.phase === 'paused') {
          this.handleStartOrResume();
        }
        return;
      }

      if (e.code === 'Enter' && this.phase === 'died' && !this.daily.completed) {
        this.startNewAttempt();
        return;
      }

      if (this.phase !== 'playing') return;

      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          this.input.forward = true;
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.input.backward = true;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.input.left = true;
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.input.right = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.input.sprint = true;
          break;
        case 'KeyJ':
          this.input.lightAttackPressed = true;
          break;
        case 'KeyU':
          this.input.heavyAttackPressed = true;
          break;
        case 'KeyK':
        case 'Space':
          e.preventDefault();
          this.input.rollPressed = true;
          break;
        case 'KeyI':
          this.input.estusPressed = true;
          break;
        case 'KeyL':
          this.input.block = true;
          break;
        case 'KeyO':
        case 'Tab':
          e.preventDefault();
          this.input.lockOnPressed = true;
          break;
      }
    });

    window.addEventListener('keyup', (e) => {
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          this.input.forward = false;
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.input.backward = false;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.input.left = false;
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.input.right = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.input.sprint = false;
          break;
        case 'KeyL':
          this.input.block = false;
          break;
      }
    });
  }

  private clearTransientInputs(): void {
    this.input.rollPressed = false;
    this.input.lightAttackPressed = false;
    this.input.heavyAttackPressed = false;
    this.input.estusPressed = false;
    this.input.lockOnPressed = false;
    this.input.mouseDeltaX = 0;
    this.input.mouseDeltaY = 0;
  }

  private loop(now: number): void {
    requestAnimationFrame((t) => this.loop(t));

    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.totalElapsed += rawDt;

    this.arena.update(rawDt, this.totalElapsed);

    if (this.phase === 'playing') {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer -= rawDt;
      } else {
        this.updatePlaying(rawDt);
      }
      this.updateCamera(rawDt);
      this.syncHUD();
    } else if (
      this.phase === 'died' ||
      this.phase === 'victory' ||
      this.phase === 'failed'
    ) {
      this.boss.update(rawDt, this.player.position, this.sound);
      this.updateCamera(rawDt);
    } else {
      this.menuOrbitAngle += rawDt * 0.14;
      const radius = 15.5;
      this.camera.position.set(
        Math.sin(this.menuOrbitAngle) * radius,
        5.8 + Math.sin(this.menuOrbitAngle * 2) * 0.6,
        Math.cos(this.menuOrbitAngle) * radius - 1.5
      );
      this.camera.lookAt(0, 2.4, -5.5);
      this.ui.updateLockOnReticle(false, 0, 0);
    }

    this.clearTransientInputs();
    this.renderer.render(this.scene, this.camera);
  }

  private updatePlaying(dt: number): void {
    this.attemptElapsed += dt;

    if (this.input.lockOnPressed) {
      const alive = this.boss.getTargets().filter((t) => t.isAlive);
      if (this.lockedOn && alive.length > 1) {
        // Cycle between duo targets, or toggle off after cycling
        const idx = alive.findIndex((t) => t.id === this.lockedTargetId);
        if (idx >= 0 && idx < alive.length - 1) {
          this.lockedTargetId = alive[idx + 1].id;
        } else {
          this.lockedOn = false;
          this.lockedTargetId = null;
        }
      } else {
        this.lockedOn = !this.lockedOn;
        if (!this.lockedOn) this.lockedTargetId = null;
      }
    }

    if (!this.lockedOn) {
      this.cameraYaw -= this.input.mouseDeltaX * 0.0026;
      this.cameraPitch = THREE.MathUtils.clamp(
        this.cameraPitch + this.input.mouseDeltaY * 0.0022,
        0.06,
        0.85
      );
    }

    const activeTarget = this.getActiveLockTarget();
    const lockPos = activeTarget ? activeTarget.position : null;

    this.player.update(
      dt,
      this.input,
      this.cameraYaw,
      lockPos,
      this.sound,
      (healPos) => {
        this.arena.spawnBurst(healPos, 0xffc845, 22, 3.6);
      }
    );

    this.boss.update(
      dt,
      this.player.position,
      this.sound,
      (pos, radius, strength) => {
        this.shakeIntensity = Math.max(this.shakeIntensity, strength * 0.65);
        this.arena.spawnBurst(pos, 0xd8a15d, Math.floor(18 + strength * 18), 5.5);

        for (const pillar of this.arena.pillars) {
          if (!pillar.intact) continue;
          const dist = Math.hypot(
            pos.x - pillar.position.x,
            pos.z - pillar.position.z
          );
          if (dist <= radius + pillar.radius * 0.9) {
            this.arena.breakPillar(pillar.id);
            this.sound.playPillarBreak();
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.5);
          }
        }
      },
      (pos, color, count, speed) => {
        this.arena.spawnBurst(pos, color, count, speed);
      }
    );

    // Arena walls & pillar collisions
    this.arena.resolveCircleCollision(this.player.position, this.player.radius);
    this.boss.resolveArenaCollision((pos, rad) =>
      this.arena.resolveCircleCollision(pos, rad)
    );

    // Soft entity separation against all living boss bodies
    this.resolveEntitySeparation();
    this.player.group.position.copy(this.player.position);

    // Combat hit detection
    this.resolveCombat();
  }

  private resolveEntitySeparation(): void {
    const targets = this.boss.getTargets();
    for (const target of targets) {
      if (!target.isAlive) continue;
      const dx = this.player.position.x - target.position.x;
      const dz = this.player.position.z - target.position.z;
      const dist = Math.hypot(dx, dz);
      const minDist = this.player.isInvulnerable
        ? this.player.radius + target.radius * 0.72
        : this.player.radius + target.radius * 0.95;

      if (dist < minDist && dist > 0.0001) {
        const push = minDist - dist;
        const nx = dx / dist;
        const nz = dz / dist;
        this.player.position.x += nx * push * 0.85;
        this.player.position.z += nz * push * 0.85;
        target.position.x -= nx * push * 0.15;
        target.position.z -= nz * push * 0.15;
        this.arena.resolveCircleCollision(this.player.position, this.player.radius);
        this.arena.resolveCircleCollision(target.position, target.radius);
      }
    }
  }

  private resolveCombat(): void {
    const targets = this.boss.getTargets();

    // 1. Player attack -> Any living boss target
    const pHit = this.player.activeHitbox;
    if (pHit.active && pHit.hitId !== this.lastPlayerHitId && !this.boss.isDead) {
      for (const target of targets) {
        if (!target.isAlive) continue;
        const dist = Math.hypot(
          pHit.origin.x - target.position.x,
          pHit.origin.z - target.position.z
        );
        if (dist <= pHit.radius + target.radius) {
          this.lastPlayerHitId = pHit.hitId;
          const isHeavy = pHit.damage >= 100;
          const bossDied = this.boss.takeDamage(pHit.damage, isHeavy, target.id);
          this.sound.playHit(isHeavy);
          this.ui.showBossDamage(pHit.damage, target.id);

          const sparkPos = new THREE.Vector3(
            (pHit.origin.x + target.position.x) * 0.5,
            1.6,
            (pHit.origin.z + target.position.z) * 0.5
          );
          this.arena.spawnBurst(
            sparkPos,
            0xc9382b,
            isHeavy ? 22 : 13,
            isHeavy ? 6 : 4.2
          );
          this.hitstopTimer = isHeavy ? 0.065 : 0.038;
          this.shakeIntensity = Math.max(this.shakeIntensity, isHeavy ? 0.28 : 0.12);

          if (bossDied) {
            this.handleVictory();
            return;
          }
          break;
        }
      }
    }

    // 2. Boss attacks -> Destructible pillars & Player
    const bossHitboxes = this.boss.getActiveHitboxes();
    for (const bHit of bossHitboxes) {
      if (!bHit.active || this.boss.isDead) continue;

      for (const pillar of this.arena.pillars) {
        if (!pillar.intact) continue;
        const pDist = Math.hypot(
          bHit.origin.x - pillar.position.x,
          bHit.origin.z - pillar.position.z
        );
        if (pDist <= bHit.radius + pillar.radius * 0.7) {
          this.arena.breakPillar(pillar.id);
          this.sound.playPillarBreak();
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.45);
        }
      }

      if (!this.consumedBossHitIds.has(bHit.hitId) && !this.player.isDead) {
        const dist = Math.hypot(
          bHit.origin.x - this.player.position.x,
          bHit.origin.z - this.player.position.z
        );
        if (dist <= bHit.radius + this.player.radius) {
          const result = this.player.takeDamage(
            bHit.damage,
            bHit.staminaDamage,
            bHit.knockback,
            bHit.origin,
            this.sound
          );

          if (result.dodged) {
            this.consumedBossHitIds.add(bHit.hitId);
            this.arena.spawnBurst(
              new THREE.Vector3(
                this.player.position.x,
                1.0,
                this.player.position.z
              ),
              0xb8d4ff,
              8,
              3.0
            );
          } else if (result.blocked || result.damaged) {
            this.consumedBossHitIds.add(bHit.hitId);
            if (result.damaged) {
              this.hitsTaken += 1;
            }
            const hitPos = new THREE.Vector3(
              this.player.position.x,
              1.3,
              this.player.position.z
            );
            if (result.blocked && !result.guardBroken) {
              this.arena.spawnBurst(hitPos, 0xffd27d, 16, 5.2);
              this.shakeIntensity = Math.max(this.shakeIntensity, 0.25);
              this.hitstopTimer = 0.04;
            } else {
              this.arena.spawnBurst(hitPos, 0xc92a2a, 24, 5.8);
              this.shakeIntensity = Math.max(this.shakeIntensity, 0.48);
              this.hitstopTimer = 0.065;
            }

            if (this.player.isDead) {
              this.handlePlayerDeath();
              return;
            }
          }
        }
      }
    }
  }

  private handlePlayerDeath(): void {
    const bossDamagePercent = this.boss.getProgressPercent
      ? this.boss.getProgressPercent()
      : Math.round(
          ((this.boss.maxHp - Math.max(0, this.boss.hp)) / this.boss.maxHp) * 100
        );
    this.daily = recordAttempt(
      this.daily,
      bossDamagePercent,
      false,
      this.attemptElapsed,
      this.player.estus
    );
    this.sound.playYouDied();
    this.touchControls.setVisible(false);
    this.releasePointerLockSafe();
    this.syncHUD();

    const s = t();
    const bossName = getBossLocale(this.daily.bossId).name;
    const remaining = this.daily.maxAttempts - this.daily.attempts.length;
    if (remaining > 0) {
      this.phase = 'died';
      this.ui.showBanner(
        'died',
        s.diedSubtitle(bossName, bossDamagePercent, remaining),
        true
      );
    } else {
      this.phase = 'failed';
      this.ui.showBanner(
        'failed',
        s.failedSubtitle(bossName, this.daily.maxAttempts, bossDamagePercent),
        false
      );
    }
  }

  private handleVictory(): void {
    const isNoHit = this.hitsTaken === 0;
    this.daily = recordAttempt(
      this.daily,
      100,
      true,
      this.attemptElapsed,
      this.player.estus,
      isNoHit
    );
    this.phase = 'victory';
    this.lockedOn = false;
    this.sound.playVictory();
    this.touchControls.setVisible(false);
    this.releasePointerLockSafe();
    this.syncHUD();

    const s = t();
    const bossName = getBossLocale(this.daily.bossId).name;
    const attemptNum = this.daily.attempts.length;
    this.ui.showBanner(
      'victory',
      s.victorySubtitle(
        bossName,
        attemptNum,
        this.daily.maxAttempts,
        this.player.estus,
        this.player.maxEstus,
        isNoHit
      ),
      false
    );
  }

  private getResponsiveFov(aspect: number): number {
    if (aspect < 0.85) return 72;
    if (aspect < 1.15) return 65;
    return 58;
  }

  private updateCamera(dt: number): void {
    const isPortrait = window.innerWidth < window.innerHeight;
    const isMobileView = isPortrait || this.touchControls.isTouchDevice;

    const targetPlayer = new THREE.Vector3(
      this.player.position.x,
      this.player.position.y + 1.55,
      this.player.position.z
    );

    const activeTarget = this.getActiveLockTarget();

    if (activeTarget) {
      const toBossX = activeTarget.position.x - this.player.position.x;
      const toBossZ = activeTarget.position.z - this.player.position.z;
      const desiredYaw = Math.atan2(-toBossX, -toBossZ);

      let diff = desiredYaw - this.cameraYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const yawFollow = isMobileView ? 11.5 : 7.5;
      this.cameraYaw += diff * Math.min(1, dt * yawFollow);
      this.cameraPitch = THREE.MathUtils.lerp(
        this.cameraPitch,
        isPortrait ? 0.30 : 0.24,
        Math.min(1, dt * 5)
      );
    }

    const camDist = isPortrait
      ? activeTarget
        ? 9.4
        : 8.4
      : isMobileView
        ? activeTarget
          ? 8.0
          : 7.0
        : activeTarget
          ? 7.0
          : 6.0;
    const horiz = Math.cos(this.cameraPitch) * camDist;
    const vert = Math.sin(this.cameraPitch) * camDist + (isPortrait ? 1.45 : 1.1);

    const shoulderOffset = activeTarget && !isPortrait ? 0.65 : 0;
    const rightX = Math.cos(this.cameraYaw) * shoulderOffset;
    const rightZ = -Math.sin(this.cameraYaw) * shoulderOffset;

    const desiredPos = new THREE.Vector3(
      this.player.position.x + Math.sin(this.cameraYaw) * horiz + rightX,
      Math.max(1.2, this.player.position.y + vert),
      this.player.position.z + Math.cos(this.cameraYaw) * horiz + rightZ
    );

    if (this.arena.bounds.circularRadius !== undefined) {
      const maxCamR = this.arena.bounds.circularRadius - 0.6;
      const cDist = Math.hypot(desiredPos.x, desiredPos.z);
      if (cDist > maxCamR && cDist > 0.001) {
        desiredPos.x = (desiredPos.x / cDist) * maxCamR;
        desiredPos.z = (desiredPos.z / cDist) * maxCamR;
      }
    } else {
      desiredPos.x = THREE.MathUtils.clamp(
        desiredPos.x,
        this.arena.bounds.minX + 0.6,
        this.arena.bounds.maxX - 0.6
      );
      desiredPos.z = THREE.MathUtils.clamp(
        desiredPos.z,
        this.arena.bounds.minZ + 0.6,
        this.arena.bounds.maxZ - 0.6
      );
    }

    const posFollow = isMobileView ? 14 : 10;
    this.cameraPos.lerp(desiredPos, Math.min(1, dt * posFollow));

    const lookBossWeight = isPortrait ? 0.38 : 0.55;
    const desiredLook = activeTarget
      ? targetPlayer.clone().lerp(activeTarget.lockOnPoint, lookBossWeight)
      : targetPlayer
          .clone()
          .add(
            new THREE.Vector3(
              -Math.sin(this.cameraYaw) * 3,
              0.2,
              -Math.cos(this.cameraYaw) * 3
            )
          );
    this.cameraLookAt.lerp(desiredLook, Math.min(1, dt * posFollow));

    this.camera.position.copy(this.cameraPos);
    if (this.shakeIntensity > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.z += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.9);
    }

    this.camera.lookAt(this.cameraLookAt);

    if (activeTarget && this.phase === 'playing') {
      const projected = activeTarget.lockOnPoint.clone().project(this.camera);
      const visible = projected.z < 1 && projected.z > -1;
      const screenX = (projected.x * 0.5 + 0.5) * window.innerWidth;
      const screenY = (-projected.y * 0.5 + 0.5) * window.innerHeight;
      this.ui.updateLockOnReticle(visible, screenX, screenY);
    } else {
      this.ui.updateLockOnReticle(false, 0, 0);
    }
  }

  private syncHUD(): void {
    const bossBars = this.boss.getHealthBars
      ? this.boss.getHealthBars()
      : [
          {
            id: this.boss.id,
            name: this.boss.name,
            hp: this.boss.hp,
            maxHp: this.boss.maxHp,
            enraged: this.boss.phase === 2,
          },
        ];

    this.ui.updateHUD({
      playerHp: this.player.hp,
      playerMaxHp: this.player.maxHp,
      playerStamina: this.player.stamina,
      playerMaxStamina: this.player.maxStamina,
      estus: this.player.estus,
      maxEstus: this.player.maxEstus,
      bossBars,
      elapsedSec: this.attemptElapsed,
      daily: this.daily,
      lockedOn: this.lockedOn,
    });
  }
}

new SoulsLeGame();
