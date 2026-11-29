import { FIXED_DT, type PickupState, type SimEvent, type WorldState } from "./types.js";
import { baseTierForGems } from "../data/weapons.js";
import { arenaFlavorFor } from "../data/arenas.js";

export const MAGNET_RADIUS = 150;
export const COLLECT_RADIUS = 30;
export const MULTIPLIER_GEM_PROGRESS = 0.12;

export function dropPickup(state: WorldState, kind: PickupState["kind"], x: number, y: number, value = 1, weaponId: string | null = null): PickupState {
  const pk: PickupState = { id: state.nextEntityId++, kind, x, y, value, weaponId };
  state.pickups.push(pk); return pk;
}

/** Called for every ENEMY_KILLED event position. Deterministic drop table driven by totalKills. */
export function handleKillDrops(state: WorldState, x: number, y: number, rngNextInt: (n: number) => number, rngRange: (a: number, b: number) => number, elite = false): void {
  state.shared.totalKills++;
  dropPickup(state, "gem", x + rngRange(-14, 14), y + rngRange(-14, 14), 1);
  // Elites are the gem faucet: a guaranteed 10-gem cache makes them the
  // shop economy's focus target — roughly one shop item per elite.
  if (elite) {
    dropPickup(state, "gem", x + rngRange(-20, 20), y + rngRange(-20, 20), 5);
    dropPickup(state, "gem", x + rngRange(-20, 20), y + rngRange(-20, 20), 5);
  }
  // BOUNTY arenas pay the milestone gem every 10 kills instead of 25.
  const milestone = arenaFlavorFor(state.seed, state.actIndex, state.arenaIndex) === "bounty" ? 10 : 25;
  if (state.shared.totalKills % milestone === 0) dropPickup(state, "gem", x, y, 5);
  if (state.shared.totalKills % 20 === 0) {
    const ids = ["minigun", "flamethrower", "sawblade", "railgun"];
    const wid = ids[rngNextInt(ids.length)] ?? "minigun";
    dropPickup(state, "weapon", x + rngRange(-24, 24), y, 0, wid);
  }
  if (state.shared.totalKills % 50 === 0) dropPickup(state, "nuke", x, y + 20, 1);
  // Sustain: ~3% heart drop (heals 30). Survivor-likes budget a 20-30% heal every 1-3 min;
  // Relic Rampage previously had ZERO healing across an 18-arena run.
  if (rngNextInt(1000) < 30) dropPickup(state, "heart", x + rngRange(-18, 18), y + rngRange(-18, 18), 30);
}

export function addMultiplierProgress(state: WorldState, amount: number, events: SimEvent[]): void {
  if (state.shared.multiplierTier >= 5) { state.shared.multiplierProgress = 1; return; }
  state.shared.multiplierProgress += amount;
  while (state.shared.multiplierProgress >= 1 && state.shared.multiplierTier < 5) {
    state.shared.multiplierProgress -= 1; state.shared.multiplierTier++;
    events.push({ type: "MULTIPLIER_UP", tier: state.shared.multiplierTier });
  }
  if (state.shared.multiplierTier >= 5) state.shared.multiplierProgress = 1;
}

/** Damage drops exactly 1 tier, never a full wipe. */
export function dropMultiplierTier(state: WorldState, events: SimEvent[]): void {
  if (state.shared.multiplierTier > 1) {
    state.shared.multiplierTier--; state.shared.multiplierProgress = 0;
    events.push({ type: "MULTIPLIER_DOWN", tier: state.shared.multiplierTier });
  }
}

export function triggerLootVacuum(state: WorldState): void { state.phase = "loot_vacuum"; }

export function stepEconomy(state: WorldState, events: SimEvent[]): void {
  const vacuum = state.phase === "loot_vacuum" || state.phase === "bonus_vault";
  const remaining: PickupState[] = [];
  for (const pk of state.pickups) {
    // Nearest player
    let best = state.players[0]; let bestD = Number.POSITIVE_INFINITY;
    const alive = state.players.filter((pl) => !pl.downed);
    for (const p of (alive.length > 0 ? alive : state.players)) { const d = Math.hypot(p.x - pk.x, p.y - pk.y); if (d < bestD) { bestD = d; best = p; } }
    if (!best) { remaining.push(pk); continue; }
    // Hearts bank on the ground while the nearest player is at full HP (Vampire Survivors chicken rule).
    if (pk.kind === "heart" && best.hp >= best.maxHp && state.phase === "combat") { remaining.push(pk); continue; }
    let magnetRadius = (best.fates.includes("greed") ? MAGNET_RADIUS * 2 : MAGNET_RADIUS) * state.shared.magnetMul;
    // Duo synergy — Magnet Turret (Vanguard + Greed): gems (only) are pulled
    // from much further out and travel faster toward the duo owner.
    const magnetTurret = pk.kind === "gem" && best.fates.includes("vanguard") && best.fates.includes("greed");
    if (magnetTurret) magnetRadius = Math.max(magnetRadius, MAGNET_RADIUS * 2.8 * state.shared.magnetMul);
    if (vacuum || bestD < magnetRadius) {
      const speed = vacuum ? 1100 : magnetTurret ? 900 : 640;
      const dx = best.x - pk.x, dy = best.y - pk.y; const len = Math.hypot(dx, dy) || 1;
      pk.x += (dx / len) * speed * FIXED_DT; pk.y += (dy / len) * speed * FIXED_DT;
    }
    const dNow = Math.hypot(best.x - pk.x, best.y - pk.y);
    if (dNow <= COLLECT_RADIUS) {
      collectPickup(state, pk, best.id, events);
    } else remaining.push(pk);
  }
  state.pickups = remaining;
  if (state.phase === "loot_vacuum" && state.pickups.length === 0) state.phase = "combat";
}

function collectPickup(state: WorldState, pk: PickupState, playerId: number, events: SimEvent[]): void {
  const player = state.players[playerId];
  switch (pk.kind) {
    case "gem": {
      state.shared.gems += pk.value; state.shared.totalGemsCollected += pk.value;
      state.shared.score += 10 * state.shared.multiplierTier;
      events.push({ type: "GEM_COLLECTED", value: pk.value });
      addMultiplierProgress(state, MULTIPLIER_GEM_PROGRESS * pk.value * (player?.fates.includes("greed") ? 1.25 : 1), events);
      if (player) {
        const newTier = baseTierForGems(state.shared.totalGemsCollected);
        if (newTier > player.baseWeaponTier) { player.baseWeaponTier = newTier; events.push({ type: "BASE_TIER_UP", playerId: player.id, tier: newTier }); }
      }
      break;
    }
    case "heart": if (player) { const healed = Math.min(pk.value, player.maxHp - player.hp); player.hp += healed; events.push({ type: "HEART_COLLECTED", playerId: player.id, amount: healed }); } break;
    case "nuke": if (player) { player.nukes += pk.value; events.push({ type: "NUKE_PICKED", playerId: player.id }); } break;
    case "weapon": {
      if (player && pk.weaponId) {
        player.tempWeaponId = pk.weaponId;
        // Battery set by firing module on next shot from the weapon table; store max here via economy import cycle avoidance:
        player.tempWeaponBattery = player.fates.includes("greed") ? 140 : 100;
        events.push({ type: "TEMP_WEAPON_PICKED", playerId: player.id, weaponId: pk.weaponId });
      }
      break;
    }
  }
}
