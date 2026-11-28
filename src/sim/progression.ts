import { ARENA_HEIGHT, ARENA_WIDTH, type FateId, type RunSnapshot, type SimEvent, type WorldState } from "./types.js";
import { buildWavePlan } from "./waveDirector.js";
import { ARENAS, loadArenaObstacles, loadArenaTraps } from "../data/arenas.js";
import { spawnEnemy } from "./combat.js";
import { dropPickup } from "./economy.js";
import { generateFateOffers, grantFate } from "./fates.js";
import { checkpointSnapshot } from "./snapshot.js";
import { createWorld } from "./step.js";
import { Rng } from "./rng.js";

export const ARENAS_PER_ACT = 6; // 0..4 normal + 5 boss
export const BOSS_ARENA_INDEX = 5;

export function layoutIndexFor(actIndex: number, arenaIndex: number): number {
  return ((actIndex - 1) * ARENAS_PER_ACT + arenaIndex) % ARENAS.length;
}

export function loadArena(state: WorldState, rng: Rng, events: SimEvent[]): void {
  state.enemies = []; state.projectiles = []; state.pickups = [];
  state.arenaTimeTicks = 0;
  state.flowTick = -999;
  state.arenaClearedPending = false;
  state.fateOffers = [];
  const layoutIdx = layoutIndexFor(state.actIndex, state.arenaIndex);
  state.obstacles = loadArenaObstacles(layoutIdx);
  state.traps = loadArenaTraps(layoutIdx);
  state.pendingBurst = null;
  if (state.arenaIndex === BOSS_ARENA_INDEX) {
    state.arenaKind = "boss";
    state.wavePlan = []; state.wavePlanIndex = 0; state.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const boss = spawnEnemy(state, "boss", ARENA_WIDTH / 2, 230);
    const actFactor = Math.min(state.actIndex, 6);
    boss.hp = boss.maxHp = 1500 + actFactor * 700;
    boss.speed = 62 + actFactor * 6;
    boss.shieldHp = boss.maxShieldHp = state.actIndex >= 2 ? 250 : 150;
    boss.shootCooldownTicks = 200; boss.spawnCooldownTicks = 300;
    events.push({ type: "BOSS_SPAWNED", actIndex: state.actIndex });
  } else {
    state.arenaKind = "normal";
    state.wavePlan = buildWavePlan(rng, state.actIndex, state.arenaIndex);
    state.wavePlanIndex = 0;
    state.nextSpawnTick = state.tick + 90;
  }
}

export function advanceArena(state: WorldState, rng: Rng, events: SimEvent[]): void {
  state.arenaIndex++;
  state.phase = "combat";
  loadArena(state, rng, events);
}

/** The campaign is Acts 1–3. Beating Act 3's boss WINS the run; Act 4+ is
 *  Endless Overdrive, entered by choice from the victory screen. */
export const FINAL_CAMPAIGN_ACT = 3;

export function completeAct(state: WorldState, rng: Rng, events: SimEvent[]): void {
  const completed = state.actIndex;
  state.lastCheckpointAct = completed;
  events.push({ type: "ACT_COMPLETED", actIndex: completed });
  if (completed === FINAL_CAMPAIGN_ACT && !state.campaignWon) {
    // Campaign won — pause on the victory screen. No checkpoint yet: it is
    // taken in continueEndless, pointing at Act 4's start exactly as an
    // uninterrupted act transition would.
    state.campaignWon = true;
    state.phase = "victory";
    return;
  }
  advanceToNextAct(state, rng, events);
}

function advanceToNextAct(state: WorldState, rng: Rng, events: SimEvent[]): void {
  state.actIndex++; // 4+ = Endless Overdrive: acts keep cycling with scaling budgets
  state.arenaIndex = 0;
  state.phase = "combat";
  // Checkpoint first (RNG state pre-plan-build), then build the next act from that same RNG.
  state.lastSnapshot = checkpointSnapshot(state, state.actIndex, rng.state);
  events.push({ type: "CHECKPOINT_SAVED", actIndex: state.actIndex });
  loadArena(state, rng, events);
}

/** Victory screen choice: continue into Endless Overdrive (Act 4). */
export function continueEndless(state: WorldState, rng: Rng, events: SimEvent[]): boolean {
  if (state.phase !== "victory" || state.gameOver) return false;
  advanceToNextAct(state, rng, events);
  return true;
}

/** Victory screen choice: end the run here, as a win. */
export function endRun(state: WorldState): boolean {
  if (state.phase !== "victory" || state.gameOver) return false;
  state.gameOver = true;
  return true;
}

/** Rebuild a world from a validated snapshot. Deterministic: replays loadArena with the snapshot RNG,
 *  so wave plan, layout and every subsequent tick match the world that was checkpointed. */
