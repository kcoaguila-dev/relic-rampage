import { ARENA_HEIGHT, ARENA_WIDTH, ARENAS_PER_ACT, BOSS_ARENA_INDEX, type SimEvent, type WorldState } from "./types.js";
import { ENEMIES } from "../data/enemies.js";
import { arenaFlavorFor } from "../data/arenas.js";
import { spawnEnemy } from "./combat.js";
import { triggerLootVacuum } from "./economy.js";
import type { Rng } from "./rng.js";

export const MAX_ENEMY_PROJECTILES = 32;
export function maxActiveEnemies(actIndex: number): number { return 120 + actIndex * 40; }
export function waveBudget(actIndex: number, arenaIndex: number): number {
  return Math.round((25 + (actIndex - 1) * 45 + arenaIndex * 12) * 1.2);
}
export const ENRAGE_START_TICKS = 90 * 60;
export const ENRAGE_STEP_TICKS = 15 * 60;
/** Soft pressure: +15% enemy speed per 15s after 90s in one arena. No hard kill timer.
 *  Endless modifiers (GLASS TEMPEST) multiply the whole curve. */
export function enrageSpeedMultiplier(state: WorldState): number {
  const mod = endlessModifierFor(state.actIndex)?.speedMul ?? 1;
  // HASTE arenas: everything is 8% quicker from the first tick.
  const flavorMul = arenaFlavorFor(state.seed, state.actIndex, state.arenaIndex) === "haste" ? 1.08 : 1;
  if (state.arenaTimeTicks < ENRAGE_START_TICKS) return mod * flavorMul;
  const steps = Math.floor((state.arenaTimeTicks - ENRAGE_START_TICKS) / ENRAGE_STEP_TICKS);
  return (1 + 0.15 * steps) * mod * flavorMul;
}

/** Global stage number (0-based) across acts, for onboarding gating. */
export function globalStage(actIndex: number, arenaIndex: number): number { return (actIndex - 1) * ARENAS_PER_ACT + arenaIndex; }

/** Spend the token budget deterministically. Enemy kinds are introduced
 *  GRADUALLY across the whole campaign (the discovery ladder is the run's
 *  spine — front-loading it made Acts 2-3 feel like repeats):
 *  runner 0, spitter 0, brute 4, totem 5, splitter 8 (Act 2), charger 9,
 *  hexer 17 (Act 3). Totems and hexers capped at 2 per arena.
 *  Spitter exception (Kazuo): a RANGED enemy exists from the very first
 *  arena — under stop-to-shoot, an all-melee opener teaches nothing (you
 *  can stand still and fire freely); a few spitters from stage 0 make the
 *  move-stop-shoot rhythm necessary from the first minute. Its weight
 *  ramps 6 -> 8 -> 10 across Act 1's first arenas so the dose stays a
 *  sprinkling, not a flood. */
export function buildWavePlan(rng: Rng, actIndex: number, arenaIndex: number): string[] {
  let budget = Math.round(waveBudget(actIndex, arenaIndex) * (endlessModifierFor(actIndex)?.budgetMul ?? 1));
  const plan: string[] = [];
  let totems = 0;
  let hexers = 0;
  const g = globalStage(actIndex, arenaIndex);
  const weights: Array<[string, number]> = [
    ["swarmer", 46],
    ["runner", g === 0 ? 12 : 26],
    ["spitter", g === 0 ? 6 : g === 1 ? 8 : (actIndex >= 2 ? 14 : 10)],
    ["brute", g >= 4 ? 9 : 0],
    ["totem", g >= 5 ? 5 : 0],
    ["splitter", g >= 8 ? 8 : 0],
    ["charger", g >= 9 ? 8 : 0],
    ["hexer", g >= 17 ? 6 : 0],
  ];
  while (budget > 0) {
    const total = weights.reduce((s, [, wt]) => s + wt, 0);
    let roll = rng.nextInt(total); let picked = "swarmer";
    for (const [id, wt] of weights) { if (roll < wt) { picked = id; break; } roll -= wt; }
    const cost = ENEMIES[picked]?.cost ?? 1;
    if (cost > budget || (picked === "totem" && totems >= 2) || (picked === "hexer" && hexers >= 2)) { picked = "swarmer"; }
    const finalCost = ENEMIES[picked]?.cost ?? 1;
    if (finalCost > budget) break;
    if (picked === "totem") totems++;
    if (picked === "hexer") hexers++;
    plan.push(picked); budget -= finalCost;
  }
  return plan;
}

