import type { FateId } from "../sim/types.js";
import { FateTableSchema } from "./schemas.js";
export interface FateDef { id: FateId; name: string; icon: string; description: string; /** Punchy one-liner for the Fate Temple cards (mockup copy, mechanics-accurate). */ short: string; }
export const FATES: Readonly<Record<FateId, FateDef>> = FateTableSchema.parse({
  ricochet: { id: "ricochet", name: "Fate of Ricochet", icon: "➶", description: "Projectiles bounce to another enemy once at 75% damage (also bounce off arena walls once). Bounced hits mark enemies.", short: "+1 BOUNCE · 75% DMG" },
  phase: { id: "phase", name: "Fate of Phase", icon: "◐", description: "Kills during or within 1s of a Phase Dash refund 50% dash recharge and emit a shockwave.", short: "DASH KILL = 50% CD + BLAST" },
  chain: { id: "chain", name: "Fate of Chain", icon: "⚡", description: "Every 4th hit arcs lightning to 2 nearby enemies and marks them.", short: "4TH HIT ARCS 2 FOES" },
  greed: { id: "greed", name: "Fate of Greed", icon: "🧲", description: "Double gem magnet radius, +25% multiplier gain, +40% temp weapon battery.", short: "2× MAGNET · +25% MULT · +40% BATTERY" },
  vanguard: { id: "vanguard", name: "Fate of Vanguard", icon: "🛡", description: "Orbiting drone blocks 1 enemy projectile every 4s and fires suppression darts.", short: "DRONE BLOCKS 1 SHOT / 4s + DARTS" },
  detonation: { id: "detonation", name: "Fate of Detonation", icon: "💥", description: "Your hits mark enemies; marked enemies explode on death, damaging nearby enemies.", short: "MARKED FOES EXPLODE ON DEATH" },
}) as Readonly<Record<FateId, FateDef>>;
export const FATE_IDS = Object.keys(FATES) as FateId[];
