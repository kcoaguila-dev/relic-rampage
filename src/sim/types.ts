import type { RngState } from "./rng.js";

export const FIXED_DT = 1 / 60;
export const PLAYER_RADIUS = 20;
export const PROJECTILE_RADIUS = 5;
export const ARENA_WIDTH = 1920;
export const ARENA_HEIGHT = 1080;
export const TILE_SIZE = 48;

export type FateId = "ricochet" | "phase" | "chain" | "greed" | "vanguard" | "detonation";

export interface PlayerInput {
  moveX: number; moveY: number; aimX: number; aimY: number;
  fire: boolean; dash: boolean; nuke: boolean; interact: boolean;
}
export interface InputFrame { tick: number; players: PlayerInput[]; }

export const emptyPlayerInput = (): PlayerInput => ({
  moveX: 0, moveY: 0, aimX: 1, aimY: 0, fire: false, dash: false, nuke: false, interact: false,
});
export const emptyInputFrame = (tick: number, playerCount: number): InputFrame => ({
  tick, players: Array.from({ length: playerCount }, () => emptyPlayerInput()),
});

export interface PlayerState {
  id: number; x: number; y: number; vx: number; vy: number;
  aimX: number; aimY: number; hp: number; maxHp: number;
  dashCharges: number; dashCooldownTicks: number; iframeTicks: number;
  dashBufferTicks: number; dashTicks: number; dashDirX: number; dashDirY: number;
  fireCooldownTicks: number;
  lastDashTick: number; hitCounter: number; droneCooldownTicks: number; droneFireTicks: number;
  downed: boolean; reviveProgressTicks: number; dashInputPrev: boolean;
  baseWeaponTier: number; fates: FateId[]; nukes: number; shields: number;
  tempWeaponId: string | null; tempWeaponBattery: number;
}
export interface EnemyState {
  id: number; kind: string; x: number; y: number; vx: number; vy: number; hp: number; maxHp: number; hitFlashTicks: number;
  attackCooldownTicks: number;
  radius: number; speed: number; contactDamage: number;
  shieldHp: number; maxShieldHp: number; shootCooldownTicks: number; spawnCooldownTicks: number;
  markedTicks: number;
  /** Elite variant: bigger, tougher, worth 5x score and a guaranteed key. */
  elite: boolean;
  /** Charger behaviour state (telegraphed dash). */
  dashTicks: number; windupTicks: number;
  /** Phantom Blast (Phase + Detonation duo): ticks left on a dash-through
   *  mark; the enemy detonates when the mark expires OR when it dies.
   *  phantomMarkBy = marking player id, -1 = unmarked. */
  phantomMarkTicks: number; phantomMarkBy: number;
  /** Boss enrage latch: set the first tick the boss is below 50% HP
   *  (BOSS_ENRAGE fires once); fury cadence keys off this, not raw HP. */
  enrageAnnounced: boolean;
}
export interface CoverState { x: number; y: number; w: number; h: number; destructible: boolean; hp: number; maxHp: number; /** Explosive relic urn: detonates in a 130px AoE when destroyed. */ explosive?: boolean; }

/** Deterministic floor trap (arena gimmick): cycles idle -> telegraphed
 *  warning -> active burst purely from the world tick + its offset, so it
 *  needs no per-tick state and replays/snapshots for free. */
export interface TrapState { x: number; y: number; w: number; h: number; offset: number; }
export const TRAP_IDLE_TICKS = 120;
export const TRAP_WARN_TICKS = 45;
export const TRAP_ACTIVE_TICKS = 20;
export const TRAP_PERIOD_TICKS = TRAP_IDLE_TICKS + TRAP_WARN_TICKS + TRAP_ACTIVE_TICKS; // 185
export type TrapPhase = "idle" | "warn" | "active";
export function trapPhaseAt(trap: TrapState, tick: number): TrapPhase {
  const t = (((tick + trap.offset) % TRAP_PERIOD_TICKS) + TRAP_PERIOD_TICKS) % TRAP_PERIOD_TICKS;
  if (t < TRAP_IDLE_TICKS) return "idle";
  if (t < TRAP_IDLE_TICKS + TRAP_WARN_TICKS) return "warn";
  return "active";
}
/** A consecrated rune pad (arena dressing with a real buff): standing
 *  inside grants +25% fire rate and +35% dash recharge speed. Pure data —
 *  layouts declare pads, loadArena copies them into the world. */
export interface RunePad { x: number; y: number; radius: number; }
export function onRunePad(state: WorldState, x: number, y: number): boolean {
  return state.runePads.some((pad) => Math.hypot(x - pad.x, y - pad.y) <= pad.radius);
}
/** A telegraphed enemy burst: gates announced 30 ticks before the spawn. */
export interface PendingBurst { atTick: number; gates: Array<[number, number]>; count: number; }
export interface ProjectileState {
  id: number; ownerId: number; friendly: boolean; x: number; y: number; vx: number; vy: number; damage: number; lifeTicks: number;
  pierce: boolean; hitEnemyIds: number[]; bouncesLeft: number;
}
export interface PickupState { id: number; kind: "gem" | "weapon" | "nuke" | "heart"; x: number; y: number; value: number; weaponId: string | null; }

/** One shop slot. `fateId` is present only on fate items. Locked items keep
 *  their price and survive rerolls AND shop visits (Brotato's lock rule). */