/** Endless Overdrive (Act 4+): a rotating modifier per act keeps post-
 *  campaign runs from being "the same, but more". Pure function of the
 *  act number — deterministic, snapshot- and lockstep-safe. */
export interface EndlessModifier { id: string; name: string; budgetMul: number; speedMul: number; eliteEvery: number; }
const ENDLESS_MODIFIERS: readonly EndlessModifier[] = [
  { id: "surge", name: "SWARM SURGE", budgetMul: 1.5, speedMul: 1, eliteEvery: 13 },
  { id: "tempest", name: "GLASS TEMPEST", budgetMul: 1.3, speedMul: 1.18, eliteEvery: 13 },
  { id: "horde", name: "ELITE HORDE", budgetMul: 1.35, speedMul: 1, eliteEvery: 6 },
];
export function endlessModifierFor(actIndex: number): EndlessModifier | null {
  if (actIndex < 4) return null;
  return ENDLESS_MODIFIERS[(actIndex - 4) % ENDLESS_MODIFIERS.length] ?? null;
}

/** Spawn gates sit 60px inside the playable bounds the perimeter walls
 *  set, so bursts never materialise inside the stone ring. The top
 *  margin always uses the 144px HUD-safe top wall (boss arenas keep
 *  their 48px sides/bottom but share the thick top). */
export function spawnGatesFor(state: WorldState): ReadonlyArray<readonly [number, number]> {
  const side = (state.arenaIndex === BOSS_ARENA_INDEX ? 48 : 144) + 60;
  const top = 144 + 60;
  const bottom = ARENA_HEIGHT - side;
  return [
    [side, top], [ARENA_WIDTH - side, top], [side, bottom], [ARENA_WIDTH - side, bottom],
    [ARENA_WIDTH / 2, top], [ARENA_WIDTH / 2, bottom], [side, ARENA_HEIGHT / 2], [ARENA_WIDTH - side, ARENA_HEIGHT / 2],
  ];
}
export const SPAWN_INTERVAL_TICKS = 40;
/** Spawn pacing ramps WITHIN an arena: ~0.93s apart at the start, ~0.43s at the end. */
export function spawnIntervalTicks(state: WorldState): number {
  const progress = state.wavePlan.length > 0 ? state.wavePlanIndex / state.wavePlan.length : 1;
  return Math.round(50 - 28 * Math.min(1, progress));
}
/** Alive cap: early arenas stay readable (16) and grow per stage; act cap still applies. */
export function aliveCap(state: WorldState): number {
  return Math.min(maxActiveEnemies(state.actIndex), 16 + globalStage(state.actIndex, state.arenaIndex) * 12);
}

/** Burst pacing: enemies arrive in tight clusters of 5-10 from 2-3 gates,
 *  telegraphed 30 ticks ahead, instead of a 1-by-1 trickle — waves get
 *  clear intensity peaks and lulls to breathe (and reposition) in. */
export const TELEGRAPH_TICKS = 30;
export const BURST_MIN = 5;
export const BURST_MAX = 10;

function pickBurstGates(rng: Rng, state: WorldState, count: number): Array<[number, number]> {
  // Prefer gates far from every player, with deterministic jitter so the
  // choice varies between bursts.
  const scored = spawnGatesFor(state).map((g) => {
    let minD = Number.POSITIVE_INFINITY;
    for (const p of state.players) minD = Math.min(minD, Math.hypot(p.x - g[0], p.y - g[1]));
    return { g, d: minD + rng.range(0, 160) };
  });
  scored.sort((a, b) => b.d - a.d);
  return scored.slice(0, count).map((s) => [s.g[0], s.g[1]] as [number, number]);
}

