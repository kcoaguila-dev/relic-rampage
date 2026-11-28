import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { emptyInputFrame } from "../src/sim/types.js";

describe("co-op live simulation (idle teammates)", () => {
  it("P2 idles, gets downed (not game over), P1 revives them by standing in the ring", () => {
    const s = createWorld(777, 3);
    expect(s.players.length).toBe(3);
    const p1 = s.players[0]; const p2 = s.players[1]; if (!p1 || !p2) throw new Error("players");
    let downedAt = -1; let revivedAt = -1;
    for (let t = 0; t < 60 * 120 && revivedAt < 0; t++) {
      const f = emptyInputFrame(s.tick, 3);
      const inp = f.players[0]; if (!inp) throw new Error("frame");
      if (p2.downed) {
        // P1 walks to P2 and stands in the ring, not firing
        inp.moveX = p2.x - p1.x; inp.moveY = p2.y - p1.y;
        inp.aimX = inp.moveX; inp.aimY = inp.moveY;
      } else {
        // P1 kites in a circle far from P2's spawn corner, firing at nearest enemy
        let target = s.enemies[0]; let bd = Number.POSITIVE_INFINITY;
        for (const e of s.enemies) { const d = Math.hypot(e.x - p1.x, e.y - p1.y); if (d < bd) { bd = d; target = e; } }
        if (target) { inp.aimX = target.x - p1.x; inp.aimY = target.y - p1.y; inp.fire = true; inp.moveX = -inp.aimY; inp.moveY = inp.aimX; if (bd < 110 && p1.dashCharges > 0) inp.dash = true; }
      }
      stepWorld(s, f);
      if (p2.downed && downedAt < 0) { downedAt = s.tick; expect(s.gameOver).toBe(false); }
      if (downedAt > 0 && !p2.downed) revivedAt = s.tick;
      if (s.gameOver) break;
    }
    console.log(`co-op sim: P2 downed at tick ${downedAt}, revived at tick ${revivedAt}, P1 hp ${Math.ceil(p1.hp)}, P2 hp ${Math.ceil(p2.hp)}, gameOver=${s.gameOver}`);
    expect(downedAt).toBeGreaterThan(0);
    expect(revivedAt).toBeGreaterThan(downedAt);
    expect(p2.hp).toBe(50);
    expect(s.gameOver).toBe(false);
  }, 120000);
});
