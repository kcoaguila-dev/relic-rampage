import { describe, expect, it } from "vitest";
import { createWorld, stepWorld, hashWorld } from "../src/sim/step.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame } from "../src/sim/types.js";
import { choosePortal } from "../src/sim/progression.js";

describe("soak", () => {
  it("36,000 ticks (10 simulated minutes) with zero invariant violations", () => {
    const s = createWorld(777);
    const rng = new Rng(3);
    const p0 = s.players[0]; if (!p0) throw new Error("player");
    p0.nukes = 100000;
    const start = Date.now();
    for (let t = 0; t < 36000; t++) {
      const p = s.players[0]; if (!p) throw new Error("player");
      if (p.hp <= 20) p.hp = 100; // keep the soak focused on systems, not the death flow (Phase 4)
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      const angle = t / 90;
      inp.moveX = Math.cos(angle); inp.moveY = Math.sin(angle);
      inp.aimX = Math.cos(angle * 1.7); inp.aimY = Math.sin(angle * 1.7);
      inp.fire = t % 3 !== 0;
      inp.dash = t % 300 === 0;
      inp.nuke = t % 900 === 0;
      void rng;
      stepWorld(s, f); // assertWorldInvariants runs inside every tick and throws on any violation
      if (s.phase === "portal_choice") { const r = new Rng(1); choosePortal(s, "next", r, []); }
    }
    const elapsed = Date.now() - start;
    console.log(`soak: 36000 ticks in ${elapsed}ms, kills=${s.shared.totalKills}, arena=${s.arenaIndex}, hash=${hashWorld(s)}`);
    expect(s.tick).toBe(36000);
    expect(Number.isFinite(s.players[0]?.x ?? NaN)).toBe(true);
    expect(elapsed).toBeLessThan(30000);
  }, 60000);
});