export function stepWaveDirector(state: WorldState, rng: Rng, events: SimEvent[]): void {
  if (state.phase !== "combat") return;
  if (state.pendingBurst) {
    if (state.tick >= state.pendingBurst.atTick) {
      const burst = state.pendingBurst;
      state.pendingBurst = null;
      const n = Math.min(burst.count, state.wavePlan.length - state.wavePlanIndex);
      for (let i = 0; i < n; i++) {
        const kind = state.wavePlan[state.wavePlanIndex] ?? "swarmer";
        const gate = burst.gates[i % burst.gates.length] ?? spawnGatesFor(state)[0];
        // Elites: every Nth spawn slot (from stage 2) promotes a mid-tier
        // enemy — a focus target with a guaranteed key drop. ELITE HORDE
        // endless runs tighten the cadence from 13 to 7.
        const eliteEvery = endlessModifierFor(state.actIndex)?.eliteEvery ?? 13;
        const elite = state.wavePlanIndex % eliteEvery === 6 % eliteEvery
          && (kind === "brute" || kind === "runner" || kind === "spitter" || kind === "charger")
          && globalStage(state.actIndex, state.arenaIndex) >= 2;
        if (gate) spawnEnemy(state, kind, gate[0] + rng.range(-26, 26), gate[1] + rng.range(-26, 26), elite);
        state.wavePlanIndex++;
      }
      state.nextSpawnTick = state.tick + 90 + spawnIntervalTicks(state) * 2;
    }
    return;
  }
  if (state.wavePlanIndex < state.wavePlan.length) {
    const alive = state.enemies.filter((e) => e.hp > 0).length;
    if (state.tick >= state.nextSpawnTick && alive < aliveCap(state)) {
      const remaining = state.wavePlan.length - state.wavePlanIndex;
      let count = Math.max(1, Math.min(remaining, BURST_MIN + rng.nextInt(BURST_MAX - BURST_MIN + 1), aliveCap(state) - alive));
      let gateCount = Math.min(3, Math.max(2, Math.ceil(count / 4)));
      // SURGE arenas: the opening burst (the only one schedulable inside the
      // first 200 arena ticks — the burst cycle is longer than that) lands
      // twice as hard, from all four sides.
      if (arenaFlavorFor(state.seed, state.actIndex, state.arenaIndex) === "surge" && state.arenaTimeTicks < 200) {
        count = Math.max(1, Math.min(remaining, count * 2, aliveCap(state) - alive));
        gateCount = 4;
      }
      const gates = pickBurstGates(rng, state, gateCount);
      state.pendingBurst = { atTick: state.tick + TELEGRAPH_TICKS, gates, count };
      for (const g of gates) events.push({ type: "SPAWN_TELEGRAPH", x: g[0], y: g[1] });
    }
  } else if (state.enemies.every((e) => e.hp <= 0) && !state.arenaClearedPending) {
    state.arenaClearedPending = true;
    events.push({ type: "ARENA_CLEARED", arenaIndex: state.arenaIndex });
    // Hitless bonus: clearing without a single PLAYER_HURT pays +10 gems.
    // (Lives no longer farm from flawless clears — they are earned from
    // boss kills and bought in the shop, so the mistake budget stays
    // scarce.) FLAWLESS_CLEAR drives the gold banner + chime render-side.
    if (!state.arenaHitTaken) {
      state.shared.gems += 10;
      events.push({ type: "FLAWLESS_CLEAR", arenaIndex: state.arenaIndex });
    }
    // Boss bounty: felling an act boss earns every hero +1 Life (the
    // revive charge in p.shields, capped at 3).
    if (state.arenaIndex === BOSS_ARENA_INDEX) {
      let gained = false;
      for (const p of state.players) if (p.shields < 3) { p.shields += 1; gained = true; }
      if (gained) events.push({ type: "LIFE_EARNED", arenaIndex: state.arenaIndex });
    }
    triggerLootVacuum(state);
  }
}
