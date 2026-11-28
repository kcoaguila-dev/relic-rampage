import { ARENA_HEIGHT, ARENA_WIDTH, FIXED_DT, type EnemyState, type InputFrame, type PlayerState, type SimEvent, type WorldState } from "./types.js";
import { SpatialHash, type HashEntity } from "./spatialHash.js";
import { flowDirection, resolveObstacleCollision } from "./flowField.js";
import { baseWeaponStats, TEMP_WEAPONS, type WeaponStats } from "../data/weapons.js";
import { ENEMIES } from "../data/enemies.js";
import { MAX_ENEMY_PROJECTILES, enrageSpeedMultiplier } from "./waveDirector.js";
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
export const SPIT_DAMAGE = 8;
export const SPIT_SPEED = 380;
export const SPIT_COOLDOWN_TICKS = 150;
export const SPIT_RANGE = 580;
export const TOTEM_SPAWN_TICKS = 180;

const hash = new SpatialHash(64);
export function clampEnemyToArena(e: EnemyState): void {
  e.x = Math.min(ARENA_WIDTH - e.radius, Math.max(e.radius, e.x));
  e.y = Math.min(ARENA_HEIGHT - e.radius, Math.max(e.radius, e.y));
}
const scratch: HashEntity[] = [];

// ---------------- spawning ----------------
export function spawnEnemy(state: WorldState, kind: string, x: number, y: number): EnemyState {
  const def = ENEMIES[kind] ?? ENEMIES["swarmer"];
  if (!def) throw new Error("enemy table empty");
  const e: EnemyState = {
    id: state.nextEntityId++, kind: def.id, x, y, vx: 0, vy: 0,
    hp: def.hp, maxHp: def.hp, hitFlashTicks: 0, attackCooldownTicks: 0,
    radius: def.radius, speed: def.speed, contactDamage: def.contactDamage,
    shieldHp: def.shieldHp, maxShieldHp: def.shieldHp,
    shootCooldownTicks: SPIT_COOLDOWN_TICKS, spawnCooldownTicks: TOTEM_SPAWN_TICKS,
  };
  state.enemies.push(e); return e;
}
export function spawnSwarmer(state: WorldState, x: number, y: number): EnemyState { return spawnEnemy(state, "swarmer", x, y); }

// ---------------- firing (player) ----------------
export function spawnProjectile(state: WorldState, owner: PlayerState, stats: WeaponStats = baseWeaponStats(owner.baseWeaponTier), angleOffset = 0): void {
  let slot = state.projectiles.find((pr) => pr.lifeTicks <= 0);
  if (!slot) {
    if (state.projectiles.length >= MAX_PROJECTILES) return;
    slot = { id: 0, ownerId: owner.id, friendly: true, x: 0, y: 0, vx: 0, vy: 0, damage: 0, lifeTicks: 0, pierce: false, hitEnemyIds: [] };
    state.projectiles.push(slot);
  }
  const cos = Math.cos(angleOffset), sin = Math.sin(angleOffset);
  const ax = owner.aimX * cos - owner.aimY * sin, ay = owner.aimX * sin + owner.aimY * cos;
  slot.id = state.nextEntityId++; slot.ownerId = owner.id; slot.friendly = true;
  slot.x = owner.x + ax * 26; slot.y = owner.y + ay * 26;
  slot.vx = ax * stats.bulletSpeed; slot.vy = ay * stats.bulletSpeed;
  slot.damage = stats.damage; slot.lifeTicks = stats.bulletLifeTicks;
  slot.pierce = stats.pierce; slot.hitEnemyIds = [];
}

export function stepFiring(state: WorldState, input: InputFrame, rng: Rng, events: SimEvent[]): void {
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i]; const inp = input.players[i];
    if (!p || !inp) continue;
    if (p.fireCooldownTicks > 0) p.fireCooldownTicks--;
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
  p.tempWeaponId = weaponId; p.tempWeaponBattery = def.batteryMax;
  events.push({ type: "TEMP_WEAPON_PICKED", playerId: p.id, weaponId });
  return true;
}
function expireTempWeapon(p: PlayerState, events: SimEvent[]): void {
  if (!p.tempWeaponId) return;
  const id = p.tempWeaponId; p.tempWeaponId = null; p.tempWeaponBattery = 0;
  events.push({ type: "TEMP_WEAPON_EXPIRED", playerId: p.id, weaponId: id });
}

// ---------------- projectiles ----------------
function pointHitsCover(state: WorldState, x: number, y: number): number {
  for (let i = 0; i < state.obstacles.length; i++) {
    const o = state.obstacles[i]; if (!o) continue;
    if (x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h) return i;
  }
  return -1;
}