export function restoreFromSnapshot(snap: RunSnapshot): WorldState {
  const state = createWorld(snap.seed, Math.max(1, snap.players.length));
  state.actIndex = snap.actIndex;
  state.arenaIndex = snap.arenaIndex;
  state.campaignWon = snap.campaignWon ?? false;
  state.shared = { ...snap.sharedEconomy };
  state.lastCheckpointAct = Math.max(0, snap.actIndex - 1);
  state.lastSnapshot = snap;
  for (const sp of snap.players) {
    const p = state.players[sp.id]; if (!p) continue;
    p.baseWeaponTier = sp.baseWeaponTier; p.fates = [...sp.fates]; p.nukes = sp.nukes; p.shields = sp.shields;
    p.hp = p.maxHp;
  }
  const rng = new Rng(0); rng.state = [...snap.rngState];
  const events: SimEvent[] = [];
  state.tick = Math.max(0, snap.tick - 1); // loadArena ran at tick-1 in the original world (nextSpawnTick derives from it)
  loadArena(state, rng, events);
  state.rngState = rng.state;
  state.tick = snap.tick;
  state.arenaTimeTicks = 1; // the checkpoint step had already incremented arena time when it completed
  state.nextEntityId = snap.nextEntityId;
  return state;
}

export type PortalChoice = "next" | "fate" | "vault";

/** Portal prices in keys (Kazuo's portal mockup): Next Arena is free, the
 *  Fate Temple costs 1 key, the Bonus Vault 2. Fail-closed: an unaffordable
 *  choice is rejected and nothing is charged. */
export const PORTAL_COSTS: Readonly<Record<PortalChoice, number>> = { next: 0, fate: 1, vault: 2 };

export function choosePortal(state: WorldState, choice: PortalChoice, rng: Rng, events: SimEvent[]): boolean {
  if (state.phase !== "portal_choice") return false;
  if (choice === "next") { advanceArena(state, rng, events); return true; }
  if (choice === "fate") {
    const offers = generateFateOffers(state, rng, 0);
    if (offers.length === 0) { advanceArena(state, rng, events); return true; }
    if (state.shared.keys < PORTAL_COSTS.fate) return false;
    state.shared.keys -= PORTAL_COSTS.fate;
    state.fateOffers = offers;
    state.phase = "fate_temple";
    return true;
  }
  // Bonus Vault: a hoard + guardians. Leaving requires collecting everything and clearing guardians.
  if (state.shared.keys < PORTAL_COSTS.vault) return false;
  state.shared.keys -= PORTAL_COSTS.vault;
  state.phase = "bonus_vault";
  events.push({ type: "VAULT_ENTERED" });
  for (let i = 0; i < 10; i++) dropPickup(state, "gem", ARENA_WIDTH / 2 + rng.range(-260, 260), ARENA_HEIGHT / 2 + rng.range(-160, 160), 1);
  dropPickup(state, "key", ARENA_WIDTH / 2, ARENA_HEIGHT / 2, 1);
  const ids = ["minigun", "flamethrower", "sawblade", "railgun"];
  dropPickup(state, "weapon", ARENA_WIDTH / 2 + 180, ARENA_HEIGHT / 2, 0, ids[rng.nextInt(ids.length)] ?? "minigun");
  dropPickup(state, "nuke", ARENA_WIDTH / 2 - 180, ARENA_HEIGHT / 2, 1);
  spawnEnemy(state, "runner", 200, 200); spawnEnemy(state, "runner", ARENA_WIDTH - 200, 200);
  spawnEnemy(state, "runner", 200, ARENA_HEIGHT - 200); spawnEnemy(state, "runner", ARENA_WIDTH - 200, ARENA_HEIGHT - 200);
  return true;
}

export function chooseFate(state: WorldState, playerId: number, fate: FateId, rng: Rng, events: SimEvent[]): boolean {
  if (state.phase !== "fate_temple" || !state.fateOffers.includes(fate)) return false;
  if (!grantFate(state, playerId, fate, events)) return false;
  state.fateOffers = [];
  advanceArena(state, rng, events);
  return true;
}

export function stepProgression(state: WorldState, rng: Rng, events: SimEvent[]): void {
  // Arena clear -> vacuum finished (phase bounced back to combat) -> portal or act transition
  if (state.arenaClearedPending && state.phase === "combat") {
    state.arenaClearedPending = false;
    if (state.arenaKind === "boss") { completeAct(state, rng, events); return; }
    state.phase = "portal_choice";
    events.push({ type: "PORTAL_OPEN", arenaIndex: state.arenaIndex });
    return;
  }
  if (state.phase === "bonus_vault" && state.pickups.length === 0 && state.enemies.every((e) => e.hp <= 0)) {
    advanceArena(state, rng, events);
  }
}
