import { ARENA_HEIGHT, ARENA_WIDTH, type SimEvent, type WorldState } from "./types.js";
import { ENEMIES } from "../data/enemies.js";
import { spawnEnemy } from "./combat.js";
import { triggerLootVacuum } from "./economy.js";
import type { Rng } from "./rng.js";

export const MAX_ENEMY_PROJECTILES = 32;
export function maxActiveEnemies(actIndex: number): number { return 120 + actIndex * 40; }
export function waveBudget(actIndex: number, arenaIndex: number): number {
  return 25 + (actIndex - 1) * 45 + arenaIndex * 12;
}
export const ENRAGE_START_TICKS = 90 * 60;
export const ENRAGE_STEP_TICKS = 15 * 60;
/** Soft pressure: +15% enemy speed per 15s after 90s in one arena. No hard kill timer. */
export function enrageSpeedMultiplier(state: WorldState): number {
  if (state.arenaTimeTicks < ENRAGE_START_TICKS) return 1;
  const steps = Math.floor((state.arenaTimeTicks - ENRAGE_START_TICKS) / ENRAGE_STEP_TICKS);
  return 1 + 0.15 * steps;
}

/** Global stage number (0-based) across acts, for onboarding gating. */
export function globalStage(actIndex: number, arenaIndex: number): number { return (actIndex - 1) * 6 + arenaIndex; }

/** Spend the token budget deterministically. Enemy types are INTRODUCED one at a time
 *  (genre norm: Brotato/VS start with 1-2 types): spitters from stage 1, brutes from
 *  stage 2, totems from stage 3. Totems capped at 2 per arena. */
export function buildWavePlan(rng: Rng, actIndex: number, arenaIndex: number): string[] {
  let budget = waveBudget(actIndex, arenaIndex);
  const plan: string[] = [];
  let totems = 0;
  const g = globalStage(actIndex, arenaIndex);
  const weights: Array<[string, number]> = [
    ["swarmer", 46],
    ["runner", g === 0 ? 12 : 26],
    ["spitter", g >= 1 ? (actIndex >= 2 ? 14 : 10) : 0],
    ["splitter", g >= 2 ? 8 : 0],
    ["brute", g >= 2 ? 9 : 0],
    ["totem", g >= 3 ? 5 : 0],
  ];
  while (budget > 0) {
    const total = weights.reduce((s, [, wt]) => s + wt, 0);
    let roll = rng.nextInt(total); let picked = "swarmer";
    for (const [id, wt] of weights) { if (roll < wt) { picked = id; break; } roll -= wt; }
    const cost = ENEMIES[picked]?.cost ?? 1;
    if (cost > budget || (picked === "totem" && totems >= 2)) { picked = "swarmer"; }
    const finalCost = ENEMIES[picked]?.cost ?? 1;
    if (finalCost > budget) break;
    if (picked === "totem") totems++;
    plan.push(picked); budget -= finalCost;
  }
  return plan;
}

const GATES: ReadonlyArray<readonly [number, number]> = [
  [60, 60], [ARENA_WIDTH - 60, 60], [60, ARENA_HEIGHT - 60], [ARENA_WIDTH - 60, ARENA_HEIGHT - 60],
  [ARENA_WIDTH / 2, 60], [ARENA_WIDTH / 2, ARENA_HEIGHT - 60], [60, ARENA_HEIGHT / 2], [ARENA_WIDTH - 60, ARENA_HEIGHT / 2],
];
export const SPAWN_INTERVAL_TICKS = 40;
/** Spawn pacing ramps WITHIN an arena: ~0.93s apart at the start, ~0.43s at the end. */
export function spawnIntervalTicks(state: WorldState): number {
  const progress = state.wavePlan.length > 0 ? state.wavePlanIndex / state.wavePlan.length : 1;
  return Math.round(56 - 30 * Math.min(1, progress));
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
  const scored = GATES.map((g) => {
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
        const gate = burst.gates[i % burst.gates.length] ?? GATES[0];
        // Elites: every 13th spawn slot (from stage 2) promotes a mid-tier
        // enemy — a focus target with a guaranteed key drop.
        const elite = state.wavePlanIndex % 13 === 6
          && (kind === "brute" || kind === "runner" || kind === "spitter")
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
      const count = Math.max(1, Math.min(remaining, BURST_MIN + rng.nextInt(BURST_MAX - BURST_MIN + 1), aliveCap(state) - alive));
      const gates = pickBurstGates(rng, state, Math.min(3, Math.max(2, Math.ceil(count / 4))));
      state.pendingBurst = { atTick: state.tick + TELEGRAPH_TICKS, gates, count };
      for (const g of gates) events.push({ type: "SPAWN_TELEGRAPH", x: g[0], y: g[1] });
    }
  } else if (state.enemies.every((e) => e.hp <= 0) && !state.arenaClearedPending) {
    state.arenaClearedPending = true;
    events.push({ type: "ARENA_CLEARED", arenaIndex: state.arenaIndex });
    triggerLootVacuum(state);
  }
}
