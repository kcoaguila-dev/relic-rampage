import { Rng } from "./rng.js";
import { assertWorldInvariants } from "./invariants.js";
import { computeFlowField, worldToTile } from "./flowField.js";
import { stepPlayerMovement } from "./movement.js";
import { stepCombat, stepEnemies, stepFiring, stepTraps } from "./combat.js";
import { dropMultiplierTier, handleKillDrops, stepEconomy } from "./economy.js";
import { buildWavePlan, stepWaveDirector } from "./waveDirector.js";
import { stepProgression } from "./progression.js";
import { stepPhantomMarks, stepVanguard } from "./fates.js";
import { loadArenaObstacles, loadArenaRunePads, loadArenaTraps, perimeterObstacles } from "../data/arenas.js";
import {
  ARENA_HEIGHT, ARENA_WIDTH, emptyInputFrame, onRunePad,
  type FateId, type InputFrame, type PlayerState, type SimEvent, type WorldState,
} from "./types.js";

export { PLAYER_SPEED } from "./movement.js";

export const REVIVE_RADIUS = 130;
export const REVIVE_TICKS = 150;

export function createWorld(seed: number, playerCount = 1, startingFates?: readonly (FateId | null | undefined)[]): WorldState {
  const rng = new Rng(seed);
  const players: PlayerState[] = Array.from({ length: playerCount }, (_, i) => ({
    id: i,
    x: ARENA_WIDTH / 2 + (i - (playerCount - 1) / 2) * 80, y: ARENA_HEIGHT / 2,
    vx: 0, vy: 0, aimX: 1, aimY: 0, hp: 100, maxHp: 100,
    dashCharges: 2, dashCooldownTicks: 0, iframeTicks: 0,
    dashBufferTicks: 0, dashTicks: 0, dashDirX: 1, dashDirY: 0, fireCooldownTicks: 0,
    lastDashTick: -9999, hitCounter: 0, droneCooldownTicks: 0, droneFireTicks: 0,
    downed: false, reviveProgressTicks: 0, dashInputPrev: false,
    baseWeaponTier: 1, fates: [], nukes: 1, shields: 0, // Lives (p.shields) are EARNED — boss bounties and the shop; runs start with none (Kazuo's call: meaner)
    tempWeaponId: null, tempWeaponBattery: 0,
  }));
  const state: WorldState = {
    tick: 0, seed, rngState: rng.state,
    actIndex: 1, arenaIndex: 0, phase: "combat", arenaTimeTicks: 0,
    shared: { gems: 0, score: 0, multiplierTier: 1, multiplierProgress: 0, totalGemsCollected: 0, totalKills: 0, damageMul: 1, speedMul: 1, dashCdMul: 1, magnetMul: 1 },
    players, enemies: [], projectiles: [], pickups: [], nextEntityId: 1000,
    flowDistances: [], flowTick: -999,
    obstacles: [...perimeterObstacles(false), ...loadArenaObstacles(0)],
    traps: loadArenaTraps(0),
    runePads: loadArenaRunePads(0),
    pendingBurst: null,
    wavePlan: [], wavePlanIndex: 0, nextSpawnTick: 90, arenaClearedPending: false, arenaHitTaken: false,
    arenaKind: "normal", shopStock: [], shopRerolls: 0, gameOver: false, campaignWon: false, lastCheckpointAct: 0, lastSnapshot: null,
  };
  // Hero starting Fates (visual-upgrade plan): each hero enters the run with
  // their signature Fate. Pure data on the player — same shape grantFate
  // produces, so snapshots, hashes and Fate Temple offers (which exclude
  // owned Fates) all treat it identically. Local modes pass it; the online
  // lockstep world does not (hero picks are not part of the net protocol).
  if (startingFates) {
    players.forEach((p, i) => {
      const f = startingFates[i];
      if (f && !p.fates.includes(f)) p.fates.push(f);
    });
  }
  state.wavePlan = buildWavePlan(rng, state.actIndex, state.arenaIndex);
  state.flowDistances = computeFlowField(players.map((p) => worldToTile(p.x, p.y)), state.obstacles);
  state.flowTick = 0;
  assertWorldInvariants(state);
  return state;
}

