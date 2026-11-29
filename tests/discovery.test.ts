import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { buildWavePlan, endlessModifierFor } from "../src/sim/waveDirector.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame } from "../src/sim/types.js";

/** Isolate a director-free arena: no spawns, plan intact (clearing the plan
 *  would trip ARENA_CLEARED -> shop and freeze combat stepping). */
function arenaWith(): ReturnType<typeof createWorld> {
  const s = createWorld(42, 1);
  s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
  return s;
}

describe("discovery ladder (enemy kinds unlock across the whole campaign)", () => {
  it("stage gates: splitter/charger are Act 2+, hexer is Act 3 only", () => {
    const kindsAt = (act: number, arena: number): Set<string> => {
      const all = new Set<string>();
      for (let seed = 0; seed < 12; seed++) for (const k of buildWavePlan(new Rng(seed), act, arena)) all.add(k);
      return all;
    };
    const act1 = kindsAt(1, 7);
    expect(act1.has("splitter")).toBe(false);
    expect(act1.has("charger")).toBe(false);
    expect(act1.has("hexer")).toBe(false);
    const act2 = kindsAt(2, 4);
    expect(act2.has("splitter")).toBe(true);
    expect(act2.has("charger")).toBe(true);
    expect(act2.has("hexer")).toBe(false);
    const act3 = kindsAt(3, 4);
    expect(act3.has("hexer")).toBe(true);
  });
  it("arena 1 onboards with swarmers, runners and a sprinkling of spitters (ranged pressure from stage 0)", () => {
    let spittersSeen = 0;
    for (let seed = 0; seed < 8; seed++) {
      const plan = buildWavePlan(new Rng(seed), 1, 0);
      for (const k of plan) { expect(["swarmer", "runner", "spitter"]).toContain(k); if (k === "spitter") spittersSeen++; }
    }
    expect(spittersSeen).toBeGreaterThan(0); // ranged enemies exist from the very first stage
  });
});

describe("charger (Act 2)", () => {
  it("winds up telegraphed, then dashes fast through the player's position", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 960; p.y = 540;
    const c = spawnEnemy(s, "charger", p.x - 400, p.y);
    let sawWindup = false;
    let maxSpeed = 0;
    for (let t = 0; t < 300 && c.hp > 0; t++) {
      stepWorld(s, emptyInputFrame(s.tick, 1));
      if (c.windupTicks > 0) sawWindup = true;
      maxSpeed = Math.max(maxSpeed, Math.hypot(c.vx, c.vy));
      if (c.dashTicks > 0 && sawWindup) break;
    }
    expect(sawWindup).toBe(true);
    expect(c.dashTicks).toBeGreaterThan(0);
    expect(maxSpeed).toBeGreaterThan(500); // dash velocity 640, far above stalk speed 122
  });
});

describe("hexer (Act 3)", () => {
  it("pours shields into the most-hurt nearby ally", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 200; p.y = 200;
    const h = spawnEnemy(s, "hexer", 960, 540);
    h.spawnCooldownTicks = 0;
    const ally = spawnEnemy(s, "swarmer", 990, 540);
    ally.hp = 10; // most-hurt ally
    stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(ally.shieldHp).toBe(0); // the cast now telegraphs first (24t wind-up)
    for (let i = 0; i < 30 && ally.shieldHp === 0; i++) stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(ally.shieldHp).toBe(45);
    expect(ally.maxShieldHp).toBeGreaterThanOrEqual(45);
  });
  it("keeps its distance instead of charging the player", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 960; p.y = 540;
    const h = spawnEnemy(s, "hexer", p.x + 120, p.y); // too close: should back off
    const d0 = Math.hypot(h.x - p.x, h.y - p.y);
    for (let t = 0; t < 60; t++) stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(Math.hypot(h.x - p.x, h.y - p.y)).toBeGreaterThan(d0);
  });
});

describe("endless modifiers", () => {
  it("rotate deterministically from Act 4 and stay null in the campaign", () => {
    expect(endlessModifierFor(3)).toBeNull();
    expect(endlessModifierFor(4)?.id).toBe("surge");
    expect(endlessModifierFor(5)?.id).toBe("tempest");
    expect(endlessModifierFor(6)?.id).toBe("horde");
    expect(endlessModifierFor(7)?.id).toBe("surge");
    // Surge inflates the wave budget.
    const plain = buildWavePlan(new Rng(7), 3, 2).length;
    const surged = buildWavePlan(new Rng(7), 4, 2).length;
    expect(surged).toBeGreaterThan(plain);
  });
});
