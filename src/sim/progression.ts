import { ARENA_HEIGHT, ARENA_WIDTH, ARENAS_PER_ACT, BOSS_ARENA_INDEX, type FateId, type RunSnapshot, type SimEvent, type WorldState } from "./types.js";
export { ARENAS_PER_ACT, BOSS_ARENA_INDEX } from "./types.js";
import { buildWavePlan } from "./waveDirector.js";
import { ARENAS, arenaFlavorFor, loadArenaObstacles, loadArenaRunePads, loadArenaTraps, perimeterObstacles } from "../data/arenas.js";
import { spawnEnemy } from "./combat.js";
import { enterShop } from "./shop.js";
import { checkpointSnapshot } from "./snapshot.js";
import { createWorld } from "./step.js";
import { Rng } from "./rng.js";

export function layoutIndexFor(actIndex: number, arenaIndex: number): number {
  // Every act visits all layouts, but a +3 stride per act rotates the order
  // so Act 2 is not Act 1's sequence repeated (pure function — snapshots
  // and lockstep re-derive the same layout for the same act/arena).
  return ((actIndex - 1) * ARENAS_PER_ACT + arenaIndex + (actIndex - 1) * 3) % ARENAS.length;
}

export function loadArena(state: WorldState, rng: Rng, events: SimEvent[]): void {
  state.enemies = []; state.projectiles = []; state.pickups = [];
  state.arenaTimeTicks = 0;
  state.flowTick = -999;
  state.arenaClearedPending = false;
  state.arenaHitTaken = false;
  const layoutIdx = layoutIndexFor(state.actIndex, state.arenaIndex);
  // Perimeter first: the inset stone ring bounds the playable space, and
  // the flavor prop placement below already treats it as occupied ground.
  state.obstacles = [...perimeterObstacles(state.arenaIndex === BOSS_ARENA_INDEX), ...loadArenaObstacles(layoutIdx)];
  state.traps = loadArenaTraps(layoutIdx);
  state.runePads = loadArenaRunePads(layoutIdx);
  // Arena flavor props (urns / traps): fixed tile-aligned candidate spots,
  // skipped when the layout already occupies them — deterministic per
  // (seed, act, arena), so restore re-derives the identical field.
  const flavor = arenaFlavorFor(state.seed, state.actIndex, state.arenaIndex);
  if (flavor === "urns" || flavor === "traps") {
    const hits = (x: number, y: number, w: number, h: number, o: { x: number; y: number; w: number; h: number }): boolean =>
      x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h;
    if (flavor === "urns") {
      let added = 0;
      for (const [ux, uy] of [[240, 240], [1632, 240], [240, 768], [1632, 768], [912, 144], [912, 864]] as const) {
        if (added >= 4) break;
        if (state.obstacles.some((o) => hits(ux, uy, 48, 48, o)) || state.traps.some((t) => hits(ux, uy, 48, 48, t))) continue;
        state.obstacles.push({ x: ux, y: uy, w: 48, h: 48, destructible: true, hp: 20, maxHp: 20, explosive: true });
        added++;
      }
    } else {
      let added = 0;
      // Interior spots only: the old edge spots now sit inside the
      // perimeter wall and are skipped as occupied (pillar-grid blocked
      // all four originals — see the flavor test).
      for (const [tx, ty] of [[240, 480], [1584, 480], [912, 192], [912, 768], [1152, 240], [672, 768], [480, 480], [1248, 480]] as const) {
        if (added >= 2) break;
        if (state.obstacles.some((o) => hits(tx, ty, 96, 96, o)) || state.traps.some((t) => hits(tx, ty, 96, 96, t))) continue;
        state.traps.push({ x: tx, y: ty, w: 96, h: 96, offset: (tx + ty) % 97 });
        added++;
      }
    }
  }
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

export function stepProgression(state: WorldState, rng: Rng, events: SimEvent[]): void {
  // Arena clear -> vacuum finished (phase bounced back to combat) -> shop or act transition
  if (state.arenaClearedPending && state.phase === "combat") {
    state.arenaClearedPending = false;
    if (state.arenaKind === "boss") { completeAct(state, rng, events); return; }
    enterShop(state, rng);
    events.push({ type: "PORTAL_OPEN", arenaIndex: state.arenaIndex });
    return;
  }
  if (state.phase === "bonus_vault" && state.pickups.length === 0 && state.enemies.every((e) => e.hp <= 0)) {
    advanceArena(state, rng, events);
  }
}
