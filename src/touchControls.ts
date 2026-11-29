import type { InputState } from './types';

export interface TouchControlsCallbacks {
  onPause?: () => void;
  onEnabledChange?: (enabled: boolean) => void;
}

/**
 * Translucent multi-touch virtual gamepad for mobile & tablet browsers.
 * Auto-enables on touch/mobile devices (and on first touchstart event),
 * and can also be toggled manually from the start/pause menu.
 */
export class TouchControls {
  private readonly container: HTMLElement;
  private readonly joyBase: HTMLElement;
  private readonly joyKnob: HTMLElement;
  private readonly input: InputState;
  private readonly callbacks?: TouchControlsCallbacks;

  private joyTouchId: number | null = null;
  private readonly joyMaxRadius = 46;
  private activeBlockTouches = new Set<number>();

  private enabled: boolean;
  private visible = false;

  constructor(input: InputState, callbacks?: TouchControlsCallbacks) {
    this.input = input;
    this.callbacks = callbacks;

    this.enabled =
      window.matchMedia('(pointer: coarse)').matches ||
      window.matchMedia('(any-pointer: coarse)').matches ||
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
      window.innerWidth <= 820;

    this.container = document.getElementById('touch-controls') as HTMLElement;
    this.joyBase = document.getElementById('touch-joystick-base') as HTMLElement;
    this.joyKnob = document.getElementById('touch-joystick-knob') as HTMLElement;

    this.syncBodyClass();

    // Fallback: if browser hides touch capabilities initially, auto-enable on first real touch
    if (!this.enabled) {
      window.addEventListener(
        'touchstart',
        () => {
          if (!this.enabled) {
            this.setEnabled(true);
          }
        },
        { passive: true, once: true }
      );
    }

    this.bindJoystick();
    this.bindActionButtons(callbacks);
  }

  public get isTouchDevice(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncBodyClass();
    this.updateContainerVisibility();
    this.callbacks?.onEnabledChange?.(this.enabled);
  }

  public toggleEnabled(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.updateContainerVisibility();
  }

  private syncBodyClass(): void {
    document.body.classList.toggle('is-touch-device', this.enabled);
  }

  private updateContainerVisibility(): void {
    const show = this.visible && this.enabled;
    this.container.classList.toggle('hidden', !show);
    if (!show) {
      this.resetAll();
    }
  }

  public resetAll(): void {
    this.joyTouchId = null;
    this.joyKnob.style.transform = 'translate(-50%, -50%)';
    this.joyBase.classList.remove('active');
    this.input.forward = false;
    this.input.backward = false;
    this.input.left = false;
    this.input.right = false;
    this.input.sprint = false;
    this.input.block = false;
    this.activeBlockTouches.clear();

    this.container.querySelectorAll('.touch-btn.pressed').forEach((el) => {
      el.classList.remove('pressed');
    });
  }

  private bindJoystick(): void {
    const updateFromPoint = (clientX: number, clientY: number) => {
      const rect = this.joyBase.getBoundingClientRect();
      const centerX = rect.left + rect.width * 0.5;
      const centerY = rect.top + rect.height * 0.5;
      let dx = clientX - centerX;
      let dy = clientY - centerY;
      const dist = Math.hypot(dx, dy);

      if (dist > this.joyMaxRadius) {
        dx = (dx / dist) * this.joyMaxRadius;
        dy = (dy / dist) * this.joyMaxRadius;
      }

      this.joyKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;

      const nx = dx / this.joyMaxRadius;
      const ny = dy / this.joyMaxRadius;
      const deadzone = 0.24;

      this.input.forward = ny < -deadzone;
      this.input.backward = ny > deadzone;
      this.input.left = nx < -deadzone;
      this.input.right = nx > deadzone;
      this.input.sprint = dist >= this.joyMaxRadius * 0.92;
    };

    const releaseJoy = () => {
      this.joyTouchId = null;
      this.joyKnob.style.transform = 'translate(-50%, -50%)';
      this.joyBase.classList.remove('active');
      this.input.forward = false;
      this.input.backward = false;
      this.input.left = false;
      this.input.right = false;
      this.input.sprint = false;
    };

    this.joyBase.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (this.joyTouchId !== null) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        this.joyTouchId = touch.identifier;
        this.joyBase.classList.add('active');
        updateFromPoint(touch.clientX, touch.clientY);
      },
      { passive: false }
    );

    this.joyBase.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        if (this.joyTouchId === null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.joyTouchId) {
            updateFromPoint(t.clientX, t.clientY);
            break;
          }
        }
      },
      { passive: false }
    );

    const onJoyEnd = (e: TouchEvent) => {
      e.preventDefault();
      if (this.joyTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) {
          releaseJoy();
          break;
        }
      }
    };

    this.joyBase.addEventListener('touchend', onJoyEnd, { passive: false });
    this.joyBase.addEventListener('touchcancel', onJoyEnd, { passive: false });
  }

  private bindTapButton(id: string, onPress: () => void): void {
    const el = document.getElementById(id);
    if (!el) return;

    el.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        el.classList.add('pressed');
        onPress();
      },
      { passive: false }
    );

    const onEnd = (e: TouchEvent) => {
      e.preventDefault();
      el.classList.remove('pressed');
    };
    el.addEventListener('touchend', onEnd, { passive: false });
    el.addEventListener('touchcancel', onEnd, { passive: false });
  }

  private bindActionButtons(callbacks?: TouchControlsCallbacks): void {
    this.bindTapButton('tbtn-light', () => {
      this.input.lightAttackPressed = true;
    });
    this.bindTapButton('tbtn-heavy', () => {
      this.input.heavyAttackPressed = true;
    });
    this.bindTapButton('tbtn-roll', () => {
      this.input.rollPressed = true;
    });
    this.bindTapButton('tbtn-estus', () => {
      this.input.estusPressed = true;
    });
    this.bindTapButton('tbtn-lock', () => {
      this.input.lockOnPressed = true;
    });
    this.bindTapButton('tbtn-pause', () => {
      callbacks?.onPause?.();
    });

    // Holdable Shield Block button
    const blockBtn = document.getElementById('tbtn-block');
    if (blockBtn) {
      blockBtn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          for (let i = 0; i < e.changedTouches.length; i++) {
            this.activeBlockTouches.add(e.changedTouches[i].identifier);
          }
          this.input.block = true;
          blockBtn.classList.add('pressed');
        },
        { passive: false }
      );

      const onBlockEnd = (e: TouchEvent) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          this.activeBlockTouches.delete(e.changedTouches[i].identifier);
        }
        if (this.activeBlockTouches.size === 0) {
          this.input.block = false;
          blockBtn.classList.remove('pressed');
        }
      };

      blockBtn.addEventListener('touchend', onBlockEnd, { passive: false });
      blockBtn.addEventListener('touchcancel', onBlockEnd, { passive: false });
    }
  }
}
