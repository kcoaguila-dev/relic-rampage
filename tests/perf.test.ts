import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { emptyInputFrame } from "../src/sim/types.js";

describe("perf smoke (headless sim cost at 200+ enemies)", () => {
  it("300 ticks with 200 active enemies: avg < 5ms/tick, p95 within one 60Hz frame", () => {
    const s = createWorld(99, 1);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < 200; i++) spawnEnemy(s, i % 3 === 0 ? "runner" : "swarmer", 200 + (i % 20) * 70, 150 + Math.floor(i / 20) * 80);
    expect(s.enemies.length).toBe(200);
    const tickMs: number[] = [];
    for (let t = 0; t < 300; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.fire = true; const e = s.enemies[0]; const p = s.players[0];
      if (e && p) { inp.aimX = e.x - p.x; inp.aimY = e.y - p.y; }
      const t0 = performance.now();
      stepWorld(s, f);
      tickMs.push(performance.now() - t0);
    }
    const total = tickMs.reduce((a, b) => a + b, 0);
    const avg = total / tickMs.length;
    const sorted = [...tickMs].sort((a, b) => a - b);
    const p95 = sorted[Math.floor(0.95 * sorted.length)] ?? 0;
    const max = sorted[sorted.length - 1] ?? 0;
    console.log(`perf: 300 ticks x ~200 enemies: avg=${avg.toFixed(2)}ms p95=${p95.toFixed(2)}ms max=${max.toFixed(2)}ms (sim budget: avg < 5ms, leaving the rest of the 16.7ms frame for PixiJS)`);
    expect(avg).toBeLessThan(5.0);
    expect(p95).toBeLessThan(16.7);
  }, 30000);
});
