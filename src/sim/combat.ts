import { ARENA_HEIGHT, ARENA_WIDTH, FIXED_DT, type EnemyState, type InputFrame, type PlayerState, type SimEvent, type TrapState, type WorldState, PLAYER_RADIUS, PROJECTILE_RADIUS, onRunePad, trapPhaseAt } from "./types.js";
import { SpatialHash, type HashEntity } from "./spatialHash.js";
import { flowDirection, resolveObstacleCollision } from "./flowField.js";
import { baseWeaponStats, TEMP_WEAPONS, type WeaponStats } from "../data/weapons.js";
import { ENEMIES } from "../data/enemies.js";
import { MAX_ENEMY_PROJECTILES, enrageSpeedMultiplier } from "./waveDirector.js";
import { dropPickup } from "./economy.js";
import type { Rng } from "./rng.js";

export const RIFLE_DAMAGE = 10;
export const RIFLE_COOLDOWN_TICKS = 7;
export const BULLET_SPEED = 950;
export const BULLET_LIFE_TICKS = 70;
export const MAX_PROJECTILES = 640;
export const SWARMER_HP = 30;
export const SWARMER_SPEED = 145;
export const SWARMER_RADIUS = 16;
export const CONTACT_DAMAGE = 10;
export const SPIT_DAMAGE = 11;
export const SPIT_SPEED = 420;
export const SPIT_COOLDOWN_TICKS = 150;
export const SPIT_RANGE = 580;
export const TOTEM_SPAWN_TICKS = 180;
/** Shared attack wind-up (0.4s): charger dash, spitter shot and hexer cast
 *  all telegraph for exactly this long before they land. */
export const WINDUP_TICKS = 24;

export function clampEnemyToArena(e: EnemyState): void {
  e.x = Math.min(ARENA_WIDTH - e.radius, Math.max(e.radius, e.x));
  e.y = Math.min(ARENA_HEIGHT - e.radius, Math.max(e.radius, e.y));
}

// ---------------- spawning ----------------
/** Enemy HP scaling by campaign position. Base HP used to be flat for
 *  the whole run while the shop compounded player damage — Acts 2–3
 *  were out-scaled into a victory lap. Now: +35% per act after the
 *  first and +5% per arena, and Endless acts keep climbing (+50% per
 *  act past Act 3 on top of the Act-3 level). */
export function actHpMul(actIndex: number, arenaIndex: number): number {
  const arena = 0.05 * arenaIndex;
  if (actIndex <= 3) return 1 + 0.35 * (actIndex - 1) + arena;
  return 1.7 + 0.5 * (actIndex - 3) + arena;
}

export function spawnEnemy(state: WorldState, kind: string, x: number, y: number, elite = false): EnemyState {
  const def = ENEMIES[kind] ?? ENEMIES["swarmer"];
  if (!def) throw new Error("enemy table empty");
  const hpMul = (elite ? 3 : 1) * actHpMul(state.actIndex, state.arenaIndex);
  const e: EnemyState = {
    id: state.nextEntityId++, kind: def.id, x, y, vx: 0, vy: 0,
    hp: Math.round(def.hp * hpMul), maxHp: Math.round(def.hp * hpMul), hitFlashTicks: 0, attackCooldownTicks: 0,
    radius: Math.round(def.radius * (elite ? 1.35 : 1)), speed: def.speed * (elite ? 0.92 : 1), contactDamage: Math.round(def.contactDamage * (elite ? 1.5 : 1)),
    shieldHp: Math.round(def.shieldHp * hpMul), maxShieldHp: Math.round(def.shieldHp * hpMul),
    shootCooldownTicks: SPIT_COOLDOWN_TICKS, spawnCooldownTicks: TOTEM_SPAWN_TICKS,
    markedTicks: 0,
    elite,
    dashTicks: 0, windupTicks: 0,
    phantomMarkTicks: 0, phantomMarkBy: -1,
    enrageAnnounced: false,
  };
  // Chargers must not inherit the spitter's 150t opening cooldown: by the
  // time it expired they would already be inside the dash's minimum range
  // and could never wind up. Their dash cycle starts ready.
  if (def.id === "charger") e.shootCooldownTicks = 0;
  state.enemies.push(e); return e;
}
export function spawnSwarmer(state: WorldState, x: number, y: number): EnemyState { return spawnEnemy(state, "swarmer", x, y); }

