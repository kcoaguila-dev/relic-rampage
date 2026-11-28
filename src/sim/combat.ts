import { FIXED_DT, type EnemyState, type PlayerState, type ProjectileState, type SimEvent, type WorldState } from "./types.js";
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

export function spawnProjectile(state: WorldState, owner: PlayerState): void {
  let slot = state.projectiles.find((pr) => pr.lifeTicks <= 0);
  if (!slot) {
    if (state.projectiles.length >= MAX_PROJECTILES) return;
    slot = { id: 0, ownerId: owner.id, friendly: true, x: 0, y: 0, vx: 0, vy: 0, damage: 0, lifeTicks: 0 };
    state.projectiles.push(slot);
  }
  slot.id = state.nextEntityId++; slot.ownerId = owner.id; slot.friendly = true;
  slot.x = owner.x + owner.aimX * 26; slot.y = owner.y + owner.aimY * 26;
  slot.vx = owner.aimX * BULLET_SPEED; slot.vy = owner.aimY * BULLET_SPEED;
  slot.damage = RIFLE_DAMAGE; slot.lifeTicks = BULLET_LIFE_TICKS;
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
        e.hp -= pr.damage; e.hitFlashTicks = 4;
        e.x += (pr.vx / BULLET_SPEED) * 6; e.y += (pr.vy / BULLET_SPEED) * 6;
        events.push({ type: "HIT_ENEMY", enemyId: e.id, damage: pr.damage });
        pr.lifeTicks = 0;
        if (e.hp <= 0) {
          state.shared.score += 100 * state.shared.multiplierTier;
          events.push({ type: "ENEMY_KILLED", enemyId: e.id, x: e.x, y: e.y });
        }
        break;
      }
    }
  }
  state.enemies = state.enemies.filter((e) => e.hp > 0);
}

export function stepEnemies(state: WorldState, events: SimEvent[]): void {
  hash.rebuild(state.enemies);
  for (const e of state.enemies) {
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
