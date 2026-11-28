import { FIXED_DT, type FateId, type SimEvent, type WorldState } from "./types.js";
import { FATE_IDS } from "../data/fates.js";
import type { Rng } from "./rng.js";

export function grantFate(state: WorldState, playerId: number, fate: FateId, events: SimEvent[]): boolean {
  const p = state.players[playerId];
  if (!p || p.fates.includes(fate)) return false;
  p.fates.push(fate);
  events.push({ type: "FATE_CHOSEN", playerId: p.id, fate });
  return true;
}

export function generateFateOffers(state: WorldState, rng: Rng, playerId: number): FateId[] {
  const p = state.players[playerId]; if (!p) return [];
  const unowned = FATE_IDS.filter((f) => !p.fates.includes(f));
  const offers: FateId[] = [];
  const pool = [...unowned];
  while (offers.length < 3 && pool.length > 0) {
    const idx = rng.nextInt(pool.length);
    const pick = pool.splice(idx, 1)[0]; if (pick) offers.push(pick);
  }
  return offers;
}

/** Fate of Vanguard: drone blocks one enemy projectile per 4s and fires a dart every 0.75s at the nearest enemy in range. */
export function stepVanguard(state: WorldState, _events: SimEvent[]): void {
  for (const p of state.players) {
    if (p.downed || !p.fates.includes("vanguard")) continue;
    if (p.droneCooldownTicks > 0) p.droneCooldownTicks--;
    if (p.droneFireTicks > 0) p.droneFireTicks--;
    // Block
    if (p.droneCooldownTicks === 0) {
      for (const pr of state.projectiles) {
        if (pr.lifeTicks > 0 && !pr.friendly && Math.hypot(pr.x - p.x, pr.y - p.y) <= 74) {
          pr.lifeTicks = 0; p.droneCooldownTicks = 240; break;
        }
      }
    }
    // Dart
    if (p.droneFireTicks === 0) {
      let best: (typeof state.enemies)[number] | undefined; let bestD = 330;
      for (const e of state.enemies) { if (e.hp <= 0) continue; const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bestD) { bestD = d; best = e; } }
      if (best) {
        let slot = state.projectiles.find((pr) => pr.lifeTicks <= 0);
        if (!slot && state.projectiles.length < 640) {
          slot = { id: 0, ownerId: p.id, friendly: true, x: 0, y: 0, vx: 0, vy: 0, damage: 0, lifeTicks: 0, pierce: false, hitEnemyIds: [], bouncesLeft: 0 };
          state.projectiles.push(slot);
        }
        if (slot) {
          const len = bestD || 1;
          slot.id = state.nextEntityId++; slot.ownerId = p.id; slot.friendly = true;
          slot.x = p.x; slot.y = p.y; slot.vx = ((best.x - p.x) / len) * 720; slot.vy = ((best.y - p.y) / len) * 720;
          slot.damage = 6; slot.lifeTicks = 40; slot.pierce = false; slot.hitEnemyIds = []; slot.bouncesLeft = 0;
        }
        p.droneFireTicks = 45;
      }
    }
  }
  void FIXED_DT;
}
