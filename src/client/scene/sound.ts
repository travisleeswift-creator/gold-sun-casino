// Procedural Web Audio Engine with 5 Gain Buses + Pocket-Drop Ducking
// Respects iOS ambient audio session and enforces gesture unlock + cooldown gates.

export interface AudioBusSettings {
  master: number; // 0..1
  music: number;
  sfx: number;
  vo: number;
  amb: number;
  muted: boolean;
  voiceOver: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioBusSettings = {
  master: 0.72,
  music: 0.35,
  sfx: 0.85,
  vo: 0.75,
  amb: 0.45,
  muted: false,
  voiceOver: false,
};

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private voGain: GainNode | null = null;
  private ambGain: GainNode | null = null;
  private ambientRunning = false;
  private settings: AudioBusSettings = { ...DEFAULT_AUDIO_SETTINGS };
  private lastPlayedAt = new Map<string, number>();

  unlock(): void {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) {
        nav.audioSession.type = 'ambient';
      }
    } catch {
      // Ignore unsupported audioSession
    }

    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.voGain = this.ctx.createGain();
      this.ambGain = this.ctx.createGain();

      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.voGain.connect(this.masterGain);
      this.ambGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.applyVolumes();
      this.startAmbientBed();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  updateSettings(next: AudioBusSettings): void {
    this.settings = { ...next };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain || !this.voGain || !this.ambGain) return;
    const now = this.ctx.currentTime;
    const m = this.settings.muted ? 0 : this.settings.master;
    this.masterGain.gain.setTargetAtTime(m, now, 0.04);
    this.musicGain.gain.setTargetAtTime(this.settings.music * 0.28, now, 0.06);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfx, now, 0.03);
    this.voGain.gain.setTargetAtTime(this.settings.vo, now, 0.04);
    this.ambGain.gain.setTargetAtTime(this.settings.amb * 0.14, now, 0.06);
  }

  private canPlay(key: string, cooldownMs: number): boolean {
    const now = performance.now();
    const prev = this.lastPlayedAt.get(key) ?? 0;
    if (now - prev < cooldownMs) return false;
    this.lastPlayedAt.set(key, now);
    return true;
  }

  private startAmbientBed(): void {
    if (this.ambientRunning || !this.ctx || !this.musicGain || !this.ambGain) return;
    this.ambientRunning = true;

    // Warm D Dorian low-level Rhodes pad triad (D3, A3, F4) softly filtered
    const freqs = [146.83, 220.0, 349.23];
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.connect(this.musicGain);

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      g.gain.value = 0.08;
      osc.connect(g);
      g.connect(filter);
      osc.start();
    }

    // Soft room air noise on ambient bus
    const bufferSize = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.15;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const ambFilter = this.ctx.createBiquadFilter();
    ambFilter.type = 'bandpass';
    ambFilter.frequency.value = 320;
    ambFilter.Q.value = 0.7;
    noise.connect(ambFilter);
    ambFilter.connect(this.ambGain);
    noise.start();
  }

  // Ducks music and ambient buses by -24 dB during pivotal ball drop / showdown settle
  pocketDrop(durationMs = 1500): void {
    if (!this.ctx || !this.musicGain || !this.ambGain) return;
    const now = this.ctx.currentTime;
    const duckMusic = Math.max(0.001, this.settings.music * 0.28 * 0.063); // ~ -24dB
    const duckAmb = Math.max(0.001, this.settings.amb * 0.14 * 0.063);
    this.musicGain.gain.cancelScheduledValues(now);
    this.ambGain.gain.cancelScheduledValues(now);
    this.musicGain.gain.setTargetAtTime(duckMusic, now, 0.04);
    this.ambGain.gain.setTargetAtTime(duckAmb, now, 0.04);

    const recoverAt = now + durationMs / 1000;
    this.musicGain.gain.setTargetAtTime(this.settings.music * 0.28, recoverAt, 0.35);
    this.ambGain.gain.setTargetAtTime(this.settings.amb * 0.14, recoverAt, 0.35);
  }

  playChipClack(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.settings.muted || !this.canPlay('chip', 45)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1650 + Math.random() * 180, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.045);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playCardSnap(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.settings.muted || !this.canPlay('card', 55)) return;
    const now = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * 0.045);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2100;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.26, now);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
  }

  playDiamondTick(impulse = 0.6): void {
    if (!this.ctx || !this.sfxGain || this.settings.muted || !this.canPlay('diamond', 70)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2400, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.055);
    g.gain.setValueAtTime(0.22 * impulse, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  playFretTick(impulse = 0.45): void {
    if (!this.ctx || !this.sfxGain || this.settings.muted || !this.canPlay('fret', 50)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980 + Math.random() * 220, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.035);
    g.gain.setValueAtTime(0.18 * impulse, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playSettleKnock(): void {
    if (!this.ctx || !this.sfxGain || this.settings.muted) return;
    this.pocketDrop(1600);
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(290, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playWinChime(): void {
    if (!this.ctx || !this.sfxGain || this.settings.muted || !this.canPlay('win', 250)) return;
    const notes = [587.33, 739.99, 880.0]; // D5, F#5, A5 warm major triad
    const now = this.ctx.currentTime;
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.sfxGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const t = now + idx * 0.07;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  playSoftBell(): void {
    if (!this.ctx || !this.sfxGain || this.settings.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 528;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.95);
  }

  speak(text: string): void {
    if (!this.settings.voiceOver || this.settings.muted) return;
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(text);
        u.rate = 0.96;
        u.volume = this.settings.master * this.settings.vo;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
      }
    } catch {
      // Ignore speech errors
    }
  }
}

export const soundEngine = new SoundEngine();