// ---------------- firing (player) ----------------
export function spawnProjectile(state: WorldState, owner: PlayerState, stats: WeaponStats = baseWeaponStats(owner.baseWeaponTier), angleOffset = 0): void {
  let slot = state.projectiles.find((pr) => pr.lifeTicks <= 0);
  if (!slot) {
    if (state.projectiles.length >= MAX_PROJECTILES) return;
    slot = { id: 0, ownerId: owner.id, friendly: true, x: 0, y: 0, vx: 0, vy: 0, damage: 0, lifeTicks: 0, pierce: false, hitEnemyIds: [], bouncesLeft: 0 };
    state.projectiles.push(slot);
  }
  const cos = Math.cos(angleOffset), sin = Math.sin(angleOffset);
  const ax = owner.aimX * cos - owner.aimY * sin, ay = owner.aimX * sin + owner.aimY * cos;
  slot.id = state.nextEntityId++; slot.ownerId = owner.id; slot.friendly = true;
  slot.x = owner.x + ax * 26; slot.y = owner.y + ay * 26;
  slot.vx = ax * stats.bulletSpeed; slot.vy = ay * stats.bulletSpeed;
  slot.damage = stats.damage * state.shared.damageMul; slot.lifeTicks = stats.bulletLifeTicks;
  slot.pierce = stats.pierce; slot.hitEnemyIds = [];
  slot.bouncesLeft = owner.fates.includes("ricochet") ? 1 : 0;
}

export function stepFiring(state: WorldState, input: InputFrame, rng: Rng, events: SimEvent[]): void {
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i]; const inp = input.players[i];
    if (!p || !inp || p.downed) continue;
    // Consecrated rune pad: +25% fire rate while standing on one (the
    // cooldown drains 1.25x — fractional ticks are already the norm here,
    // cf. the temp-weapon battery).
    if (p.fireCooldownTicks > 0) p.fireCooldownTicks = Math.max(0, p.fireCooldownTicks - (onRunePad(state, p.x, p.y) ? 1.25 : 1));
    if (p.tempWeaponId && p.tempWeaponBattery > 0) {
      p.tempWeaponBattery = Math.max(0, p.tempWeaponBattery - 0.35 / 60);
      if (p.tempWeaponBattery === 0) expireTempWeapon(p, events);
    }
    if (!inp.fire || p.fireCooldownTicks !== 0) continue;
    const temp = p.tempWeaponId ? TEMP_WEAPONS[p.tempWeaponId] : undefined;
    if (p.tempWeaponId && (!temp || p.tempWeaponBattery <= 0)) expireTempWeapon(p, events);
    const activeTemp = p.tempWeaponId ? TEMP_WEAPONS[p.tempWeaponId] : undefined;
    const stats: WeaponStats = activeTemp ?? baseWeaponStats(p.baseWeaponTier);
    for (let pellet = 0; pellet < stats.pellets; pellet++) {
      const offset = stats.spread > 0 ? rng.range(-stats.spread, stats.spread) : 0;
      spawnProjectile(state, p, stats, offset);
    }
    p.fireCooldownTicks = stats.cooldownTicks;
    if (activeTemp) {
      p.tempWeaponBattery = Math.max(0, p.tempWeaponBattery - activeTemp.batteryPerShot);
      if (p.tempWeaponBattery === 0) expireTempWeapon(p, events);
    }
  }
}

export function grantTempWeapon(state: WorldState, playerId: number, weaponId: string, events: SimEvent[]): boolean {
  const def = TEMP_WEAPONS[weaponId]; const p = state.players[playerId];
  if (!def || !p) return false;
  p.tempWeaponId = weaponId; p.tempWeaponBattery = Math.round(def.batteryMax * (p.fates.includes("greed") ? 1.4 : 1));
  events.push({ type: "TEMP_WEAPON_PICKED", playerId: p.id, weaponId });
  return true;
}
function expireTempWeapon(p: PlayerState, events: SimEvent[]): void {
  if (!p.tempWeaponId) return;
  const id = p.tempWeaponId; p.tempWeaponId = null; p.tempWeaponBattery = 0;
  events.push({ type: "TEMP_WEAPON_EXPIRED", playerId: p.id, weaponId: id });
}

// ---------------- fate-aware damage ----------------
export function hasFate(state: WorldState, playerId: number, fate: string): boolean {
  return state.players[playerId]?.fates.includes(fate as never) ?? false;
}

