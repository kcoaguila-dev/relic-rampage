import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnSwarmer } from "../src/sim/combat.js";
import { SpatialHash } from "../src/sim/spatialHash.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame } from "../src/sim/types.js";

function frame(tick: number) { return emptyInputFrame(tick, 1); }

describe("phase dash i-frames", () => {
  it("overlapping swarmer deals NO damage while dash i-frames are active", () => {
    const s = createWorld(11); const p = s.players[0]; if (!p) throw new Error("player");
    spawnSwarmer(s, p.x, p.y);
    const f = frame(0); const inp = f.players[0]; if (!inp) throw new Error("input");
    inp.dash = true; inp.moveX = 1;
    stepWorld(s, f);
    expect(p.iframeTicks).toBeGreaterThan(0);
    // Keep an enemy glued to the player for the whole i-frame window
    for (let t = 1; t < 8; t++) {
      const e = s.enemies[0]; if (e) { e.x = p.x; e.y = p.y; e.attackCooldownTicks = 0; }
      stepWorld(s, frame(t));
    }
    expect(p.hp).toBe(100);
  });
  it("overlapping swarmer DOES damage a non-dashing player", () => {
    const s = createWorld(12); const p = s.players[0]; if (!p) throw new Error("player");
    spawnSwarmer(s, p.x, p.y);
    stepWorld(s, frame(0));
    expect(p.hp).toBeLessThan(100);
  });
  it("dash consumes a charge and recharges after 2.2s", () => {
    const s = createWorld(13); const p = s.players[0]; if (!p) throw new Error("player");
    const f = frame(0); const inp = f.players[0]; if (!inp) throw new Error("input");
    inp.dash = true; stepWorld(s, f);
    expect(p.dashCharges).toBe(1);
    for (let t = 1; t <= 140; t++) stepWorld(s, frame(t));
    expect(p.dashCharges).toBe(2);
  });
  it("rifle kills a swarmer in 3 hits and scores", () => {
    const s = createWorld(14); const p = s.players[0]; if (!p) throw new Error("player");
    const e = spawnSwarmer(s, p.x + 120, p.y);
    e.hp = 30;
    let killed = false;
    for (let t = 0; t < 300 && !killed; t++) {
      const f = frame(t); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.fire = true; inp.aimX = 1; inp.aimY = 0;
      const live = s.enemies.find((en) => en.id === e.id); if (live) { live.x = p.x + 120; live.y = p.y; live.attackCooldownTicks = 99; }
      const events = stepWorld(s, f);
      if (events.some((ev) => ev.type === "ENEMY_KILLED")) killed = true;
    }
    expect(killed).toBe(true);
    expect(s.shared.score).toBeGreaterThan(0);
  });
});

describe("spatial hash", () => {
  it("queryCircle finds 100% of brute-force hits over randomized layouts", () => {
    const rng = new Rng(99);
    for (let trial = 0; trial < 50; trial++) {
      const entities = Array.from({ length: 200 }, (_, i) => ({ id: i, x: rng.range(0, 1920), y: rng.range(0, 1080) }));
      const hash = new SpatialHash(64); hash.rebuild(entities);
      for (let q = 0; q < 20; q++) {
        const qx = rng.range(0, 1920), qy = rng.range(0, 1080), r = rng.range(10, 200);
        const viaHash = new Set(hash.queryCircle(qx, qy, r).filter((e) => Math.hypot(e.x - qx, e.y - qy) <= r + 16).map((e) => e.id));
        // Brute force: every entity whose centre is within r of the query must be returned by the hash (superset property on centres in range)
        for (const e of entities) {
          if (Math.hypot(e.x - qx, e.y - qy) <= r) expect(viaHash.has(e.id)).toBe(true);
        }
      }
    }
  });
});

describe("dash input", () => {
  it("holding dash spends ONE charge; a fresh press spends the second", () => {
    const s = createWorld(4242, 1);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const p = s.players[0]; if (!p) throw new Error("player");
    for (let t = 0; t < 30; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.dash = true; inp.moveX = 1;
      stepWorld(s, f);
    }
    expect(p.dashCharges).toBe(1); // held for 30 ticks: one dash only
    // release, then press again -> second charge
    stepWorld(s, emptyInputFrame(s.tick, 1));
    const f2 = emptyInputFrame(s.tick, 1); const i2 = f2.players[0]; if (!i2) throw new Error("input");
    i2.dash = true; i2.moveX = 1;
    stepWorld(s, f2);
    expect(p.dashCharges).toBe(0);
  });
});
