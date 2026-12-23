// Plays the sound unit's output by queueing short buffers. Works without a secure context, unlike worklets.
export class Speaker {
  constructor() { this.ctx = null; this.volume = 0.6; this.next = 0; }
  get rate() { return this.ctx?.sampleRate ?? 48000; }
  /** Must be called from a click or key press. */
  start() {
    if (!this.ctx) { this.ctx = new AudioContext({ latencyHint: 'interactive' }); this.gain = this.ctx.createGain(); this.gain.connect(this.ctx.destination); this.setVolume(this.volume); }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }
  setVolume(v) { this.volume = v; if (this.gain) this.gain.gain.value = v * v; }
  play(apu) {
    const n = apu.outLen >> 1;
    if (!this.ctx || this.ctx.state !== 'running') { apu.outLen = 0; return; }
    if (n < 256) return;
    const t = this.ctx.currentTime;
    if (this.next < t + 0.005) this.next = t + 0.05;      // ran dry: rebuild a small cushion
    if (this.next > t + 0.16) { apu.outLen = 0; return; } // too far ahead: drop this chunk
    const buf = this.ctx.createBuffer(2, n, this.rate), l = buf.getChannelData(0), r = buf.getChannelData(1);
    for (let i = 0; i < n; i++) { l[i] = apu.out[i * 2]; r[i] = apu.out[i * 2 + 1]; }
    apu.outLen = 0;
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.connect(this.gain); src.start(this.next);
    this.next += n / this.rate;
  }
}
