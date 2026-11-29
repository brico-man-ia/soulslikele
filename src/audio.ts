/**
 * Procedural Web Audio API sound engine for SoulsLe.
 * Zero external audio assets; all sounds are synthesized on demand.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private ambientActive = false;
  private ambientGain: GainNode | null = null;
  private ambientNodes: AudioNode[] = [];
  private ambientStoppables: Array<{ stop: (when?: number) => void }> = [];

  /**
   * Resumes or creates the AudioContext on a user gesture.
   * Safe to call repeatedly and never throws.
   */
  unlock(): void {
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;

        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.72;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.5);
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    } catch {
      // Gracefully ignore browsers without Web Audio support or blocked contexts
    }
  }

  /**
   * Starts subtle dark gothic drone and distant cavern wind ambience.
   */
  startAmbient(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain || this.ambientActive) return;

      this.ambientActive = true;
      const now = ctx.currentTime;

      const ambGain = ctx.createGain();
      ambGain.gain.setValueAtTime(0.0001, now);
      ambGain.gain.exponentialRampToValueAtTime(1.0, now + 2.2);
      ambGain.connect(this.masterGain);
      this.ambientGain = ambGain;

      // Low gothic drone (detuned sub + fifth)
      const droneFilter = ctx.createBiquadFilter();
      droneFilter.type = 'lowpass';
      droneFilter.frequency.setValueAtTime(185, now);
      droneFilter.Q.value = 1.4;

      const droneGain = ctx.createGain();
      droneGain.gain.value = 0.045;
      droneFilter.connect(droneGain);
      droneGain.connect(ambGain);

      const droneFreqs = [55.0, 55.45, 82.41];
      for (let i = 0; i < droneFreqs.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = i === 2 ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(droneFreqs[i], now);
        const oscGain = ctx.createGain();
        oscGain.gain.value = i === 2 ? 0.28 : 0.4;
        osc.connect(oscGain);
        oscGain.connect(droneFilter);
        osc.start(now);
        this.ambientNodes.push(osc, oscGain);
        this.ambientStoppables.push(osc);
      }

      // Distant cavern wind via looping filtered noise + slow LFO sweep
      if (this.noiseBuffer) {
        const windSrc = ctx.createBufferSource();
        windSrc.buffer = this.noiseBuffer;
        windSrc.loop = true;

        const windFilter = ctx.createBiquadFilter();
        windFilter.type = 'bandpass';
        windFilter.frequency.setValueAtTime(280, now);
        windFilter.Q.value = 2.6;

        const windLfo = ctx.createOscillator();
        windLfo.type = 'sine';
        windLfo.frequency.setValueAtTime(0.11, now);

        const windLfoGain = ctx.createGain();
        windLfoGain.gain.setValueAtTime(110, now);
        windLfo.connect(windLfoGain);
        windLfoGain.connect(windFilter.frequency);

        const windGain = ctx.createGain();
        windGain.gain.value = 0.032;

        windSrc.connect(windFilter);
        windFilter.connect(windGain);
        windGain.connect(ambGain);

        windSrc.start(now);
        windLfo.start(now);

        this.ambientNodes.push(windSrc, windFilter, windLfo, windLfoGain, windGain);
        this.ambientStoppables.push(windSrc, windLfo);
      }

      this.ambientNodes.push(droneFilter, droneGain);
    } catch {
      this.ambientActive = false;
    }
  }

  /**
   * Smoothly fades out and stops the ambient soundscape.
   */
  stopAmbient(): void {
    try {
      if (!this.ambientActive) return;
      this.ambientActive = false;

      const ctx = this.ctx;
      const ambGain = this.ambientGain;
      const stoppables = this.ambientStoppables;
      const nodes = this.ambientNodes;

      this.ambientGain = null;
      this.ambientStoppables = [];
      this.ambientNodes = [];

      if (ctx && ambGain && ctx.state !== 'closed') {
        const now = ctx.currentTime;
        ambGain.gain.cancelScheduledValues(now);
        ambGain.gain.setValueAtTime(Math.max(ambGain.gain.value, 0.0001), now);
        ambGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);

        for (const s of stoppables) {
          try {
            s.stop(now + 0.65);
          } catch {
            // Already stopped
          }
        }
        window.setTimeout(() => {
          for (const n of nodes) {
            try {
              n.disconnect();
            } catch {
              // Ignore
            }
          }
          try {
            ambGain.disconnect();
          } catch {
            // Ignore
          }
        }, 720);
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  /**
   * Filtered noise whoosh for light or heavy sword swings.
   */
  playSwordSwing(heavy = false): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain || !this.noiseBuffer) return;

      const now = ctx.currentTime;
      const dur = heavy ? 0.34 : 0.21;

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = heavy ? 1.8 : 2.4;
      filter.frequency.setValueAtTime(heavy ? 750 : 1450, now);
      filter.frequency.exponentialRampToValueAtTime(heavy ? 190 : 360, now + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(heavy ? 0.34 : 0.24, now + dur * 0.25);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      src.start(now, Math.random() * 0.4, dur + 0.04);
      src.stop(now + dur + 0.05);

      // Subtle low steel weight on heavy swings
      if (heavy) {
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(140, now);
        sub.frequency.exponentialRampToValueAtTime(52, now + dur);

        const subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0.0001, now);
        subGain.gain.exponentialRampToValueAtTime(0.14, now + 0.06);
        subGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        sub.connect(subGain);
        subGain.connect(this.masterGain);
        sub.start(now);
        sub.stop(now + dur + 0.02);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Meaty low thump + crisp metallic transient for landed hits.
   */
  playHit(heavy = false): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;
      const dur = heavy ? 0.28 : 0.19;

      // Low meaty thump
      const thump = ctx.createOscillator();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(heavy ? 135 : 170, now);
      thump.frequency.exponentialRampToValueAtTime(heavy ? 34 : 46, now + dur);

      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(heavy ? 0.5 : 0.36, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      thump.connect(thumpGain);
      thumpGain.connect(this.masterGain);
      thump.start(now);
      thump.stop(now + dur + 0.02);

      // Crisp metallic bite
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(heavy ? 1280 : 1620, now);
      ping.frequency.exponentialRampToValueAtTime(520, now + 0.07);

      const pingGain = ctx.createGain();
      pingGain.gain.setValueAtTime(heavy ? 0.18 : 0.14, now);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

      ping.connect(pingGain);
      pingGain.connect(this.masterGain);
      ping.start(now);
      ping.stop(now + 0.09);

      // Impact crunch transient
      if (this.noiseBuffer) {
        const crunch = ctx.createBufferSource();
        crunch.buffer = this.noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(heavy ? 1100 : 1600, now);
        filter.Q.value = 1.2;

        const cGain = ctx.createGain();
        cGain.gain.setValueAtTime(heavy ? 0.3 : 0.22, now);
        cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

        crunch.connect(filter);
        filter.connect(cGain);
        cGain.connect(this.masterGain);
        crunch.start(now, Math.random() * 0.5, 0.12);
        crunch.stop(now + 0.13);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Metallic shield clang; heavier dissonant ring on guard break.
   */
  playBlock(guardBreak = false): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;
      const dur = guardBreak ? 0.72 : 0.38;

      const partials = guardBreak
        ? [285, 412, 695, 1140, 1580]
        : [540, 845, 1340, 2110];

      for (let i = 0; i < partials.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = i % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(partials[i], now);
        if (guardBreak) {
          osc.frequency.exponentialRampToValueAtTime(
            partials[i] * 0.92,
            now + dur
          );
        }

        const pGain = ctx.createGain();
        const amp = (guardBreak ? 0.2 : 0.14) / (1 + i * 0.55);
        pGain.gain.setValueAtTime(amp, now);
        pGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * (1 - i * 0.08));

        osc.connect(pGain);
        pGain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + dur + 0.03);
      }

      if (guardBreak) {
        const impact = ctx.createOscillator();
        impact.type = 'sawtooth';
        impact.frequency.setValueAtTime(110, now);
        impact.frequency.exponentialRampToValueAtTime(36, now + 0.35);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(360, now);

        const iGain = ctx.createGain();
        iGain.gain.setValueAtTime(0.32, now);
        iGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

        impact.connect(lp);
        lp.connect(iGain);
        iGain.connect(this.masterGain);
        impact.start(now);
        impact.stop(now + 0.38);
      }

      if (this.noiseBuffer) {
        const click = ctx.createBufferSource();
        click.buffer = this.noiseBuffer;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(1800, now);

        const cGain = ctx.createGain();
        cGain.gain.setValueAtTime(guardBreak ? 0.28 : 0.18, now);
        cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

        click.connect(hp);
        hp.connect(cGain);
        cGain.connect(this.masterGain);
        click.start(now, Math.random() * 0.5, 0.08);
        click.stop(now + 0.09);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Soft leather/cloth whoosh for dodge rolls.
   */
  playRoll(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain || !this.noiseBuffer) return;

      const now = ctx.currentTime;
      const dur = 0.24;

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.5;
      filter.frequency.setValueAtTime(620, now);
      filter.frequency.exponentialRampToValueAtTime(290, now + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      src.start(now, Math.random() * 0.5, dur + 0.02);
      src.stop(now + dur + 0.03);
    } catch {
      // Ignore
    }
  }

  /**
   * Warm crystalline chime + liquid shimmer for Estus Flask healing.
   */
  playEstus(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5];

      for (let i = 0; i < notes.length; i++) {
        const start = now + i * 0.055;
        const osc = ctx.createOscillator();
        osc.type = i < 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(notes[i], start);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, start);
        g.gain.exponentialRampToValueAtTime(0.13 - i * 0.015, start + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);

        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + 0.68);
      }

      // Liquid shimmer
      if (this.noiseBuffer) {
        const shimmer = ctx.createBufferSource();
        shimmer.buffer = this.noiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 3.5;
        bp.frequency.setValueAtTime(1400, now);
        bp.frequency.exponentialRampToValueAtTime(3400, now + 0.42);

        const sGain = ctx.createGain();
        sGain.gain.setValueAtTime(0.0001, now);
        sGain.gain.exponentialRampToValueAtTime(0.09, now + 0.08);
        sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);

        shimmer.connect(bp);
        bp.connect(sGain);
        sGain.connect(this.masterGain);
        shimmer.start(now, Math.random() * 0.5, 0.5);
        shimmer.stop(now + 0.52);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Deep sub-bass impact + stone rumble for boss slam attacks.
   */
  playBossSlam(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;

      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(98, now);
      sub.frequency.exponentialRampToValueAtTime(24, now + 0.62);

      const subGain = ctx.createGain();
      subGain.gain.setValueAtTime(0.55, now);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);

      sub.connect(subGain);
      subGain.connect(this.masterGain);
      sub.start(now);
      sub.stop(now + 0.7);

      if (this.noiseBuffer) {
        const rumble = ctx.createBufferSource();
        rumble.buffer = this.noiseBuffer;

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(420, now);
        lp.frequency.exponentialRampToValueAtTime(95, now + 0.75);

        const rGain = ctx.createGain();
        rGain.gain.setValueAtTime(0.42, now);
        rGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);

        rumble.connect(lp);
        lp.connect(rGain);
        rGain.connect(this.masterGain);
        rumble.start(now, Math.random() * 0.3, 0.8);
        rumble.stop(now + 0.82);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Low growling sawtooth + filtered noise swell for boss roar/telegraph.
   */
  playBossRoar(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;
      const dur = 1.05;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 3.0;
      lp.frequency.setValueAtTime(160, now);
      lp.frequency.exponentialRampToValueAtTime(560, now + 0.32);
      lp.frequency.exponentialRampToValueAtTime(140, now + dur);

      const masterRoar = ctx.createGain();
      masterRoar.gain.setValueAtTime(0.0001, now);
      masterRoar.gain.exponentialRampToValueAtTime(0.32, now + 0.22);
      masterRoar.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      lp.connect(masterRoar);
      masterRoar.connect(this.masterGain);

      const freqs = [68, 71.5];
      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.linearRampToValueAtTime(f * 1.12, now + 0.25);
        osc.frequency.exponentialRampToValueAtTime(f * 0.74, now + dur);
        osc.connect(lp);
        osc.start(now);
        osc.stop(now + dur + 0.03);
      }

      if (this.noiseBuffer) {
        const breath = ctx.createBufferSource();
        breath.buffer = this.noiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(260, now);
        bp.Q.value = 1.4;

        const bGain = ctx.createGain();
        bGain.gain.setValueAtTime(0.45, now);

        breath.connect(bp);
        bp.connect(bGain);
        bGain.connect(lp);
        breath.start(now, Math.random() * 0.4, dur + 0.04);
        breath.stop(now + dur + 0.05);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Crunching stone debris noise bursts when a pillar shatters.
   */
  playPillarBreak(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;

      // Deep fracture thud
      const thud = ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(120, now);
      thud.frequency.exponentialRampToValueAtTime(28, now + 0.4);

      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.42, now);
      tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
      thud.connect(tGain);
      tGain.connect(this.masterGain);
      thud.start(now);
      thud.stop(now + 0.44);

      if (this.noiseBuffer) {
        const offsets = [0, 0.06, 0.14, 0.25, 0.36];
        for (let i = 0; i < offsets.length; i++) {
          const start = now + offsets[i];
          const dur = 0.14 + (i === 0 ? 0.12 : 0.04);

          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;

          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(520 - i * 65, start);
          bp.Q.value = 1.1;

          const g = ctx.createGain();
          g.gain.setValueAtTime(0.32 - i * 0.045, start);
          g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

          src.connect(bp);
          bp.connect(g);
          g.connect(this.masterGain);
          src.start(start, Math.random() * 0.6, dur + 0.02);
          src.stop(start + dur + 0.03);
        }
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Deep somber dark bell and minor chord swell on player death.
   */
  playYouDied(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;
      const dur = 2.6;

      // Dark tolling bell (minor/inharmonic low partials)
      const bellFreqs = [73.42, 110.0, 174.61, 220.0, 277.18];
      for (let i = 0; i < bellFreqs.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = i < 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(bellFreqs[i], now);
        osc.frequency.exponentialRampToValueAtTime(bellFreqs[i] * 0.992, now + dur);

        const g = ctx.createGain();
        const amp = 0.22 / (1 + i * 0.5);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(amp, now + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + dur + 0.05);
      }

      // Somber low pad swell (D minor)
      const padFilter = ctx.createBiquadFilter();
      padFilter.type = 'lowpass';
      padFilter.frequency.setValueAtTime(340, now);

      const padGain = ctx.createGain();
      padGain.gain.setValueAtTime(0.0001, now);
      padGain.gain.exponentialRampToValueAtTime(0.18, now + 0.55);
      padGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      padFilter.connect(padGain);
      padGain.connect(this.masterGain);

      for (const f of [73.42, 146.83, 174.61]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);
        osc.connect(padFilter);
        osc.start(now);
        osc.stop(now + dur + 0.05);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Warm triumphant golden chord swell on boss defeat.
   */
  playVictory(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.masterGain) return;

      const now = ctx.currentTime;
      const dur = 2.8;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(600, now);
      lp.frequency.exponentialRampToValueAtTime(2200, now + 0.75);
      lp.frequency.exponentialRampToValueAtTime(900, now + dur);

      const chordGain = ctx.createGain();
      chordGain.gain.setValueAtTime(0.0001, now);
      chordGain.gain.exponentialRampToValueAtTime(0.24, now + 0.35);
      chordGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      lp.connect(chordGain);
      chordGain.connect(this.masterGain);

      // Warm D major / fifths swell
      const chordFreqs = [146.83, 220.0, 293.66, 369.99, 440.0, 587.33];
      for (let i = 0; i < chordFreqs.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = i % 2 === 0 ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(chordFreqs[i], now);
        const g = ctx.createGain();
        g.gain.value = 1 / chordFreqs.length;
        osc.connect(g);
        g.connect(lp);
        osc.start(now);
        osc.stop(now + dur + 0.05);
      }

      // Golden chime accents
      const chimes = [587.33, 880.0, 1174.66];
      for (let i = 0; i < chimes.length; i++) {
        const start = now + i * 0.14;
        const chime = ctx.createOscillator();
        chime.type = 'sine';
        chime.frequency.setValueAtTime(chimes[i], start);

        const cGain = ctx.createGain();
        cGain.gain.setValueAtTime(0.0001, start);
        cGain.gain.exponentialRampToValueAtTime(0.11, start + 0.03);
        cGain.gain.exponentialRampToValueAtTime(0.0001, start + 1.4);

        chime.connect(cGain);
        cGain.connect(this.masterGain);
        chime.start(start);
        chime.stop(start + 1.45);
      }
    } catch {
      // Ignore
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.unlock();
    }
    if (!this.ctx || this.ctx.state === 'closed') return null;

    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {});
      } catch {
        // Ignore
      }
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Slightly warm/pink-tinted noise for richer low-mid response
      last = (last + 0.18 * white) / 1.18;
      data[i] = white * 0.65 + last * 0.9;
    }
    return buffer;
  }
}
