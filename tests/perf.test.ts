import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { emptyInputFrame } from "../src/sim/types.js";

describe("perf smoke (headless sim cost at 200+ enemies)", () => {
  it("300 ticks with 200 active enemies stays well under the 60Hz budget on average", () => {
    const s = createWorld(99, 1);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < 200; i++) spawnEnemy(s, i % 3 === 0 ? "runner" : "swarmer", 200 + (i % 20) * 70, 150 + Math.floor(i / 20) * 80);
    expect(s.enemies.length).toBe(200);
    const t0 = performance.now();
    for (let t = 0; t < 300; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.fire = true; const e = s.enemies[0]; const p = s.players[0];
      if (e && p) { inp.aimX = e.x - p.x; inp.aimY = e.y - p.y; }
      stepWorld(s, f);
    }
    const ms = performance.now() - t0;
    console.log(`perf: 300 ticks x ~200 enemies in ${ms.toFixed(0)}ms (${(ms / 300).toFixed(2)} ms/tick; 60Hz budget is 16.7ms/tick incl. render)`);
    expect(ms / 300).toBeLessThan(16.7);
  }, 30000);
});
