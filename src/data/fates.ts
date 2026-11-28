import type { FateId } from "../sim/types.js";
export interface FateDef { id: FateId; name: string; description: string; }
export const FATES: Readonly<Record<FateId, FateDef>> = {
  ricochet: { id: "ricochet", name: "Fate of Ricochet", description: "Projectiles bounce to another enemy once at 75% damage (also bounce off arena walls once). Bounced hits mark enemies." },
  phase: { id: "phase", name: "Fate of Phase", description: "Kills during or within 1s of a Phase Dash refund 50% dash recharge and emit a shockwave." },
  chain: { id: "chain", name: "Fate of Chain", description: "Every 4th hit arcs lightning to 2 nearby enemies and marks them." },
  greed: { id: "greed", name: "Fate of Greed", description: "Double gem magnet radius, +25% multiplier gain, +40% temp weapon battery." },
  vanguard: { id: "vanguard", name: "Fate of Vanguard", description: "Orbiting drone blocks 1 enemy projectile every 4s and fires suppression darts." },
  detonation: { id: "detonation", name: "Fate of Detonation", description: "Your hits mark enemies; marked enemies explode on death, damaging nearby enemies." },
};
export const FATE_IDS = Object.keys(FATES) as FateId[];
