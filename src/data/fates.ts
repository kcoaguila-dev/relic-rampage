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

/** Cross-Fate Duo Synergies: owning BOTH fates of a pair unlocks the named
 *  synergy (mechanics live in sim/combat.ts, sim/fates.ts, sim/economy.ts).
 *  Symmetric map so lookups work from either half of the pair. */
export const FATE_SYNERGY: Readonly<Record<FateId, { partner: FateId; name: string }>> = {
  ricochet: { partner: "chain", name: "ARC BOUNCE" },
  chain: { partner: "ricochet", name: "ARC BOUNCE" },
  phase: { partner: "detonation", name: "PHANTOM BLAST" },
  detonation: { partner: "phase", name: "PHANTOM BLAST" },
  vanguard: { partner: "greed", name: "MAGNET TURRET" },
  greed: { partner: "vanguard", name: "MAGNET TURRET" },
};

/** The synergy name a fate would unlock for a player owning `owned`, or
 *  null when its partner is not owned. Drives the shop's SYNERGY READY badge. */
export function synergyNameFor(fate: FateId, owned: readonly FateId[]): string | null {
  const syn = FATE_SYNERGY[fate];
  return syn && owned.includes(syn.partner) ? syn.name : null;
}
