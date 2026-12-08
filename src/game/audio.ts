// WebAudio F1 V6 Hybrid Engine, Turbo/ERS Whine, Shift Pops, Wind, Crowd & Pneumatic Wheel-Gun
class F1AudioEngine {
  private ctx: AudioContext | null = null;
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private osc3: OscillatorNode | null = null;
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;
  private ersGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private crowdGain: GainNode | null = null;
  private lastGear = 1;
  public enabled = true;

  public init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const osc3 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc3.type = 'sine';

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 560;
    filter.Q.value = 3.5;

    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i * 2) / 256 - 1;
      curve[i] = Math.tanh(x * 2.1);
    }
    shaper.curve = curve;

    const engGain = ctx.createGain();
    engGain.gain.value = 0;
    const ersGain = ctx.createGain();
    ersGain.gain.value = 0;

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(shaper);
    shaper.connect(engGain);
    engGain.connect(ctx.destination);
    osc3.connect(ersGain);
    ersGain.connect(ctx.destination);

    osc1.start();
    osc2.start();
    osc3.start();

    // Shared white noise for wind rush & grandstand crowd roar
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 380;
    windFilter.Q.value = 0.7;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    noise.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(ctx.destination);

    const crowdFilter = ctx.createBiquadFilter();
    crowdFilter.type = 'bandpass';
    crowdFilter.frequency.value = 680;
    crowdFilter.Q.value = 1.8;
    const crowdGain = ctx.createGain();
    crowdGain.gain.value = 0;
    noise.connect(crowdFilter);
    crowdFilter.connect(crowdGain);
    crowdGain.connect(ctx.destination);
    noise.start();

    this.osc1 = osc1;
    this.osc2 = osc2;
    this.osc3 = osc3;
    this.engFilter = filter;
    this.engGain = engGain;
    this.ersGain = ersGain;
    this.windFilter = windFilter;
    this.windGain = windGain;
    this.crowdGain = crowdGain;
  }

  public update(rpm: number, speed: number, gear: number, thr: number, drs: boolean, u: number, active: boolean) {
    if (!this.ctx || !this.engGain || !this.osc1 || !this.osc2 || !this.osc3 || !this.engFilter) return;
    const t = this.ctx.currentTime;
    if (!this.enabled || !active) {
      this.engGain.gain.setTargetAtTime(0, t, 0.08);
      this.ersGain?.gain.setTargetAtTime(0, t, 0.08);
      this.windGain?.gain.setTargetAtTime(0, t, 0.08);
      this.crowdGain?.gain.setTargetAtTime(0, t, 0.08);
      return;
    }

    if (gear !== this.lastGear) {
      this.playShiftPop(gear > this.lastGear);
      this.lastGear = gear;
    }

    const rpmNorm = Math.max(0, Math.min(1, (rpm - 4200) / 8800));
    const baseFreq = 72 + rpmNorm * 215 + (drs ? 24 : 0);
    this.osc1.frequency.setTargetAtTime(baseFreq, t, 0.025);
    this.osc2.frequency.setTargetAtTime(baseFreq * 1.503, t, 0.025);
    this.engFilter.frequency.setTargetAtTime(380 + rpmNorm * 1650 + thr * 420, t, 0.025);
    this.engGain.gain.setTargetAtTime(0.035 + rpmNorm * 0.055 + thr * 0.03, t, 0.04);

    if (this.ersGain) {
      this.osc3.frequency.setTargetAtTime(1350 + rpmNorm * 2300 + (drs ? 420 : 0), t, 0.04);
      this.ersGain.gain.setTargetAtTime((thr * 0.008 + (drs ? 0.01 : 0)) * (0.3 + rpmNorm * 0.7), t, 0.05);
    }
    if (this.windGain && this.windFilter) {
      const spNorm = Math.max(0, Math.min(1, (Math.abs(speed) - 35) / 55));
      this.windFilter.frequency.setTargetAtTime(260 + spNorm * 720, t, 0.08);
      this.windGain.gain.setTargetAtTime(spNorm * spNorm * 0.032, t, 0.08);
    }
    if (this.crowdGain) {
      const near = u < 0.07 || u > 0.93;
      this.crowdGain.gain.setTargetAtTime(near ? 0.018 + Math.min(1, speed / 80) * 0.02 : 0, t, 0.25);
    }
  }

  public playShiftPop(up = true) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(up ? 140 : 190, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.055);
    g.gain.setValueAtTime(up ? 0.055 : 0.075, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g);
    g.connect(this.ctx.destination);
    o.start(t);
    o.stop(t + 0.065);
  }

  public playWheelGun() {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    for (const off of [0, 0.075]) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const f = this.ctx.createBiquadFilter();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(2200, t + off);
      o.frequency.exponentialRampToValueAtTime(3600, t + off + 0.14);
      o.frequency.exponentialRampToValueAtTime(1600, t + off + 0.28);
      f.type = 'bandpass';
      f.frequency.value = 2800;
      f.Q.value = 3;
      g.gain.setValueAtTime(0.001, t + off);
      g.gain.linearRampToValueAtTime(0.055, t + off + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + off + 0.3);
      o.connect(f);
      f.connect(g);
      g.connect(this.ctx.destination);
      o.start(t + off);
      o.stop(t + off + 0.31);
    }
  }

  public playBeep(freq = 520, dur = 0.12, vol = 0.1) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.01);
  }
}

export const f1Audio = new F1AudioEngine();
