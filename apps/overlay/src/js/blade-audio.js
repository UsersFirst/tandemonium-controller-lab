// ============================================================
// BLADE-AUDIO.JS — synthesized sounds for the energy-blade demo (lab #165)
// ============================================================
//
// Every sound is made here with WebAudio oscillators and noise: no samples, and
// nothing that imitates a film's sound design (the issue's trademark note).
// A browser only lets audio start after a click or key press, so the page calls
// unlock() from one.
// ============================================================

export class BladeAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this._hum = null;
    this._noise = null;
    this._lastWhoosh = 0;
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.6;
      this.master.connect(this.ctx.destination);
      this._noise = this._makeNoise();
      this._buildHum();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    return true;
  }

  _makeNoise() {
    const len = this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // Two detuned saws through a low-pass: a soft electrical drone. Silent until lit.
  _buildHum() {
    const c = this.ctx;
    const a = c.createOscillator(); a.type = 'sawtooth'; a.frequency.value = 84;
    const b = c.createOscillator(); b.type = 'sawtooth'; b.frequency.value = 86.7;
    const sub = c.createOscillator(); sub.type = 'sine'; sub.frequency.value = 42;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420; filter.Q.value = 3;
    const gain = c.createGain(); gain.gain.value = 0;
    const subGain = c.createGain(); subGain.gain.value = 0.5;
    a.connect(filter); b.connect(filter);
    sub.connect(subGain); subGain.connect(filter);
    filter.connect(gain); gain.connect(this.master);
    a.start(); b.start(); sub.start();
    this._hum = { a, b, sub, filter, gain };
  }

  /**
   * Called every frame. `extension` 0..1 is how far the blade is out,
   * `speed` the swing rate in rad/s.
   */
  update(extension, speed) {
    if (!this.ready || !this._hum) return;
    const t = this.ctx.currentTime;
    const s = Math.min(1, speed / 14);
    const vol = extension * (0.07 + 0.2 * s);
    this._hum.gain.gain.setTargetAtTime(vol, t, 0.03);
    this._hum.filter.frequency.setTargetAtTime(420 + 1900 * s, t, 0.04);
    const f = 84 * (1 + 0.35 * s);
    this._hum.a.frequency.setTargetAtTime(f, t, 0.04);
    this._hum.b.frequency.setTargetAtTime(f * 1.032, t, 0.04);
    if (extension > 0.9 && speed > 7 && performance.now() - this._lastWhoosh > 260) {
      this._lastWhoosh = performance.now();
      this.whoosh(s);
    }
  }

  _noiseBurst({ dur, from, to, q = 1.2, vol = 0.4, type = 'bandpass' }) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this._noise;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  _sweep({ dur, from, to, type = 'sawtooth', vol = 0.25 }) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  whoosh(strength = 1) { this._noiseBurst({ dur: 0.28, from: 300, to: 1600, q: 0.9, vol: 0.12 + 0.25 * strength }); }
  ignite() { this._sweep({ dur: 0.22, from: 50, to: 190 }); this._noiseBurst({ dur: 0.2, from: 2400, to: 500, vol: 0.18 }); }
  retract() { this._sweep({ dur: 0.25, from: 190, to: 45 }); }
  hit() {
    this._noiseBurst({ dur: 0.16, from: 5000, to: 900, q: 0.7, vol: 0.5, type: 'highpass' });
    this._sweep({ dur: 0.14, from: 140, to: 50, type: 'square', vol: 0.22 });
  }
  bonk() { this._sweep({ dur: 0.22, from: 260, to: 90, type: 'sine', vol: 0.45 }); }
  tick() { this._sweep({ dur: 0.08, from: 880, to: 860, type: 'sine', vol: 0.15 }); }
}