function damageEnemy(state: WorldState, events: SimEvent[], e: EnemyState, dmg: number, owner: PlayerState | undefined): void {
  if (e.hp <= 0) return;
  let rest = dmg;
  if (e.shieldHp > 0) { const absorbed = Math.min(e.shieldHp, rest); e.shieldHp -= absorbed; rest -= absorbed; }
  e.hp -= rest; e.hitFlashTicks = 4;
  // Every damage source reports its hit (fates, barrels, traps, vanguard):
  // damage numbers + hit blips used to only exist for direct bullet hits.
  events.push({ type: "HIT_ENEMY", enemyId: e.id, damage: dmg });
  if (e.hp <= 0) handleKill(state, events, e, owner);
}

function handleKill(state: WorldState, events: SimEvent[], e: EnemyState, owner: PlayerState | undefined): void {
  state.shared.score += (e.elite ? 500 : 100) * state.shared.multiplierTier;
  events.push({ type: "ENEMY_KILLED", enemyId: e.id, x: e.x, y: e.y, elite: e.elite });
  // Splitters burst into two minis — kill one problem, get two smaller ones.
  if (e.kind === "splitter") {
    spawnEnemy(state, "mini", e.x - 16, e.y, false);
    spawnEnemy(state, "mini", e.x + 16, e.y, false);
  }
  if (!owner) return;
  // Fate of Phase: kill during / within 1s of a dash -> 50% recharge refund + shockwave
  if (owner.fates.includes("phase") && state.tick - owner.lastDashTick <= 60) {
    if (owner.dashCharges < 2) owner.dashCooldownTicks = Math.min(132, owner.dashCooldownTicks + 66);
    for (const other of [...state.enemies]) {
      if (other.id !== e.id && other.hp > 0 && Math.hypot(other.x - e.x, other.y - e.y) <= 100) damageEnemy(state, events, other, 15, owner);
    }
  }
  // Fate of Detonation: marked enemies explode on death
  if (owner.fates.includes("detonation") && e.markedTicks > 0) {
    for (const other of [...state.enemies]) {
      if (other.id !== e.id && other.hp > 0 && Math.hypot(other.x - e.x, other.y - e.y) <= 110) damageEnemy(state, events, other, 25, owner);
    }
  }
  // Phantom Blast (Phase + Detonation): a dash-through mark detonates on
  // death as well as on expiry (the expiry path lives in stepEnemies).
  if (e.phantomMarkTicks > 0 && e.phantomMarkBy >= 0) detonatePhantom(state, events, e);
}

export const PHANTOM_BLAST_DAMAGE = 25;
export const PHANTOM_BLAST_RADIUS = 110;
/** Detonate one enemy's Phantom Blast mark: Detonation's numbers (25 dmg,
 *  110px) dealt to every OTHER living enemy in radius, credited to the
 *  marking player. Consumes the mark first so chains cannot re-fire it. */
export function detonatePhantom(state: WorldState, events: SimEvent[], e: EnemyState): void {
  const owner = state.players[e.phantomMarkBy];
  e.phantomMarkTicks = 0; e.phantomMarkBy = -1;
  for (const other of [...state.enemies]) {
    if (other.id !== e.id && other.hp > 0 && Math.hypot(other.x - e.x, other.y - e.y) <= PHANTOM_BLAST_RADIUS) {
      damageEnemy(state, events, other, PHANTOM_BLAST_DAMAGE, owner);
    }
  }
}

// ---------------- arena gimmicks: explosive urns + floor traps ----------------
export const BARREL_RADIUS = 130;
export const BARREL_DAMAGE = 60;
export const TRAP_ENEMY_DPS_TICK = 2;
export const TRAP_PLAYER_DAMAGE = 10;

/** An explosive relic urn detonates: 130px AoE against enemies (the urn is
 *  a weapon the player aims at the horde, so it never hurts players), plus
 *  a BARREL_EXPLODED event for camera trauma / scorch decals / audio. */
export function detonateBarrel(state: WorldState, events: SimEvent[], x: number, y: number, owner: PlayerState | undefined): void {
  events.push({ type: "BARREL_EXPLODED", x, y });
  for (const e of [...state.enemies]) {
    if (e.hp > 0 && Math.hypot(e.x - x, e.y - y) <= BARREL_RADIUS + e.radius) damageEnemy(state, events, e, BARREL_DAMAGE, owner);
  }
}

function circleHitsTrap(x: number, y: number, r: number, t: TrapState): boolean {
  const cx = Math.min(t.x + t.w, Math.max(t.x, x));
  const cy = Math.min(t.y + t.h, Math.max(t.y, y));
  return Math.hypot(x - cx, y - cy) <= r;
}

