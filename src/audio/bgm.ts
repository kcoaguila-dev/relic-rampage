// Procedural 16-bit BGM (upgrade plan Phase D). Render-side only: a
// look-ahead Web Audio step sequencer (16th-note grid) sharing the Synth's
// AudioContext and master gain, so mute/volume govern music and SFX
// together. Three reactive states driven by WorldState: temple/menu
// (sparse dark arpeggio, 95 BPM), arena combat (driving bassline,
// 145 BPM; at 3x+ multiplier an extra hi-hat + lead layer unlocks), and
// boss (heavier minor riff, double-time percussion). Ducks ~-4 dB on
// NUKE_TRIGGERED / PLAYER_HURT and pauses cleanly when the game is
// paused, the title is open, or the tab is hidden.
import type { SimEvent } from "../sim/types.js";
import type { Synth } from "./synth.js";

export type BgmMode = "temple" | "combat" | "boss";

/** Pure mode selection (unit-tested): temple/menu wins over everything —
 *  the Fate Temple and the title screen are the calm states. */
export function bgmModeFor(input: { phase: string; titleOpen: boolean; bossAlive: boolean }): BgmMode {
  if (input.titleOpen || input.phase === "fate_temple" || input.phase === "portal_choice" || input.phase === "victory") return "temple";
  return input.bossAlive ? "boss" : "combat";
}

export const BGM_BPM: Readonly<Record<BgmMode, number>> = { temple: 95, combat: 145, boss: 145 };
/** Seconds per 16th note. */
export function stepSeconds(bpm: number): number { return 60 / bpm / 4; }

const midi = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
// A minor. Bass lines are 32-step (2-bar) loops of MIDI notes, null = rest.
export const BASS_COMBAT: readonly (number | null)[] = [
  33, null, 33, null, 33, null, 33, 36, null, 33, null, 33, null, 31, null, null,
  29, null, 29, null, 29, null, 29, 32, null, 36, null, 33, null, 31, null, null,
];
export const BASS_BOSS: readonly (number | null)[] = [
  33, 33, null, 33, 33, null, 21, null, 33, 33, null, 33, 32, null, 31, null,
  29, 29, null, 29, 29, null, 17, null, 31, null, 32, null, 33, null, 36, null,
];
// Temple arpeggio (Am9 voicing) on 8th-note steps; pad root each bar.
export const ARP_TEMPLE: readonly (number | null)[] = [
  57, null, 60, null, 64, null, 59, null, 57, null, 60, null, 64, null, 71, null,
  53, null, 57, null, 60, null, 64, null, 55, null, 59, null, 62, null, 59, null,
];
// Lead phrase (A minor pentatonic) for the 3x+ greed layer / boss.
export const LEAD: readonly (number | null)[] = [
  null, null, 69, null, null, 72, null, null, 76, null, 72, null, 69, null, null, null,
  null, null, 67, null, null, 69, null, 72, null, null, 74, null, 76, null, null, null,
];

export class Bgm {
  private timer: ReturnType<typeof setInterval> | null = null;
  private bus: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private mode: BgmMode = "temple";
  private greed = false;
  private paused = true;
  private step = 0;
  private nextNoteTime = 0;
  private duckUntil = 0;

  constructor(private readonly synth: Synth) {}

