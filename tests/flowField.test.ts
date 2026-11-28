import { describe, expect, it } from "vitest";
import { computeFlowField, flowDirection, worldToTile, GRID_COLS, tileIndex, BLOCKED } from "../src/sim/flowField.js";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnSwarmer } from "../src/sim/combat.js";
import { emptyInputFrame } from "../src/sim/types.js";

describe("flow field", () => {
  it("reaches every non-blocked tile in the Phase 1 arena", () => {
    const dist = computeFlowField([[20, 11]]);
    let unreachable = 0;
    for (let i = 0; i < dist.length; i++) if (!BLOCKED[i] && dist[i] === -1) unreachable++;
    expect(unreachable).toBe(0);
  });
  it("routes around the west cover block instead of through it", () => {
    // Player east of the x=384..480, y=240..480 block; enemy west of it.
    const [ptx, pty] = worldToTile(700, 360);
    const dist = computeFlowField([[ptx, pty]]);
    const [dx, dy] = flowDirection(dist, 300, 360);
    // Directly west of the block, flow should push north or south (around), not straight east into the wall.
    expect(Math.abs(dy)).toBeGreaterThan(0.3);
    void dx;
  });
  it("a swarmer following the field reaches the player area without getting stuck", () => {
    const s = createWorld(21); const p = s.players[0]; if (!p) throw new Error("player");
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER; // isolate pathing from the wave director
    p.x = 1500; p.y = 300;
    s.flowDistances = computeFlowField([worldToTile(p.x, p.y)]);
    const e = spawnSwarmer(s, 200, 900);
    let minDist = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 60 * 20; t++) {
      if (p.hp <= 30) p.hp = 100;
      stepWorld(s, emptyInputFrame(t, 1));
      const live = s.enemies.find((en) => en.id === e.id); if (!live) break;
      minDist = Math.min(minDist, Math.hypot(live.x - p.x, live.y - p.y));
      if (minDist < 60) break;
    }
    expect(minDist).toBeLessThan(80);
  });
  it("grid dimensions match the plan", () => {
    expect(GRID_COLS).toBe(40);
    expect(tileIndex(0, 0)).toBe(0);
  });
});