/** Floor traps: only the ACTIVE window (20 ticks per 185-tick cycle) bites.
 *  Enemies standing on the plate burn steadily; players take one hit per
 *  activation window — dash i-frames (iframeTicks) make Phase Dash a clean
 *  pass, exactly like enemy projectiles. */
export function stepTraps(state: WorldState, events: SimEvent[]): void {
  for (const trap of state.traps) {
    if (trapPhaseAt(trap, state.tick) !== "active") continue;
    for (const e of [...state.enemies]) {
      if (e.hp > 0 && circleHitsTrap(e.x, e.y, e.radius, trap)) damageEnemy(state, events, e, TRAP_ENEMY_DPS_TICK, undefined);
    }
    for (const p of state.players) {
      if (p.downed || p.iframeTicks > 0) continue;
      if (circleHitsTrap(p.x, p.y, PLAYER_RADIUS, trap)) {
        p.hp = Math.max(0, p.hp - TRAP_PLAYER_DAMAGE);
        p.iframeTicks = Math.max(p.iframeTicks, 30);
        events.push({ type: "PLAYER_HURT", playerId: p.id });
      }
    }
  }
}

// ---------------- projectiles ----------------
function pointHitsCover(state: WorldState, x: number, y: number): number {
  for (let i = 0; i < state.obstacles.length; i++) {
    const o = state.obstacles[i]; if (!o) continue;
    if (x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h) return i;
  }
  return -1;
}

// Per-world scratch (spatial hash + query buffer), held in a WeakMap so it is never
// serialized into snapshots and never shared between distinct WorldState instances,
// even when worlds are stepped interleaved. Reused across ticks to avoid per-tick allocation.
interface CombatScratch { hash: SpatialHash; scratch: HashEntity[] }
const scratchByWorld = new WeakMap<WorldState, CombatScratch>();
function combatScratch(state: WorldState): CombatScratch {
  let s = scratchByWorld.get(state);
  if (!s) { s = { hash: new SpatialHash(64), scratch: [] }; scratchByWorld.set(state, s); }
  return s;
}