  /** Begin scheduling. Safe to call repeatedly; the context is created
   *  lazily through the Synth (first user gesture satisfies autoplay). */
  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.schedule(), 25);
  }
  stop(): void {
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null; }
  }

  /** Per-frame state feed from the game loop. */
  update(mode: BgmMode, greedTier: number, paused: boolean): void {
    if (mode !== this.mode) { this.mode = mode; this.step = 0; this.nextNoteTime = 0; }
    this.greed = greedTier >= 3;
    this.paused = paused;
  }

  /** Duck on big events: ~-4 dB for a beat, then recover. */
  handleEvents(events: readonly SimEvent[]): void {
    for (const e of events) {
      if (e.type === "NUKE_TRIGGERED" || e.type === "PLAYER_HURT") {
        const g = this.synth.audioGraph(); if (g) this.duckUntil = Math.max(this.duckUntil, g.ctx.currentTime + 0.7);
      }
    }
  }

  private schedule(): void {
    const g = this.synth.audioGraph(); if (!g) return;
    const { ctx } = g;
    if (!this.bus) {
      this.filter = ctx.createBiquadFilter(); this.filter.type = "lowpass";
      this.bus = ctx.createGain(); this.bus.gain.value = 0.34;
      this.filter.connect(this.bus); this.bus.connect(g.master);
      const len = Math.floor(ctx.sampleRate * 0.3);
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (!this.bus || !this.filter) return;
    // Duck envelope: -4 dB ≈ ×0.63 while ducking, smooth back after.
    const ducked = ctx.currentTime < this.duckUntil;
    this.bus.gain.setTargetAtTime(ducked ? 0.34 * 0.63 : 0.34, ctx.currentTime, 0.08);
    this.filter.frequency.setTargetAtTime(this.mode === "temple" ? 1100 : 16000, ctx.currentTime, 0.1);
    if (this.paused || this.synth.isMuted()) { this.nextNoteTime = 0; return; }
    if (this.nextNoteTime === 0) { this.nextNoteTime = ctx.currentTime + 0.06; this.step = 0; }
    const ahead = ctx.currentTime + 0.12;
    while (this.nextNoteTime < ahead) {
      this.scheduleStep(this.step, this.nextNoteTime, ctx);
      this.nextNoteTime += stepSeconds(BGM_BPM[this.mode]);
      this.step = (this.step + 1) % 32;
    }
  }

  private tone(ctx: AudioContext, freq: number, t: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.filter) return;
    const o = ctx.createOscillator(); const gn = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    gn.gain.setValueAtTime(vol, t); gn.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(gn); gn.connect(this.filter); o.start(t); o.stop(t + dur);
  }
  private kick(ctx: AudioContext, t: number): void {
    if (!this.filter) return;
    const o = ctx.createOscillator(); const gn = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.11);
    gn.gain.setValueAtTime(0.9, t); gn.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(gn); gn.connect(this.filter); o.start(t); o.stop(t + 0.13);
  }
  private noise(ctx: AudioContext, t: number, dur: number, vol: number, freq: number, type: BiquadFilterType): void {
    if (!this.filter || !this.noiseBuf) return;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const gn = ctx.createGain(); gn.gain.setValueAtTime(vol, t); gn.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(gn); gn.connect(this.filter); src.start(t); src.stop(t + dur + 0.02);
  }

  private scheduleStep(step: number, t: number, ctx: AudioContext): void {
    const s16 = step % 16;
    if (this.mode === "temple") {
      const arp = ARP_TEMPLE[step]; if (arp !== null && arp !== undefined) this.tone(ctx, midi(arp), t, 0.42, "triangle", 0.16);
      if (step === 0) this.tone(ctx, midi(33), t, 1.6, "sine", 0.12); // Am pad root
      if (step === 16) this.tone(ctx, midi(29), t, 1.6, "sine", 0.10); // F pad root
      return;
    }
    const boss = this.mode === "boss";
    const bass = (boss ? BASS_BOSS : BASS_COMBAT)[step];
    if (bass !== null && bass !== undefined) this.tone(ctx, midi(bass), t, 0.16, boss ? "sawtooth" : "triangle", 0.30);
    if (s16 % 4 === 0) this.kick(ctx, t);
    if (boss && s16 % 8 === 6) this.kick(ctx, t); // double-time push
    if (s16 === 4 || s16 === 12) this.noise(ctx, t, 0.09, 0.20, 1800, "bandpass"); // snare
    if (s16 % 2 === 0) this.noise(ctx, t, 0.03, 0.07, 8000, "highpass"); // hat 8ths
    if (this.greed || boss) {
      if (s16 % 2 === 1) this.noise(ctx, t, 0.02, 0.05, 9000, "highpass"); // hat 16ths layer
      const lead = LEAD[step]; if (lead !== null && lead !== undefined) this.tone(ctx, midi(lead), t, 0.14, "square", 0.07);
    }
  }
}
