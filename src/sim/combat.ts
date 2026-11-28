import { FIXED_DT, type EnemyState, type InputFrame, type PlayerState, type SimEvent, type WorldState } from "./types.js";
import { baseWeaponStats, TEMP_WEAPONS, type WeaponStats } from "../data/weapons.js";
import type { Rng } from "./rng.js";
import { SpatialHash, type HashEntity } from "./spatialHash.js";
import { flowDirection, resolveObstacleCollision } from "./flowField.js";

export const RIFLE_DAMAGE = 10;
export const RIFLE_COOLDOWN_TICKS = 7; // ~8.5 shots/s at tier 1
export const BULLET_SPEED = 950;
export const BULLET_LIFE_TICKS = 70;
export const MAX_PROJECTILES = 512;
export const SWARMER_HP = 30;
export const SWARMER_SPEED = 145;
export const SWARMER_RADIUS = 16;
export const CONTACT_DAMAGE = 10;

const hash = new SpatialHash(64);
const scratch: HashEntity[] = [];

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

/** Firing for all players: temp overload weapon if battery remains, otherwise the (upgraded) base rifle.
 *  Battery hitting 0 reverts cleanly to base — base tier is never touched by the temp slot. */
export function stepFiring(state: WorldState, input: InputFrame, rng: Rng, _events: SimEvent[]): void {
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i]; const inp = input.players[i];
    if (!p || !inp) continue;
    if (p.fireCooldownTicks > 0) p.fireCooldownTicks--;
    // Slow battery decay while a temp weapon is held (battery-timed, even unfired)
    if (p.tempWeaponId && p.tempWeaponBattery > 0) {
      p.tempWeaponBattery = Math.max(0, p.tempWeaponBattery - 0.35 / 60);
      if (p.tempWeaponBattery === 0) expireTempWeapon(state, p, _events);
    }
    if (!inp.fire || p.fireCooldownTicks !== 0) continue;
    const temp = p.tempWeaponId ? TEMP_WEAPONS[p.tempWeaponId] : undefined;
    if (p.tempWeaponId && (!temp || p.tempWeaponBattery <= 0)) { expireTempWeapon(state, p, _events); }
    const activeTemp = p.tempWeaponId ? TEMP_WEAPONS[p.tempWeaponId] : undefined;
    const stats: WeaponStats = activeTemp ?? baseWeaponStats(p.baseWeaponTier);
    for (let pellet = 0; pellet < stats.pellets; pellet++) {
      const offset = stats.spread > 0 ? rng.range(-stats.spread, stats.spread) : 0;
      spawnProjectile(state, p, stats, offset);
    }
    p.fireCooldownTicks = stats.cooldownTicks;
    if (activeTemp) {
      p.tempWeaponBattery = Math.max(0, p.tempWeaponBattery - activeTemp.batteryPerShot);
      if (p.tempWeaponBattery === 0) expireTempWeapon(state, p, _events);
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

function expireTempWeapon(state: WorldState, p: PlayerState, events: SimEvent[]): void {
  if (!p.tempWeaponId) return;
  const id = p.tempWeaponId; p.tempWeaponId = null; p.tempWeaponBattery = 0;
  events.push({ type: "TEMP_WEAPON_EXPIRED", playerId: p.id, weaponId: id });
  void state;
}

export function stepCombat(state: WorldState, events: SimEvent[]): void {
  // Firing
  // (inputs were applied to aim in movement; fire flag is read via state scratch below)
  // Projectiles vs enemies via spatial hash
  hash.rebuild(state.enemies.filter((e) => e.hp > 0));
  for (const pr of state.projectiles) {
    if (pr.lifeTicks <= 0) continue;
    pr.x += pr.vx * FIXED_DT; pr.y += pr.vy * FIXED_DT; pr.lifeTicks--;
    if (pr.x < 0 || pr.x > 1920 || pr.y < 0 || pr.y > 1080) { pr.lifeTicks = 0; continue; }
    const near = hash.queryCircle(pr.x, pr.y, 48, scratch);
    for (const h of near) {
      const e = state.enemies.find((en) => en.id === h.id);
      if (!e || e.hp <= 0) continue;
      const d = Math.hypot(e.x - pr.x, e.y - pr.y);
      if (d <= SWARMER_RADIUS + 5) {
        if (pr.pierce && pr.hitEnemyIds.includes(e.id)) continue;
        e.hp -= pr.damage; e.hitFlashTicks = 4;
        const spd = Math.hypot(pr.vx, pr.vy) || 1;
        e.x += (pr.vx / spd) * 6; e.y += (pr.vy / spd) * 6;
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

export function stepEnemies(state: WorldState, events: SimEvent[]): void {
  hash.rebuild(state.enemies);
  for (const e of state.enemies) {
    if (e.hp <= 0) continue;
    if (e.hitFlashTicks > 0) e.hitFlashTicks--;
    if (e.attackCooldownTicks > 0) e.attackCooldownTicks--;
    const [dx, dy] = flowDirection(state.flowDistances, e.x, e.y);
    // Soft separation from neighbours via hash
    let sx = 0, sy = 0;
    const near = hash.queryCircle(e.x, e.y, SWARMER_RADIUS * 2, scratch);
    for (const h of near) {
      if (h.id === e.id) continue;
      const ox = e.x - h.x, oy = e.y - h.y; const d = Math.hypot(ox, oy);
      if (d > 0.01 && d < SWARMER_RADIUS * 2) { sx += (ox / d) * 40; sy += (oy / d) * 40; }
    }
    e.vx = dx * SWARMER_SPEED + sx; e.vy = dy * SWARMER_SPEED + sy;
    e.x += e.vx * FIXED_DT; e.y += e.vy * FIXED_DT;
    const [rx, ry] = resolveObstacleCollision(e.x, e.y, SWARMER_RADIUS); e.x = rx; e.y = ry;
    // Contact damage — dash i-frames fully negate it
    for (const p of state.players) {
      const d = Math.hypot(p.x - e.x, p.y - e.y);
      if (d <= SWARMER_RADIUS + 20 && e.attackCooldownTicks === 0) {
        e.attackCooldownTicks = 30;
        if (p.iframeTicks > 0) continue; // i-frames: no damage during/just after dash
        p.hp = Math.max(0, p.hp - CONTACT_DAMAGE); p.iframeTicks = Math.max(p.iframeTicks, 30);
        events.push({ type: "PLAYER_HURT", playerId: p.id });
      }
    }
  }
}

export function spawnSwarmer(state: WorldState, x: number, y: number): EnemyState {
  const e: EnemyState = { id: state.nextEntityId++, kind: "swarmer", x, y, vx: 0, vy: 0, hp: SWARMER_HP, maxHp: SWARMER_HP, hitFlashTicks: 0, attackCooldownTicks: 0 };
  state.enemies.push(e); return e;
}