export function stepCombat(state: WorldState, events: SimEvent[], rng: Rng): void {
  const { hash, scratch } = combatScratch(state);
  hash.rebuild(state.enemies.filter((e) => e.hp > 0));
  for (const pr of state.projectiles) {
    if (pr.lifeTicks <= 0) continue;
    pr.x += pr.vx * FIXED_DT; pr.y += pr.vy * FIXED_DT; pr.lifeTicks--;
    if (pr.x < 0 || pr.x > ARENA_WIDTH || pr.y < 0 || pr.y > ARENA_HEIGHT) {
      if (pr.friendly && pr.bouncesLeft > 0) {
        pr.bouncesLeft--;
        if (pr.x < 0 || pr.x > ARENA_WIDTH) { pr.vx = -pr.vx; pr.x = Math.min(ARENA_WIDTH - 2, Math.max(2, pr.x)); }
        if (pr.y < 0 || pr.y > ARENA_HEIGHT) { pr.vy = -pr.vy; pr.y = Math.min(ARENA_HEIGHT - 2, Math.max(2, pr.y)); }
      } else { pr.lifeTicks = 0; continue; }
    }
    // Cover: piercing shots pass; others are blocked and damage destructible cover.
    const coverIdx = pointHitsCover(state, pr.x, pr.y);
    if (coverIdx >= 0 && !pr.pierce && pr.friendly && pr.bouncesLeft > 0) {
      pr.bouncesLeft--;
      if (Math.abs(pr.vx) > Math.abs(pr.vy)) pr.vx = -pr.vx; else pr.vy = -pr.vy;
      pr.x += pr.vx * FIXED_DT * 2; pr.y += pr.vy * FIXED_DT * 2;
    } else if (coverIdx >= 0 && !pr.pierce) {
      const cover = state.obstacles[coverIdx];
      if (cover?.destructible) {
        cover.hp -= pr.damage;
        if (cover.hp <= 0) {
          const boom = cover.explosive === true ? { x: cover.x + cover.w / 2, y: cover.y + cover.h / 2 } : null;
          const cxm = cover.x + cover.w / 2, cym = cover.y + cover.h / 2;
          state.obstacles.splice(coverIdx, 1); state.flowTick = -999;
          if (boom) detonateBarrel(state, events, boom.x, boom.y, state.players[pr.ownerId]);
          else {
            // Smashed crates spill micro-loot: 1-2 gems, ~5% a heart.
            // (Urns pay in AoE instead — the detonation above.)
            events.push({ type: "CRATE_SMASHED", x: cxm, y: cym });
            const gems = 1 + (rng.nextFloat() < 0.5 ? 1 : 0);
            for (let gi = 0; gi < gems; gi++) dropPickup(state, "gem", cxm + rng.range(-14, 14), cym + rng.range(-14, 14), 1);
            if (rng.nextFloat() < 0.05) dropPickup(state, "heart", cxm, cym, 30);
          }
        }
      }
      pr.lifeTicks = 0; continue;
    }
    if (!pr.friendly) {
      // Enemy projectile vs players (dash i-frames negate)
      for (const p of state.players) {
        if (p.downed) continue;
        if (Math.hypot(p.x - pr.x, p.y - pr.y) <= 20 + 6) {
          pr.lifeTicks = 0;
          if (p.iframeTicks <= 0) {
            p.hp = Math.max(0, p.hp - pr.damage); p.iframeTicks = Math.max(p.iframeTicks, 30);
            events.push({ type: "PLAYER_HURT", playerId: p.id });
          }
          break;
        }
      }
      continue;
    }
    const near = hash.queryCircle(pr.x, pr.y, 64, scratch);
    for (const h of near) {
      const e = state.enemies.find((en) => en.id === h.id);
      if (!e || e.hp <= 0) continue;
      const d = Math.hypot(e.x - pr.x, e.y - pr.y);
      if (d <= e.radius + PROJECTILE_RADIUS) {
        if ((pr.pierce || pr.bouncesLeft >= 0) && pr.hitEnemyIds.includes(e.id) && pr.pierce) continue;
        if (pr.bouncesLeft > 0 && pr.hitEnemyIds.includes(e.id)) continue;
        const owner = state.players[pr.ownerId];
        if (owner?.fates.includes("detonation")) e.markedTicks = 180;
        let dmg = pr.damage;
        if (e.shieldHp > 0) { const absorbed = Math.min(e.shieldHp, dmg); e.shieldHp -= absorbed; dmg -= absorbed; }
        e.hp -= dmg; e.hitFlashTicks = 4;
        const spd = Math.hypot(pr.vx, pr.vy) || 1;
        if (e.kind !== "totem" && e.kind !== "brute" && e.kind !== "boss") { const shove = Math.min(15, 5 + pr.damage * 0.18); e.x += (pr.vx / spd) * shove; e.y += (pr.vy / spd) * shove; clampEnemyToArena(e); }
        events.push({ type: "HIT_ENEMY", enemyId: e.id, damage: pr.damage });
        // Fate of Chain: every 4th hit arcs to 2 nearby enemies (and marks them)
        if (owner) {
          owner.hitCounter++;
          if (owner.fates.includes("chain") && owner.hitCounter % 4 === 0) {
            const targets = state.enemies.filter((o) => o.id !== e.id && o.hp > 0 && Math.hypot(o.x - e.x, o.y - e.y) <= 190)
              .sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y)).slice(0, 2);
            for (const t2 of targets) { t2.markedTicks = 180; events.push({ type: "CHAIN_ARC", fromX: e.x, fromY: e.y, toX: t2.x, toY: t2.y }); damageEnemy(state, events, t2, 12, owner); }
          }
        }
        const killed = e.hp <= 0;
        if (killed) handleKill(state, events, e, owner);
        if (pr.pierce) { pr.hitEnemyIds.push(e.id); continue; }
        // Fate of Ricochet: bounce to the nearest other enemy at 75% damage
        if (pr.bouncesLeft > 0) {
          pr.hitEnemyIds.push(e.id); e.markedTicks = Math.max(e.markedTicks, 120);
          let bestT: EnemyState | undefined; let bestD = 280;
          for (const o of state.enemies) {
            if (o.id === e.id || o.hp <= 0 || pr.hitEnemyIds.includes(o.id)) continue;
            const dd = Math.hypot(o.x - pr.x, o.y - pr.y); if (dd < bestD) { bestD = dd; bestT = o; }
          }
          if (bestT) {
            const len = bestD || 1; const spd2 = Math.hypot(pr.vx, pr.vy) || BULLET_SPEED;
            pr.vx = ((bestT.x - pr.x) / len) * spd2; pr.vy = ((bestT.y - pr.y) / len) * spd2;
            pr.damage = Math.max(1, Math.round(pr.damage * 0.75));
            pr.bouncesLeft--;
            // Duo synergy — Arc Bounce (Ricochet + Chain): a bounced bullet
            // also arcs lightning to 1 more nearby enemy (Chain's 12 dmg,
            // single target, 190px from the enemy just hit).
            if (owner?.fates.includes("chain")) {
              let arcT: EnemyState | undefined; let arcD = 190;
              for (const o of state.enemies) {
                if (o.id === e.id || o.id === bestT.id || o.hp <= 0) continue;
                const dd = Math.hypot(o.x - e.x, o.y - e.y); if (dd < arcD) { arcD = dd; arcT = o; }
              }
              if (arcT) { events.push({ type: "CHAIN_ARC", fromX: e.x, fromY: e.y, toX: arcT.x, toY: arcT.y }); damageEnemy(state, events, arcT, 12, owner); }
            }
          } else pr.lifeTicks = 0;
        } else pr.lifeTicks = 0;
        break;
      }
    }
  }
  state.enemies = state.enemies.filter((e) => e.hp > 0);
}

