// Zero-dependency procedural Web Audio SFX. Render-side only; driven by SimEvent[].
import type { SimEvent } from "../sim/types.js";

const MAX_VOICES_PER_TICK = 6;
const TYPE_COOLDOWN_MS = 35;

export class Synth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private volume = 1;
  private voicesThisTick = 0;
  private readonly lastTypeAt = new Map<string, number>();
  /** Mute/volume API (wired to the settings panel). Volume is 0..1 relative. */
  setMuted(muted: boolean): void { this.muted = muted; this.applyGain(); }
  setVolume(v: number): void { this.volume = Math.max(0, Math.min(1, v)); this.applyGain(); }
  isMuted(): boolean { return this.muted; }
  /** Shared audio graph for the BGM sequencer (Phase D): the BGM routes
   *  through the same master gain, so the settings panel's mute/volume
   *  govern music and SFX together. Creates the context on first use —
   *  callers invoke it from a user gesture or the game loop, never at boot. */
  audioGraph(): { ctx: AudioContext; master: GainNode } | null {
    const ctx = this.ensure(); if (!ctx || !this.master) return null;
    return { ctx, master: this.master };
  }
  private applyGain(): void { if (this.master) this.master.gain.value = this.muted ? 0 : 0.18 * this.volume; }
  private typeReady(type: string): boolean {
    const now = performance.now();
    if (now - (this.lastTypeAt.get(type) ?? -Infinity) < TYPE_COOLDOWN_MS) return false;
    this.lastTypeAt.set(type, now); return true;
  }
  private voiceAvailable(): boolean { if (this.voicesThisTick >= MAX_VOICES_PER_TICK) return false; this.voicesThisTick++; return true; }
  private ensure(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext; if (!AC) return null;
      this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.18 * this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }
  private blip(freq: number, dur: number, type: OscillatorType, vol = 1, slideTo?: number): void {
    if (this.muted || !this.voiceAvailable()) return;
    const ctx = this.ensure(); if (!ctx || !this.master) return;
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), ctx.currentTime + dur);
    g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g); g.connect(this.master); o.start(); o.stop(ctx.currentTime + dur);
  }
  private noise(dur: number, vol = 1): void {
    if (this.muted || !this.voiceAvailable()) return;
    const ctx = this.ensure(); if (!ctx || !this.master) return;
    const len = Math.floor(ctx.sampleRate * dur); const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0); for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const g = ctx.createGain(); g.gain.value = vol; src.connect(g); g.connect(this.master); src.start();
  }
  /** Reset the per-tick voice budget. Called once per simulation step by the
   *  game loop — NOT inside shoot()/handle(), so the MAX_VOICES_PER_TICK cap
   *  holds across everything a single tick triggers. */
  beginTick(): void { this.voicesThisTick = 0; }
  shoot(): void { if (this.typeReady("SHOOT")) this.blip(880, 0.06, "square", 0.25, 220); }
  handle(events: readonly SimEvent[], multiplierTier: number): void {
    if (this.muted) return;
    for (const e of events) {
      if (!this.typeReady(e.type)) continue;
      switch (e.type) {
        case "HIT_ENEMY": this.blip(320, 0.04, "triangle", 0.4); break;
        case "ENEMY_KILLED": this.noise(0.18, 0.7); this.blip(160, 0.2, "sawtooth", 0.4, 40); break;
        case "PLAYER_DASH": this.noise(0.12, 0.35); this.blip(500, 0.12, "sine", 0.3, 1000); break;
        case "PLAYER_HURT": this.blip(110, 0.25, "sawtooth", 0.8, 55); break;
        case "GEM_COLLECTED": this.blip(660 * Math.pow(1.122, multiplierTier * 2), 0.09, "sine", 0.5); break;
        case "HEART_COLLECTED": this.blip(520, 0.16, "sine", 0.6); this.blip(780, 0.2, "sine", 0.5); break;
        case "NUKE_TRIGGERED": this.noise(0.6, 1); this.blip(70, 0.6, "sawtooth", 0.9, 30); break;
        case "BARREL_EXPLODED": this.noise(0.3, 0.8); this.blip(95, 0.3, "sawtooth", 0.7, 38); break;
        case "TEMP_WEAPON_PICKED": this.blip(520, 0.15, "square", 0.5, 1040); break;
        case "TEMP_WEAPON_EXPIRED": this.blip(400, 0.15, "square", 0.4, 200); break;
        case "MULTIPLIER_UP": this.blip(784, 0.12, "sine", 0.6); this.blip(988, 0.18, "sine", 0.6); break;
        case "MULTIPLIER_DOWN": this.blip(392, 0.2, "sine", 0.6, 262); break;
        case "BASE_TIER_UP": this.blip(587, 0.12, "triangle", 0.7); this.blip(880, 0.2, "triangle", 0.7); break;
        case "BOSS_SPAWNED": this.blip(65, 0.8, "sawtooth", 0.9, 40); this.noise(0.5, 0.5); break;
        case "BOSS_ENRAGE": this.blip(98, 0.5, "sawtooth", 0.9, 196); this.blip(65, 0.6, "sawtooth", 0.8, 49); this.noise(0.35, 0.6); break;
        case "FLAWLESS_CLEAR": [784, 1047, 1319].forEach((f, i) => setTimeout(() => this.blip(f, 0.22, "sine", 0.65), i * 70)); break;
        case "SHIELD_SAVED": this.blip(1180, 0.14, "square", 0.6, 880); this.blip(1560, 0.2, "sine", 0.5); break;
        case "ACT_COMPLETED": [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.blip(f, 0.25, "triangle", 0.7), i * 110)); break;
        case "FATE_CHOSEN": this.blip(988, 0.3, "sine", 0.7); this.blip(1319, 0.4, "sine", 0.6); break;
        case "PORTAL_OPEN": this.blip(440, 0.3, "sine", 0.5, 880); break;
        case "PLAYER_DIED": this.blip(220, 1, "sawtooth", 0.9, 30); break;
        case "CHECKPOINT_SAVED": this.blip(1047, 0.2, "sine", 0.5); break;
        case "PLAYER_DOWNED": this.blip(330, 0.4, "square", 0.6, 110); break;
        case "PLAYER_REVIVED": this.blip(660, 0.25, "sine", 0.6, 990); break;
        default: break;
      }
    }
  }
}