export interface ShopItem { itemId: string; price: number; fateId?: FateId; sold: boolean; locked: boolean; }

export interface SharedEconomy {
  gems: number; score: number; multiplierTier: number; multiplierProgress: number; totalGemsCollected: number; totalKills: number;
  /** Team-wide shop upgrades (the shop replaced the Fate Temple + keys):
   *  multiplicative run modifiers, all starting at 1. */
  damageMul: number; speedMul: number; dashCdMul: number; magnetMul: number;
}

/** Campaign shape: 8 arenas per act (0..6 normal + 7 boss), 3 acts, then
 *  Endless. Lives here (the shared root) so sim, UI and data agree. */
export const ARENAS_PER_ACT = 8;
export const BOSS_ARENA_INDEX = ARENAS_PER_ACT - 1;

export interface WorldState {
  tick: number; seed: number; rngState: RngState;
  actIndex: number; arenaIndex: number;
  phase: "combat" | "loot_vacuum" | "shop" | "bonus_vault" | "victory";
  arenaTimeTicks: number;
  shared: SharedEconomy;
  players: PlayerState[]; enemies: EnemyState[]; projectiles: ProjectileState[]; pickups: PickupState[];
  nextEntityId: number;
  flowDistances: number[]; flowTick: number;
  obstacles: CoverState[];
  traps: TrapState[];
  runePads: RunePad[];
  pendingBurst: PendingBurst | null;
  wavePlan: string[]; wavePlanIndex: number; nextSpawnTick: number; arenaClearedPending: boolean;
  /** Hitless-run tracker: set by any PLAYER_HURT this arena, reset by
   *  loadArena. A clear with this still false pays the FLAWLESS_CLEAR bonus. */
  arenaHitTaken: boolean;
  arenaKind: "normal" | "boss";
  /** Between-arena shop stock (4 slots) + rerolls used this visit. */
  shopStock: ShopItem[]; shopRerolls: number;
  gameOver: boolean;
  /** True once Act 3 (the final campaign act) has been completed. The run is
   *  WON at that point; Endless Overdrive afterwards is bonus play. */
  campaignWon: boolean;
  lastCheckpointAct: number;
  lastSnapshot: RunSnapshot | null;
}

export type SimEvent =
  | { type: "HIT_ENEMY"; enemyId: number; damage: number }
  | { type: "CHAIN_ARC"; fromX: number; fromY: number; toX: number; toY: number }
  | { type: "ENEMY_KILLED"; enemyId: number; x: number; y: number; elite: boolean }
  | { type: "PLAYER_DASH"; playerId: number }
  | { type: "PLAYER_HURT"; playerId: number }
  | { type: "NUKE_TRIGGERED"; playerId: number }
  | { type: "GEM_COLLECTED"; value: number }
  | { type: "HEART_COLLECTED"; playerId: number; amount: number }
  | { type: "MULTIPLIER_UP"; tier: number }
  | { type: "MULTIPLIER_DOWN"; tier: number }
  | { type: "ARENA_CLEARED"; arenaIndex: number }
  | { type: "TEMP_WEAPON_PICKED"; playerId: number; weaponId: string }
  | { type: "TEMP_WEAPON_EXPIRED"; playerId: number; weaponId: string }
  | { type: "BASE_TIER_UP"; playerId: number; tier: number }
  | { type: "NUKE_PICKED"; playerId: number }
  | { type: "SHOP_PURCHASE"; itemId: string }
  | { type: "BOSS_SPAWNED"; actIndex: number }
  | { type: "BOSS_ENRAGE"; actIndex: number }
  | { type: "FLAWLESS_CLEAR"; arenaIndex: number }
  | { type: "LIFE_EARNED"; arenaIndex: number }
  | { type: "SHIELD_SAVED"; playerId: number }
  | { type: "ACT_COMPLETED"; actIndex: number }
  | { type: "FATE_CHOSEN"; playerId: number; fate: FateId }
  | { type: "PORTAL_OPEN"; arenaIndex: number }
  | { type: "PLAYER_DOWNED"; playerId: number }
  | { type: "PLAYER_REVIVED"; playerId: number }
  | { type: "CHECKPOINT_SAVED"; actIndex: number }
  | { type: "VAULT_ENTERED" }
  | { type: "BARREL_EXPLODED"; x: number; y: number }
  | { type: "CRATE_SMASHED"; x: number; y: number }
  | { type: "SPAWN_TELEGRAPH"; x: number; y: number }
  | { type: "PLAYER_DIED"; playerId: number };

export interface RunSnapshot {
  schemaVersion: 1;
  seed: number;
  tick: number; // tick the checkpointed act starts at — required for byte-identical replay (Phase 5 gate)
  nextEntityId: number; // entity id counter at the checkpoint — future spawns must reuse the same ids
  rngState: RngState;
  actIndex: number; arenaIndex: number;
  sharedEconomy: SharedEconomy;
  players: Array<{ id: number; baseWeaponTier: number; fates: FateId[]; nukes: number; shields: number }>;
  /** Optional so pre-victory saves still validate (and sit outside the
   *  checksum's canonical form, so old envelopes keep verifying). The
   *  `| undefined` matches the Zod schema's inferred shape. */
  campaignWon?: boolean | undefined;
}