// ---------------- enemies ----------------
function nearestPlayer(state: WorldState, e: EnemyState): PlayerState | undefined {
  let best: PlayerState | undefined; let bestD = Number.POSITIVE_INFINITY;
  const alive = state.players.filter((p) => !p.downed);
  const pool = alive.length > 0 ? alive : state.players;
  for (const p of pool) { const d = Math.hypot(p.x - e.x, p.y - e.y); if (d < bestD) { bestD = d; best = p; } }
  return best;
}

/** The hexer's shield target: the most-hurt living non-boss ally within
 *  340px (lowest HP fraction). Shared by the cast logic; the renderer
 *  mirrors this exact rule to draw the wind-up telegraph line. */
export function hexerShieldTarget(state: WorldState, e: EnemyState): EnemyState | null {
  let best: EnemyState | null = null; let bestFrac = 1;
  for (const o of state.enemies) {
    if (o.id === e.id || o.hp <= 0 || o.kind === "boss") continue;
    if (Math.hypot(o.x - e.x, o.y - e.y) > 340) continue;
    const frac = o.hp / o.maxHp;
    if (frac < bestFrac) { bestFrac = frac; best = o; }
  }
  return best;
}

export function stepEnemies(state: WorldState, events: SimEvent[]): void {
  const { hash, scratch } = combatScratch(state);
  const enrage = enrageSpeedMultiplier(state);
  hash.rebuild(state.enemies);
  const phantomExpiring: EnemyState[] = [];
  for (const e of state.enemies) {
    if (e.hp <= 0) continue;
    if (e.hitFlashTicks > 0) e.hitFlashTicks--;
    if (e.attackCooldownTicks > 0) e.attackCooldownTicks--;
    if (e.shootCooldownTicks > 0) e.shootCooldownTicks--;
    if (e.spawnCooldownTicks > 0) e.spawnCooldownTicks--;
    if (e.markedTicks > 0) e.markedTicks--;
    // Phantom Blast expiry: marks detonate 1.5s after the dash-through,
    // processed after the loop so the blasts never mutate the iteration.
    if (e.phantomMarkTicks > 0) { e.phantomMarkTicks--; if (e.phantomMarkTicks === 0 && e.phantomMarkBy >= 0) phantomExpiring.push(e); }
    const target = nearestPlayer(state, e);

    if (e.kind === "boss" && target) {
      // Enrage: the first tick below 50% HP latches fury for EVERY act boss
      // (it used to be Act 2+ only, and silent). The single BOSS_ENRAGE
      // event drives the renderer's trauma + crimson aura and the sting.
      // Fury = faster radials and splitter adds; Act 3 widens to 16 shots.
      if (!e.enrageAnnounced && e.hp < e.maxHp * 0.5) {
        e.enrageAnnounced = true;
        events.push({ type: "BOSS_ENRAGE", actIndex: state.actIndex });
      }
      const fury = e.enrageAnnounced;
      const burstN = fury && state.actIndex >= 3 ? 16 : 12;
      // Radial burst every 4s (2.8s in fury)
      if (e.shootCooldownTicks === 0) {
        const shots = state.projectiles.filter((pr) => pr.lifeTicks > 0 && !pr.friendly).length;
        const burst = Math.min(burstN, Math.max(0, MAX_ENEMY_PROJECTILES - shots));
        for (let i = 0; i < burst; i++) {
          let slot = state.projectiles.find((pr) => pr.lifeTicks <= 0);
          if (!slot && state.projectiles.length < MAX_PROJECTILES) {
            slot = { id: 0, ownerId: -1, friendly: false, x: 0, y: 0, vx: 0, vy: 0, damage: 0, lifeTicks: 0, pierce: false, hitEnemyIds: [], bouncesLeft: 0 };
            state.projectiles.push(slot);
          }
          if (!slot) break;
          const a = (i / burstN) * Math.PI * 2 + state.tick / 60;
          slot.id = state.nextEntityId++; slot.ownerId = -1; slot.friendly = false;
          slot.x = e.x; slot.y = e.y; slot.vx = Math.cos(a) * 300; slot.vy = Math.sin(a) * 300;
          slot.damage = 13; slot.lifeTicks = 130; slot.pierce = false; slot.hitEnemyIds = []; slot.bouncesLeft = 0;
        }
        e.shootCooldownTicks = fury ? 170 : 240;
      }
      // Summon adds every 6s
      if (e.spawnCooldownTicks === 0 && state.enemies.filter((en) => en.hp > 0).length < 30) {
        spawnEnemy(state, "swarmer", e.x - 70, e.y);
        spawnEnemy(state, fury ? "splitter" : "runner", e.x + 70, e.y);
        e.spawnCooldownTicks = 360;
      }
      const enraged = e.hp < e.maxHp * 0.3 ? 1.4 : 1;
      const [bdx, bdy] = flowDirection(state.flowDistances, e.x, e.y);
      e.vx = bdx * e.speed * enraged; e.vy = bdy * e.speed * enraged;
      e.x += e.vx * FIXED_DT; e.y += e.vy * FIXED_DT;
      const [brx, bry] = resolveObstacleCollision(e.x, e.y, e.radius, state.obstacles); e.x = brx; e.y = bry;
      clampEnemyToArena(e);
      for (const p of state.players) {
        if (p.downed) continue;
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d <= e.radius + PLAYER_RADIUS && e.attackCooldownTicks === 0) {
          e.attackCooldownTicks = 40;
          if (p.iframeTicks <= 0) { p.hp = Math.max(0, p.hp - e.contactDamage); p.iframeTicks = Math.max(p.iframeTicks, 30); events.push({ type: "PLAYER_HURT", playerId: p.id }); }
        }
      }
      continue;
    }

    if (e.kind === "totem") {
      if (e.spawnCooldownTicks === 0 && state.enemies.filter((en) => en.hp > 0).length < 160) {
        spawnEnemy(state, "swarmer", e.x + 30, e.y);
        e.spawnCooldownTicks = TOTEM_SPAWN_TICKS;
      }
      continue;
    }

    let moveX = 0, moveY = 0;
    let directMove = false; // charger dash integrates its own velocity
    const [fdx, fdy] = flowDirection(state.flowDistances, e.x, e.y);
    if (e.kind === "charger" && target) {
      // Telegraphed dash: stalk -> 24t wind-up (creeping, aim line shown by
      // the renderer) -> 16t dash at 640px/s through the player's position.
      const d = Math.hypot(target.x - e.x, target.y - e.y);
      if (e.dashTicks > 0) {
        e.dashTicks--;
        directMove = true;
        e.x += e.vx * FIXED_DT; e.y += e.vy * FIXED_DT;
      } else if (e.windupTicks > 0) {
        e.windupTicks--;
        moveX = fdx * 0.15; moveY = fdy * 0.15;
        if (e.windupTicks === 0) {
          const len = d || 1;
          e.vx = ((target.x - e.x) / len) * 640; e.vy = ((target.y - e.y) / len) * 640;
          e.dashTicks = 16;
          e.shootCooldownTicks = 150;
          // Launch tick: integrate the dash velocity now — otherwise the
          // generic movement below overwrites vx/vy with stalk speed and
          // the dash never happens.
          directMove = true;
          e.x += e.vx * FIXED_DT; e.y += e.vy * FIXED_DT;
        }
      } else {
        moveX = fdx; moveY = fdy;
        if (e.shootCooldownTicks === 0 && d >= 240 && d <= 560) e.windupTicks = WINDUP_TICKS;
      }
    } else if (e.kind === "hexer" && target) {
      // Support witch: holds mid-range like a spitter, and every 4s pours a
      // 45-point shield into the most-hurt nearby ally. The cast now has a
      // 24t telegraphed wind-up (the renderer draws her aim line to the
      // ally), so a marked ally can be bursted down before the shield lands.
      const d = Math.hypot(target.x - e.x, target.y - e.y);
      if (d < 300) { moveX = -fdx; moveY = -fdy; }
      else if (d > 430) { moveX = fdx; moveY = fdy; }
      if (e.windupTicks > 0) {
        e.windupTicks--;
        if (e.windupTicks === 0) {
          const best = hexerShieldTarget(state, e);
          if (best) {
            best.shieldHp = Math.min(120, best.shieldHp + 45);
            if (best.maxShieldHp < best.shieldHp) best.maxShieldHp = best.shieldHp;
          }
          e.spawnCooldownTicks = 240;
        }
      } else if (e.spawnCooldownTicks === 0) {
        // Begin the cast only when an ally is actually in reach (same
        // no-target cadence as before: re-check after a full cycle).
        if (hexerShieldTarget(state, e)) e.windupTicks = WINDUP_TICKS;
        else e.spawnCooldownTicks = 240;
      }
    } else if (e.kind === "spitter" && target) {
      const d = Math.hypot(target.x - e.x, target.y - e.y);
      if (e.windupTicks > 0) {
        // Wind-up: rooted and aiming for 24t (the renderer draws the dashed
        // crimson line to her target) — the reaction window to dash away
        // or break line of sight before the shot exists.
        e.windupTicks--;
        if (e.windupTicks === 0) {
          if (d < SPIT_RANGE) {
            const enemyShots = state.projectiles.filter((pr) => pr.lifeTicks > 0 && !pr.friendly).length;
            if (enemyShots < MAX_ENEMY_PROJECTILES) {
              let slot = state.projectiles.find((pr) => pr.lifeTicks <= 0);
              if (!slot && state.projectiles.length < MAX_PROJECTILES) {
                slot = { id: 0, ownerId: -1, friendly: false, x: 0, y: 0, vx: 0, vy: 0, damage: 0, lifeTicks: 0, pierce: false, hitEnemyIds: [], bouncesLeft: 0 };
                state.projectiles.push(slot);
              }
              if (slot) {
                const len = d || 1;
                slot.id = state.nextEntityId++; slot.ownerId = -1; slot.friendly = false;
                slot.x = e.x; slot.y = e.y; slot.vx = ((target.x - e.x) / len) * SPIT_SPEED; slot.vy = ((target.y - e.y) / len) * SPIT_SPEED;
                slot.damage = SPIT_DAMAGE; slot.lifeTicks = 110; slot.pierce = false; slot.hitEnemyIds = []; slot.bouncesLeft = 0;
              }
            }
          }
          e.shootCooldownTicks = SPIT_COOLDOWN_TICKS;
        }
      } else {
        if (d < 300) { moveX = -fdx; moveY = -fdy; }
        else if (d > 430) { moveX = fdx; moveY = fdy; }
        // else hold position; a ready spitter starts her wind-up instead of firing instantly
        if (e.shootCooldownTicks === 0 && d < SPIT_RANGE) e.windupTicks = WINDUP_TICKS;
      }
    } else { moveX = fdx; moveY = fdy; }

    // Soft separation
    let sx = 0, sy = 0;
    const near = hash.queryCircle(e.x, e.y, e.radius * 2, scratch);
    for (const h of near) {
      if (h.id === e.id) continue;
      const ox = e.x - h.x, oy = e.y - h.y; const d = Math.hypot(ox, oy);
      if (d > 0.01 && d < e.radius * 2) { sx += (ox / d) * 40; sy += (oy / d) * 40; }
    }
    if (!directMove) {
      e.vx = moveX * e.speed * enrage + sx; e.vy = moveY * e.speed * enrage + sy;
      e.x += e.vx * FIXED_DT; e.y += e.vy * FIXED_DT;
    }
    const [rx, ry] = resolveObstacleCollision(e.x, e.y, e.radius, state.obstacles); e.x = rx; e.y = ry;
    clampEnemyToArena(e);

    for (const p of state.players) {
      if (p.downed) continue;
      const d = Math.hypot(p.x - e.x, p.y - e.y);
      if (e.contactDamage > 0 && d <= e.radius + PLAYER_RADIUS && e.attackCooldownTicks === 0) {
        e.attackCooldownTicks = 30;
        if (p.iframeTicks > 0) continue;
        p.hp = Math.max(0, p.hp - e.contactDamage); p.iframeTicks = Math.max(p.iframeTicks, 30);
        events.push({ type: "PLAYER_HURT", playerId: p.id });
      }
    }
  }
  // Phantom Blast expiries detonate after the loop (see the decrement above).
  for (const e of phantomExpiring) {
    if (e.hp > 0 && e.phantomMarkBy >= 0) detonatePhantom(state, events, e);
  }
}
