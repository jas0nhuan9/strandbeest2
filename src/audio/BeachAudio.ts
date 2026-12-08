/**
 * Pure Web Audio API procedural soundscape:
 * - Cyclical ocean surf synced directly to the beach shader's wave wash phase
 * - Coastal wind noise scaled smoothly by the Wind Speed slider
 */
export class BeachAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Ocean surf nodes
  private surfLowFilter: BiquadFilterNode | null = null;
  private surfFoamFilter: BiquadFilterNode | null = null;
  private surfLowGain: GainNode | null = null;
  private surfFoamGain: GainNode | null = null;

  // Wind nodes
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private enabled = false;

  private ensureInitialized(): void {
    if (this.ctx) return;

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Create a 4-second seamless pink-ish noise buffer
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 4;
    const buffer = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
        b6 = white * 0.115926;
      }
    }

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(ctx.destination);
    this.masterGain = masterGain;

    // --- Layer 1: Deep Ocean Swell & Surf Foam ---
    const surfSource = ctx.createBufferSource();
    surfSource.buffer = buffer;
    surfSource.loop = true;

    const surfLowFilter = ctx.createBiquadFilter();
    surfLowFilter.type = 'lowpass';
    surfLowFilter.frequency.value = 260;
    surfLowFilter.Q.value = 0.7;

    const surfLowGain = ctx.createGain();
    surfLowGain.gain.value = 0.25;

    const surfFoamFilter = ctx.createBiquadFilter();
    surfFoamFilter.type = 'bandpass';
    surfFoamFilter.frequency.value = 1100;
    surfFoamFilter.Q.value = 0.65;

    const surfFoamGain = ctx.createGain();
    surfFoamGain.gain.value = 0.06;

    surfSource.connect(surfLowFilter);
    surfLowFilter.connect(surfLowGain);
    surfLowGain.connect(masterGain);

    surfSource.connect(surfFoamFilter);
    surfFoamFilter.connect(surfFoamGain);
    surfFoamGain.connect(masterGain);

    surfSource.start();
    this.surfLowFilter = surfLowFilter;
    this.surfFoamFilter = surfFoamFilter;
    this.surfLowGain = surfLowGain;
    this.surfFoamGain = surfFoamGain;

    // --- Layer 2: Coastal Wind scaled by Wind Speed slider ---
    const windSource = ctx.createBufferSource();
    windSource.buffer = buffer;
    windSource.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 1.8;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.0;

    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(masterGain);

    windSource.start();
    this.windFilter = windFilter;
    this.windGain = windGain;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.ensureInitialized();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(enabled ? 0.65 : 0.0, now, 0.22);
    }
  }

  /**
   * Syncs surf rumble & foam hiss to the beach shader's wave wash (0..1)
   * and scales coastal wind loudness & pitch with windSpeed (0..15 m/s).
   */
  public update(waveWash: number, windSpeed: number, time: number): void {
    if (!this.enabled || !this.ctx) return;

    const now = this.ctx.currentTime;
    const normWind = Math.min(Math.max(windSpeed / 15, 0), 1);

    // Ocean surf swells and hisses as white foam washes ashore
    if (this.surfLowFilter && this.surfLowGain && this.surfFoamFilter && this.surfFoamGain) {
      this.surfLowFilter.frequency.setTargetAtTime(160 + waveWash * 280, now, 0.12);
      this.surfLowGain.gain.setTargetAtTime(0.18 + waveWash * 0.34, now, 0.12);

      this.surfFoamFilter.frequency.setTargetAtTime(750 + waveWash * 1450, now, 0.12);
      this.surfFoamGain.gain.setTargetAtTime(0.02 + Math.pow(waveWash, 1.5) * 0.22, now, 0.12);
    }

    // Coastal wind rises smoothly with Wind Speed slider + subtle organic gust modulation
    if (this.windFilter && this.windGain) {
      const gust = 0.88 + 0.12 * Math.sin(time * 0.85) * Math.sin(time * 0.37);
      const targetWindGain = Math.pow(normWind, 1.25) * 0.36 * gust;
      const targetWindFreq = 260 + normWind * 680 + Math.sin(time * 0.6) * 55;

      this.windGain.gain.setTargetAtTime(targetWindGain, now, 0.15);
      this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.18);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
