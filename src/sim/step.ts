import { Rng } from "./rng.js";
import { assertWorldInvariants } from "./invariants.js";
import {
  ARENA_HEIGHT, ARENA_WIDTH, FIXED_DT, emptyInputFrame,
  type InputFrame, type PlayerState, type SimEvent, type WorldState,
} from "./types.js";

export const PLAYER_SPEED = 340;
const PLAYER_RADIUS = 20;

export function createWorld(seed: number, playerCount = 1): WorldState {
  const rng = new Rng(seed);
  const players: PlayerState[] = Array.from({ length: playerCount }, (_, i) => ({
    id: i,
    x: ARENA_WIDTH / 2 + (i - (playerCount - 1) / 2) * 80, y: ARENA_HEIGHT / 2,
    vx: 0, vy: 0, aimX: 1, aimY: 0, hp: 100, maxHp: 100,
    dashCharges: 2, dashCooldownTicks: 0, iframeTicks: 0,
    baseWeaponTier: 1, fates: [], nukes: 1, shields: 0,
    tempWeaponId: null, tempWeaponBattery: 0,
  }));
  const state: WorldState = {
    tick: 0, seed, rngState: rng.state,
    actIndex: 1, arenaIndex: 0, phase: "combat", arenaTimeTicks: 0,
    shared: { gems: 0, keys: 0, score: 0, multiplierTier: 1, multiplierProgress: 0 },
    players, enemies: [], projectiles: [], pickups: [], nextEntityId: 1000,
  };
  assertWorldInvariants(state);
  return state;
}

/** Phase 0 stub tick: deterministic movement + dash-charge timers only.
 *  Combat, dash i-frames, waves etc. land in Phase 1+ per PLAN.md. */
export function stepWorld(state: WorldState, input: InputFrame = emptyInputFrame(state.tick, state.players.length)): SimEvent[] {
  const events: SimEvent[] = [];
  const rng = Rng.fromState(state.rngState);
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i]; const inp = input.players[i];
    if (!p || !inp) continue;
    const len = Math.hypot(inp.moveX, inp.moveY);
    const nx = len > 1 ? inp.moveX / len : inp.moveX;
    const ny = len > 1 ? inp.moveY / len : inp.moveY;
    p.vx = nx * PLAYER_SPEED; p.vy = ny * PLAYER_SPEED;
    p.x += p.vx * FIXED_DT; p.y += p.vy * FIXED_DT;
    p.x = Math.min(ARENA_WIDTH - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.x));
    p.y = Math.min(ARENA_HEIGHT - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.y));
    const aimLen = Math.hypot(inp.aimX, inp.aimY);
    if (aimLen > 0.0001) { p.aimX = inp.aimX / aimLen; p.aimY = inp.aimY / aimLen; }
    if (p.iframeTicks > 0) p.iframeTicks--;
    if (p.dashCharges < 2) {
      p.dashCooldownTicks++;
      if (p.dashCooldownTicks >= 132) { p.dashCharges++; p.dashCooldownTicks = 0; } // 2.2s @60Hz
    }
  }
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