export function stepCombat(state: WorldState, events: SimEvent[]): void {
  hash.rebuild(state.enemies.filter((e) => e.hp > 0));
  for (const pr of state.projectiles) {
    if (pr.lifeTicks <= 0) continue;
    pr.x += pr.vx * FIXED_DT; pr.y += pr.vy * FIXED_DT; pr.lifeTicks--;
    if (pr.x < 0 || pr.x > ARENA_WIDTH || pr.y < 0 || pr.y > ARENA_HEIGHT) { pr.lifeTicks = 0; continue; }
    // Cover: piercing shots pass; others are blocked and damage destructible cover.
    const coverIdx = pointHitsCover(state, pr.x, pr.y);
    if (coverIdx >= 0 && !pr.pierce) {
      const cover = state.obstacles[coverIdx];
      if (cover?.destructible) {
        cover.hp -= pr.damage;
        if (cover.hp <= 0) { state.obstacles.splice(coverIdx, 1); state.flowTick = -999; }
      }
      pr.lifeTicks = 0; continue;
    }
    if (!pr.friendly) {
      // Enemy projectile vs players (dash i-frames negate)
      for (const p of state.players) {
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
      if (d <= e.radius + 5) {
        if (pr.pierce && pr.hitEnemyIds.includes(e.id)) continue;
        // Shield absorbs first (ShieldBrute)
        let dmg = pr.damage;
        if (e.shieldHp > 0) { const absorbed = Math.min(e.shieldHp, dmg); e.shieldHp -= absorbed; dmg -= absorbed; }
        e.hp -= dmg; e.hitFlashTicks = 4;
        const spd = Math.hypot(pr.vx, pr.vy) || 1;
        if (e.kind !== "totem" && e.kind !== "brute") { e.x += (pr.vx / spd) * 6; e.y += (pr.vy / spd) * 6; clampEnemyToArena(e); }
        events.push({ type: "HIT_ENEMY", enemyId: e.id, damage: pr.damage });
        if (pr.pierce) pr.hitEnemyIds.push(e.id); else pr.lifeTicks = 0;
        if (e.hp <= 0) {
          state.shared.score += 100 * state.shared.multiplierTier;
          events.push({ type: "ENEMY_KILLED", enemyId: e.id, x: e.x, y: e.y });
        }
        if (!pr.pierce) break;
      }
    }
  }
  state.enemies = state.enemies.filter((e) => e.hp > 0);
}

// ---------------- enemies ----------------
function nearestPlayer(state: WorldState, e: EnemyState): PlayerState | undefined {
  let best: PlayerState | undefined; let bestD = Number.POSITIVE_INFINITY;
  for (const p of state.players) { const d = Math.hypot(p.x - e.x, p.y - e.y); if (d < bestD) { bestD = d; best = p; } }
  return best;
}

export function stepEnemies(state: WorldState, events: SimEvent[]): void {
  const enrage = enrageSpeedMultiplier(state);
  hash.rebuild(state.enemies);
  for (const e of state.enemies) {
    if (e.hp <= 0) continue;
    if (e.hitFlashTicks > 0) e.hitFlashTicks--;
    if (e.attackCooldownTicks > 0) e.attackCooldownTicks--;
    if (e.shootCooldownTicks > 0) e.shootCooldownTicks--;
    if (e.spawnCooldownTicks > 0) e.spawnCooldownTicks--;
    const target = nearestPlayer(state, e);

    if (e.kind === "totem") {
      if (e.spawnCooldownTicks === 0 && state.enemies.filter((en) => en.hp > 0).length < 160) {
        spawnEnemy(state, "swarmer", e.x + 30, e.y);
        e.spawnCooldownTicks = TOTEM_SPAWN_TICKS;
      }
      continue;
    }

    let moveX = 0, moveY = 0;
    const [fdx, fdy] = flowDirection(state.flowDistances, e.x, e.y);
    if (e.kind === "spitter" && target) {
      const d = Math.hypot(target.x - e.x, target.y - e.y);
      if (d < 300) { moveX = -fdx; moveY = -fdy; }
      else if (d > 430) { moveX = fdx; moveY = fdy; }
      // else hold position and shoot
      if (e.shootCooldownTicks === 0 && d < SPIT_RANGE) {
        const enemyShots = state.projectiles.filter((pr) => pr.lifeTicks > 0 && !pr.friendly).length;
        if (enemyShots < MAX_ENEMY_PROJECTILES) {
          let slot = state.projectiles.find((pr) => pr.lifeTicks <= 0);
          if (!slot && state.projectiles.length < MAX_PROJECTILES) {
            slot = { id: 0, ownerId: -1, friendly: false, x: 0, y: 0, vx: 0, vy: 0, damage: 0, lifeTicks: 0, pierce: false, hitEnemyIds: [] };
            state.projectiles.push(slot);
          }
          if (slot) {
            const len = d || 1;
            slot.id = state.nextEntityId++; slot.ownerId = -1; slot.friendly = false;
            slot.x = e.x; slot.y = e.y; slot.vx = ((target.x - e.x) / len) * SPIT_SPEED; slot.vy = ((target.y - e.y) / len) * SPIT_SPEED;
            slot.damage = SPIT_DAMAGE; slot.lifeTicks = 110; slot.pierce = false; slot.hitEnemyIds = [];
          }
        }
        e.shootCooldownTicks = SPIT_COOLDOWN_TICKS;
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
    e.vx = moveX * e.speed * enrage + sx; e.vy = moveY * e.speed * enrage + sy;
    e.x += e.vx * FIXED_DT; e.y += e.vy * FIXED_DT;
    const [rx, ry] = resolveObstacleCollision(e.x, e.y, e.radius, state.obstacles); e.x = rx; e.y = ry;
    clampEnemyToArena(e);

    for (const p of state.players) {
      const d = Math.hypot(p.x - e.x, p.y - e.y);
      if (e.contactDamage > 0 && d <= e.radius + 20 && e.attackCooldownTicks === 0) {
        e.attackCooldownTicks = 30;
        if (p.iframeTicks > 0) continue;
        p.hp = Math.max(0, p.hp - e.contactDamage); p.iframeTicks = Math.max(p.iframeTicks, 30);
        events.push({ type: "PLAYER_HURT", playerId: p.id });
      }
    }
  }
}
