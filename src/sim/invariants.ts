import { ARENA_HEIGHT, ARENA_WIDTH, type WorldState } from "./types.js";

export function assertWorldInvariants(state: WorldState): void {
  const fail = (msg: string): never => { throw new Error(`Invariant violated @tick ${state.tick}: ${msg}`); };
  if (!Number.isInteger(state.tick) || state.tick < 0) fail("tick must be a non-negative integer");
  if (state.arenaTimeTicks < 0) fail("arenaTimeTicks negative");
  for (const v of state.rngState) if (!Number.isFinite(v)) fail("rngState non-finite");
  const checkEntity = (label: string, x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) fail(`${label} non-finite position`);
    if (x < -64 || x > ARENA_WIDTH + 64 || y < -64 || y > ARENA_HEIGHT + 64) fail(`${label} out of bounds (${x},${y})`);
  };
  for (const p of state.players) {
    checkEntity(`player ${p.id}`, p.x, p.y);
    if (p.hp < 0 || p.hp > p.maxHp) fail(`player ${p.id} hp out of range`);
    if (p.dashCharges < 0 || p.dashCharges > 2) fail(`player ${p.id} dashCharges out of range`);
    if (p.dashCooldownTicks < 0 || p.iframeTicks < 0) fail(`player ${p.id} negative timer`);
    if (p.tempWeaponBattery < 0) fail(`player ${p.id} negative battery`);
    if (p.dashBufferTicks < 0 || p.dashTicks < 0 || p.fireCooldownTicks < 0) fail(`player ${p.id} negative dash/fire timer`);
    if (p.downed && p.hp !== 0) fail(`player ${p.id} downed but hp > 0`);
    if (p.reviveProgressTicks < 0 || p.reviveProgressTicks > 150) fail(`player ${p.id} revive progress out of range`);
  }
  for (const e of state.enemies) { checkEntity(`enemy ${e.id}`, e.x, e.y); if (e.hp < 0) fail(`enemy ${e.id} negative hp`); if (e.shieldHp < 0) fail(`enemy ${e.id} negative shield`); if (!Number.isFinite(e.speed) || !Number.isFinite(e.radius)) fail(`enemy ${e.id} non-finite stats`); }
  for (const o of state.obstacles) { if (o.destructible && (o.hp <= 0 || o.hp > o.maxHp)) fail("destructible cover hp out of range"); }
  if (state.wavePlanIndex < 0 || state.wavePlanIndex > state.wavePlan.length) fail("wavePlanIndex out of range");
  for (const pr of state.projectiles) { if (pr.lifeTicks === 0) continue; checkEntity(`projectile ${pr.id}`, pr.x, pr.y); if (pr.lifeTicks < 0) fail("projectile negative life"); }
  if (state.shared.gems < 0 || state.shared.score < 0 || state.shared.totalGemsCollected < 0 || state.shared.totalKills < 0) fail("negative economy");
  for (const m of [state.shared.damageMul, state.shared.speedMul, state.shared.dashCdMul, state.shared.magnetMul]) { if (!Number.isFinite(m) || m <= 0) fail("shop modifier out of range"); }
  if (state.shopStock.length > 4) fail("shop stock overflow");
  if (state.shared.multiplierTier < 1 || state.shared.multiplierTier > 5) fail("multiplierTier out of 1..5");
  if (state.shared.multiplierProgress < 0 || state.shared.multiplierProgress > 1) fail("multiplierProgress out of 0..1");
}
