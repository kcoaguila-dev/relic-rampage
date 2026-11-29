import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy, WINDUP_TICKS } from "../src/sim/combat.js";
import { emptyInputFrame, type InputFrame, type WorldState } from "../src/sim/types.js";

function arenaWith(): WorldState {
  const s = createWorld(42, 1);
  s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
  return s;
}
const idle = (s: WorldState): InputFrame => emptyInputFrame(s.tick, s.players.length);
const enemyShots = (s: WorldState): number => s.projectiles.filter((pr) => pr.lifeTicks > 0 && !pr.friendly).length;

describe("boss enrage (50% HP)", () => {
  it("crossing 50% HP fires BOSS_ENRAGE exactly once and latches fury cadence — even in Act 1", () => {
    const s = arenaWith();
    const boss = spawnEnemy(s, "boss", 960, 300);
    boss.spawnCooldownTicks = Number.MAX_SAFE_INTEGER; // isolate: no adds
    boss.shootCooldownTicks = 0;
    stepWorld(s, idle(s));
    expect(boss.shootCooldownTicks).toBe(240); // calm cadence above 50%
    boss.hp = Math.floor(boss.maxHp * 0.4);
    boss.shootCooldownTicks = 0;
    const evs = stepWorld(s, idle(s));
    expect(evs.filter((e) => e.type === "BOSS_ENRAGE")).toHaveLength(1);
    expect(boss.enrageAnnounced).toBe(true);
    expect(boss.shootCooldownTicks).toBe(170); // fury cadence (was Act 2+ only)
    boss.shootCooldownTicks = 0;
    const evs2 = stepWorld(s, idle(s));
    expect(evs2.some((e) => e.type === "BOSS_ENRAGE")).toBe(false); // latched: never re-fires
    expect(boss.shootCooldownTicks).toBe(170);
  });
});

describe("attack wind-up telegraphs (24t)", () => {
  it("charger: wind-up is 24 ticks before the dash", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    const c = spawnEnemy(s, "charger", p.x + 400, p.y);
    expect(c.shootCooldownTicks).toBe(0); // chargers spawn ready (see spawnEnemy)
    stepWorld(s, idle(s));
    expect(c.windupTicks).toBe(WINDUP_TICKS);
    expect(WINDUP_TICKS).toBe(24);
  });
  it("spitter: winds up 24t (rooted, no shot) before firing", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    const sp = spawnEnemy(s, "spitter", p.x + 400, p.y);
    sp.shootCooldownTicks = 0;
    const x0 = sp.x;
    stepWorld(s, idle(s));
    expect(sp.windupTicks).toBe(WINDUP_TICKS); // aiming, not firing
    expect(enemyShots(s)).toBe(0);
    for (let i = 0; i < 12; i++) stepWorld(s, idle(s));
    expect(sp.x).toBe(x0); // rooted during the wind-up
    expect(enemyShots(s)).toBe(0);
    for (let i = 0; i < 14 && enemyShots(s) === 0; i++) stepWorld(s, idle(s));
    expect(enemyShots(s)).toBe(1); // the shot exists only after the full wind-up
    expect(sp.shootCooldownTicks).toBeGreaterThan(100); // back on her 150t cycle
  });
  it("hexer: the shield cast lands only after a 24t wind-up", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    const hx = spawnEnemy(s, "hexer", p.x - 400, p.y);
    const ally = spawnEnemy(s, "swarmer", hx.x + 150, hx.y);
    ally.hp = 10; // most-hurt ally: her cast target
    hx.spawnCooldownTicks = 0;
    stepWorld(s, idle(s));
    expect(hx.windupTicks).toBe(WINDUP_TICKS);
    expect(ally.shieldHp).toBe(0); // not yet — the telegraph window is real
    for (let i = 0; i < 30 && ally.shieldHp === 0; i++) stepWorld(s, idle(s));
    expect(ally.shieldHp).toBe(45);
  });
});
