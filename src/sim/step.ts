import { Rng } from "./rng.js";
import { assertWorldInvariants } from "./invariants.js";
import { computeFlowField, worldToTile } from "./flowField.js";
import { stepPlayerMovement } from "./movement.js";
import { RIFLE_COOLDOWN_TICKS, spawnProjectile, spawnSwarmer, stepCombat, stepEnemies } from "./combat.js";
import {
  ARENA_HEIGHT, ARENA_WIDTH, emptyInputFrame,
  type InputFrame, type PlayerState, type SimEvent, type WorldState,
} from "./types.js";

export { PLAYER_SPEED } from "./movement.js";

const SPAWN_INTERVAL_TICKS = 75;
const MAX_ACTIVE_SWARMERS = 24;
const GATES: ReadonlyArray<readonly [number, number]> = [
  [60, 60], [ARENA_WIDTH - 60, 60], [60, ARENA_HEIGHT - 60], [ARENA_WIDTH - 60, ARENA_HEIGHT - 60],
  [ARENA_WIDTH / 2, 60], [ARENA_WIDTH / 2, ARENA_HEIGHT - 60],
];

export function createWorld(seed: number, playerCount = 1): WorldState {
  const rng = new Rng(seed);
  const players: PlayerState[] = Array.from({ length: playerCount }, (_, i) => ({
    id: i,
    x: ARENA_WIDTH / 2 + (i - (playerCount - 1) / 2) * 80, y: ARENA_HEIGHT / 2,
    vx: 0, vy: 0, aimX: 1, aimY: 0, hp: 100, maxHp: 100,
    dashCharges: 2, dashCooldownTicks: 0, iframeTicks: 0,
    dashBufferTicks: 0, dashTicks: 0, dashDirX: 1, dashDirY: 0, fireCooldownTicks: 0,
    baseWeaponTier: 1, fates: [], nukes: 1, shields: 0,
    tempWeaponId: null, tempWeaponBattery: 0,
  }));
  const state: WorldState = {
    tick: 0, seed, rngState: rng.state,
    actIndex: 1, arenaIndex: 0, phase: "combat", arenaTimeTicks: 0,
    shared: { gems: 0, keys: 0, score: 0, multiplierTier: 1, multiplierProgress: 0 },
    players, enemies: [], projectiles: [], pickups: [], nextEntityId: 1000,
    flowDistances: [], flowTick: -999,
  };
  state.flowDistances = computeFlowField(players.map((p) => worldToTile(p.x, p.y)));
  state.flowTick = 0;
  assertWorldInvariants(state);
  return state;
}

export function stepWorld(state: WorldState, input: InputFrame = emptyInputFrame(state.tick, state.players.length)): SimEvent[] {
  const events: SimEvent[] = [];
  const rng = Rng.fromState(state.rngState);

  // Flow field at 10 Hz
  if (state.tick - state.flowTick >= 6) {
    state.flowDistances = computeFlowField(state.players.map((p) => worldToTile(p.x, p.y)));
    state.flowTick = state.tick;
  }

  // Movement + dash, then firing
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i]; const inp = input.players[i];
    if (!p || !inp) continue;
    stepPlayerMovement(p, inp, events);
    if (p.fireCooldownTicks > 0) p.fireCooldownTicks--;
    if (inp.fire && p.fireCooldownTicks === 0) { spawnProjectile(state, p); p.fireCooldownTicks = RIFLE_COOLDOWN_TICKS; }
  }

  // Spawner (deterministic via sim RNG)
  if (state.tick > 0 && state.tick % SPAWN_INTERVAL_TICKS === 0 && state.enemies.length < MAX_ACTIVE_SWARMERS) {
    const gate = GATES[rng.nextInt(GATES.length)];
    if (gate) spawnSwarmer(state, gate[0] + rng.range(-30, 30), gate[1] + rng.range(-30, 30));
  }

  stepEnemies(state, events);
  stepCombat(state, events);

  state.rngState = rng.state;
  state.tick++; state.arenaTimeTicks++;
  assertWorldInvariants(state);
  return events;
}

export function hashWorld(state: WorldState): string {
  const s = JSON.stringify(state);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 + c, 0x85ebca6b); }
  return `${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}-${s.length}`;
}
