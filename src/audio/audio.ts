/**
 * audio.ts — Fully synthesized Web Audio engine.
 *
 * No samples: every sound is built from oscillators, noise buffers, filters
 * and envelopes. The music loop is sequenced from hardcoded note data
 * (see musicdata.ts) with a square/saw hybrid PeriodicWave, then run through
 * a phaser → tempo-synced feedback delay → light generated-IR reverb.
 */

import { BASS, LOOP_SECONDS, MELODY, midiToFreq, type Note, SECONDS_PER_BEAT } from './musicdata';
import type { Options } from '../core/save';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;

  private noiseBuf!: AudioBuffer;

  // continuous sources
  private thruster: { gain: GainNode; filter: BiquadFilterNode }[] = [];
  private leakGain!: GainNode;

  private opts: Options | null = null;

  // music sequencer
  private musicWave!: PeriodicWave;
  private bassWave!: PeriodicWave;
  private musicTimer: number | null = null;
  private loopStartTime = 0;
  private nextBeatToSchedule = 0;

  // repeating warning tones
  private warnTimers = new Map<string, number>();

  /** Must be called from a user gesture (click/keydown) to unlock audio. */
  ensureStarted(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;

    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.sfxBus.connect(this.master);

    // 2 s of white noise, reused by every noise-based sound
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    // square/saw hybrid: strong odd harmonics + softened even harmonics
    const N = 24;
    const real = new Float32Array(N);
    const imag = new Float32Array(N);
    for (let n = 1; n < N; n++) imag[n] = (n % 2 === 1 ? 1 : 0.55) / n;
    this.musicWave = ctx.createPeriodicWave(real, imag);
    const imagBass = new Float32Array(N);
    for (let n = 1; n < N; n++) imagBass[n] = (n % 2 === 1 ? 1 : 0.3) / (n * n * 0.35 + n * 0.65);
    this.bassWave = ctx.createPeriodicWave(real, imagBass);

    this.buildMusicChain();
    this.buildContinuousSfx();
    this.applyOptions();
  }

  get started(): boolean {
    return this.ctx !== null;
  }

  setOptions(opts: Options): void {
    this.opts = opts;
    this.applyOptions();
  }

  private applyOptions(): void {
    if (!this.ctx || !this.opts) return;
    const o = this.opts;
    this.sfxBus.gain.value = o.sfxOn ? o.sfxVolume : 0;
    this.musicBus.gain.value = o.musicOn ? o.musicVolume * 0.5 : 0;
    if (o.musicOn && this.musicTimer === null) this.startMusic();
    if (!o.musicOn && this.musicTimer !== null) this.stopMusic();
  }

  // -------------------------------------------------------------------------
  // Music
  // -------------------------------------------------------------------------

  private buildMusicChain(): void {
    const ctx = this.ctx!;

    // phaser: 4 modulated allpass stages
    const phaserIn = this.musicBus;
    let node: AudioNode = phaserIn;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.18;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 320;
    lfo.connect(lfoGain);
    for (let i = 0; i < 4; i++) {
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 600 + i * 240;
      ap.Q.value = 0.6;
      lfoGain.connect(ap.frequency);
      node.connect(ap);
      node = ap;
    }
    lfo.start();

    // tempo-synced feedback delay (dotted eighth)
    const delay = ctx.createDelay(2);
    delay.delayTime.value = SECONDS_PER_BEAT * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.28;
    node.connect(delay);
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);

    // light reverb from a generated exponential-decay noise impulse
    const ir = ctx.createBuffer(2, ctx.sampleRate * 1.6, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2.7);
      }
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    const verbWet = ctx.createGain();
    verbWet.gain.value = 0.16;
    node.connect(verb);
    wet.connect(verb);
    verb.connect(verbWet);

    node.connect(this.master);
    wet.connect(this.master);
    verbWet.connect(this.master);
  }

  private scheduleNote(note: Note, when: number, isBass: boolean): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(isBass ? this.bassWave : this.musicWave);
    osc.frequency.value = midiToFreq(note.midi);

    const env = ctx.createGain();
    const dur = note.dur * SECONDS_PER_BEAT;
    const peak = isBass ? 0.32 : 0.24;
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.012);
    env.gain.exponentialRampToValueAtTime(peak * 0.55, when + Math.max(0.05, dur * 0.5));
    env.gain.setTargetAtTime(0.0001, when + dur - 0.03, 0.025);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = isBass ? 900 : 3800;

    osc.connect(env);
    env.connect(lp);
    lp.connect(this.musicBus);
    osc.start(when);
    osc.stop(when + dur + 0.4);
  }

  private startMusic(): void {
    if (!this.ctx) return;
    this.loopStartTime = this.ctx.currentTime + 0.1;
    this.nextBeatToSchedule = 0;
    const LOOKAHEAD = 0.45; // seconds
    const tick = (): void => {
      const ctx = this.ctx!;
      const horizon = ctx.currentTime + LOOKAHEAD;
      // schedule any note whose absolute start time falls before the horizon
      while (true) {
        const loopIdx = Math.floor(this.nextBeatToSchedule / 16);
        const beatInLoop = this.nextBeatToSchedule % 16;
        const beatTime = this.loopStartTime + loopIdx * LOOP_SECONDS + beatInLoop * SECONDS_PER_BEAT;
        if (beatTime > horizon) break;
        const loopBase = this.loopStartTime + loopIdx * LOOP_SECONDS;
        for (const track of [MELODY, BASS]) {
          for (const note of track) {
            if (note.start >= beatInLoop && note.start < beatInLoop + 1) {
              this.scheduleNote(note, loopBase + note.start * SECONDS_PER_BEAT, track === BASS);
            }
          }
        }
        this.nextBeatToSchedule++;
      }
    };
    tick();
    this.musicTimer = window.setInterval(tick, 120);
  }

  private stopMusic(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // Continuous SFX (thrusters, fuel leak)
  // -------------------------------------------------------------------------

  private buildContinuousSfx(): void {
    const ctx = this.ctx!;
    // two thrusters: looped noise → bandpass → gain, plus a low rumble osc
    for (let i = 0; i < 2; i++) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 520 + i * 60; // slight L/R difference
      filter.Q.value = 0.8;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = ctx.createStereoPanner();
      pan.pan.value = i === 0 ? -0.4 : 0.4;

      const rumble = ctx.createOscillator();
      rumble.type = 'sawtooth';
      rumble.frequency.value = 42 + i * 5;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.5;

      src.connect(filter);
      filter.connect(gain);
      rumble.connect(rumbleGain);
      rumbleGain.connect(gain);
      gain.connect(pan);
      pan.connect(this.sfxBus);
      src.start();
      rumble.start();
      this.thruster.push({ gain, filter });
    }

    // fuel leak hiss
    const leakSrc = ctx.createBufferSource();
    leakSrc.buffer = this.noiseBuf;
    leakSrc.loop = true;
    const leakHp = ctx.createBiquadFilter();
    leakHp.type = 'highpass';
    leakHp.frequency.value = 5200;
    this.leakGain = ctx.createGain();
    this.leakGain.gain.value = 0;
    leakSrc.connect(leakHp);
    leakHp.connect(this.leakGain);
    this.leakGain.connect(this.sfxBus);
    leakSrc.start();
  }

  /** Per-frame update of continuous sounds. throttles/leak in 0..1. */
  updateContinuous(leftThrottle: number, rightThrottle: number, leak: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const throttles = [leftThrottle, rightThrottle];
    this.thruster.forEach((th, i) => {
      const v = throttles[i];
      th.gain.gain.setTargetAtTime(v * 0.5, t, 0.03);
      th.filter.frequency.setTargetAtTime(420 + v * 700 + i * 60, t, 0.05);
    });
    this.leakGain.gain.setTargetAtTime(leak * 0.25, t, 0.1);
  }

  // -------------------------------------------------------------------------
  // One-shot SFX
  // -------------------------------------------------------------------------

  private noiseBurst(dur: number, filterType: BiquadFilterType, f0: number, f1: number, gain0: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(f0, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxBus);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  private tone(
    freq0: number,
    freq1: number,
    dur: number,
    type: OscillatorType = 'square',
    gain = 0.2,
    when = 0,
  ): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq0, t);
    if (freq1 !== freq0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  explosion(): void {
    // layered: low boom sweep + crackle + metallic ring
    this.noiseBurst(1.4, 'lowpass', 3200, 90, 0.9);
    this.tone(150, 28, 1.2, 'sine', 0.7);
    this.tone(211, 40, 0.9, 'sawtooth', 0.25);
    for (let i = 0; i < 4; i++) {
      this.tone(900 - i * 140, 200, 0.35, 'square', 0.08, 0.05 + i * 0.07);
    }
  }

  impact(severity: number): void {
    // metallic clank: detuned squares + noise thump, scaled by severity
    const g = 0.1 + Math.min(0.4, severity * 0.35);
    this.noiseBurst(0.18, 'lowpass', 1800, 220, g);
    this.tone(196, 130, 0.16, 'square', g * 0.7);
    this.tone(313, 240, 0.12, 'square', g * 0.45);
    this.tone(471, 350, 0.1, 'square', g * 0.3);
  }

  touchdown(): void {
    this.noiseBurst(0.12, 'lowpass', 900, 200, 0.16);
    this.tone(82, 60, 0.18, 'sine', 0.3);
  }

  uiMove(): void {
    this.tone(660, 660, 0.045, 'square', 0.1);
  }

  uiConfirm(): void {
    this.tone(520, 520, 0.06, 'square', 0.14);
    this.tone(780, 780, 0.09, 'square', 0.14, 0.06);
  }

  uiBack(): void {
    this.tone(520, 320, 0.12, 'square', 0.12);
  }

  win(): void {
    const seq = [440, 554, 659, 880];
    seq.forEach((f, i) => this.tone(f, f, 0.16, 'square', 0.18, i * 0.11));
    this.tone(880, 880, 0.5, 'square', 0.12, 0.44);
  }

  lose(): void {
    const seq = [392, 330, 262, 196];
    seq.forEach((f, i) => this.tone(f, f * 0.97, 0.22, 'square', 0.16, i * 0.16));
  }

  thrusterDamage(): void {
    this.tone(1200, 300, 0.3, 'sawtooth', 0.2);
    this.noiseBurst(0.25, 'bandpass', 2400, 500, 0.3);
  }

  /**
   * Start/stop a repeating warning tone. Distinct pitches per kind:
   * fuel = high urgent, hull = low two-tone, damage = mid chirp.
   */
  setWarning(kind: 'fuel' | 'hull' | 'damage', on: boolean): void {
    const existing = this.warnTimers.get(kind);
    if (on && existing === undefined && this.ctx) {
      const play = (): void => {
        if (kind === 'fuel') {
          this.tone(990, 990, 0.09, 'square', 0.12);
          this.tone(990, 990, 0.09, 'square', 0.12, 0.14);
        } else if (kind === 'hull') {
          this.tone(620, 620, 0.12, 'square', 0.14);
          this.tone(470, 470, 0.12, 'square', 0.14, 0.14);
        } else {
          this.tone(760, 830, 0.1, 'square', 0.1);
        }
      };
      play();
      this.warnTimers.set(kind, window.setInterval(play, kind === 'hull' ? 700 : 1000));
    } else if (!on && existing !== undefined) {
      clearInterval(existing);
      this.warnTimers.delete(kind);
    }
  }

  /** Silence warnings + thrusters (level end, menus). */
  quiet(): void {
    for (const [k, timer] of this.warnTimers) {
      clearInterval(timer);
      this.warnTimers.delete(k);
    }
    this.updateContinuous(0, 0, 0);
  }
}