export function stepWorld(state: WorldState, input: InputFrame = emptyInputFrame(state.tick, state.players.length)): SimEvent[] {
  const events: SimEvent[] = [];
  if (state.gameOver) return events;
  const rng = Rng.fromState(state.rngState);
  // Modal phases (portal choice, Fate Temple, victory) put a dialog over the
  // arena: the world keeps ticking (lockstep, vacuum, progression), but the
  // player cannot move, fire, dash or nuke behind the dialog, and enemies /
  // projectiles freeze too — otherwise the run keeps taking damage while the
  // player is reading. bonus_vault and loot_vacuum stay fully playable.
  const modalPhase = state.phase === "shop" || state.phase === "victory";
  // Frozen input preserves each player's current aim (emptyPlayerInput aims
  // (1,0), which would snap every weapon to the right behind the dialog).
  const liveInput: InputFrame = modalPhase
    ? { tick: state.tick, players: state.players.map((p) => ({ moveX: 0, moveY: 0, aimX: p.aimX, aimY: p.aimY, fire: false, dash: false, nuke: false, interact: false })) }
    : input;

  // Flow field at 10 Hz
  if (state.tick - state.flowTick >= 6) {
    const alive = state.players.filter((p) => !p.downed);
    state.flowDistances = computeFlowField((alive.length > 0 ? alive : state.players).map((p) => worldToTile(p.x, p.y)), state.obstacles);
    state.flowTick = state.tick;
  }

  // Movement + dash
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i]; const inp = liveInput.players[i];
    if (!p || !inp) continue;
    stepPlayerMovement(p, inp, events, state.obstacles, state.tick, state.shared.speedMul, state.shared.dashCdMul, onRunePad(state, p.x, p.y));
  }
  // Phantom Blast marking runs on post-move positions (dash-through = overlap while dashing).
  stepPhantomMarks(state);
  stepFiring(state, liveInput, rng, events);

  // Nukes: instanced per player, shared consequences. Screen-clear, 999 damage.
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i]; const inp = liveInput.players[i];
    if (!p || !inp || !inp.nuke || p.nukes <= 0 || state.enemies.length === 0) continue;
    p.nukes--;
    events.push({ type: "NUKE_TRIGGERED", playerId: p.id });
    for (const e of state.enemies) {
      if (e.hp > 0) { e.hp = 0; state.shared.score += (e.elite ? 500 : 100) * state.shared.multiplierTier; events.push({ type: "ENEMY_KILLED", enemyId: e.id, x: e.x, y: e.y, elite: e.elite }); }
    }
  }

  stepWaveDirector(state, rng, events);

  if (!modalPhase) {
    const eventsBeforeCombat = events.length;
    stepEnemies(state, events);
    stepVanguard(state, events);
    stepTraps(state, events);
    // Taking damage drops the multiplier exactly 1 tier per hurt (never a wipe)
    for (let i = eventsBeforeCombat; i < events.length; i++) {
      if (events[i]?.type === "PLAYER_HURT") dropMultiplierTier(state, events);
    }
    stepCombat(state, events, rng);
  }
  // Drops from every kill this tick (bullets + nukes)
  for (const ev of events) {
    if (ev.type === "ENEMY_KILLED") handleKillDrops(state, ev.x, ev.y, (n) => rng.nextInt(n), (a, b) => rng.range(a, b), ev.elite);
  }
  // Hitless tracker: ANY hurt this tick (projectile, contact, trap, boss)
  // voids the arena's flawless bonus. Scanned once here so every present
  // and future damage source counts, exactly as the brief specifies.
  for (const ev of events) if (ev.type === "PLAYER_HURT") state.arenaHitTaken = true;
  stepEconomy(state, events);
  stepProgression(state, rng, events);
  // Downed & revive rings (co-op): a downed player is revived by a teammate standing close.
  // Radius/time were 90px/180t — browser playtesters repeatedly failed to revive at
  // ~100px eyeballed distances, so both are more forgiving now.
  for (const p of state.players) {
    if (p.hp <= 0 && !p.downed) {
      // Aegis shield charge: blocks one death (the shop's promise — charges
      // were previously granted but never consumed anywhere). One charge
      // restores half HP with a brief grace window instead of downing.
      if (p.shields > 0) {
        p.shields--; p.hp = Math.ceil(p.maxHp / 2); p.iframeTicks = Math.max(p.iframeTicks, 90);
        events.push({ type: "SHIELD_SAVED", playerId: p.id });
      } else { p.downed = true; p.reviveProgressTicks = 0; events.push({ type: "PLAYER_DOWNED", playerId: p.id }); }
    }
  }
  for (const p of state.players) {
    if (!p.downed) continue;
    const helper = state.players.some((o) => o.id !== p.id && !o.downed && Math.hypot(o.x - p.x, o.y - p.y) <= REVIVE_RADIUS);
    if (helper) {
      p.reviveProgressTicks++;
      if (p.reviveProgressTicks >= REVIVE_TICKS) { p.downed = false; p.hp = 50; p.reviveProgressTicks = 0; p.iframeTicks = 60; events.push({ type: "PLAYER_REVIVED", playerId: p.id }); }
    } else if (p.reviveProgressTicks > 0 && state.tick % 2 === 0) p.reviveProgressTicks = Math.max(0, p.reviveProgressTicks - 1);
  }
  // Game over only when the whole squad is down
  if (!state.gameOver && state.players.length > 0 && state.players.every((p) => p.downed)) {
    state.gameOver = true;
    for (const p of state.players) events.push({ type: "PLAYER_DIED", playerId: p.id });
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
