import { describe, expect, it } from "vitest";
import { createWorld, hashWorld, stepWorld } from "../src/sim/step.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame } from "../src/sim/types.js";

describe("determinism", () => {
  it("same seed + inputs => identical state hash after 600 ticks", () => {
    const run = (): string => {
      const s = createWorld(42, 1);
      for (let t = 0; t < 600; t++) {
        const f = emptyInputFrame(t, 1); const p = f.players[0]; if (!p) throw new Error("player input");
        p.moveX = (t % 120 < 60) ? 1 : -1; p.moveY = 0.5;
        stepWorld(s, f);
      }
      return hashWorld(s);
    };
    expect(run()).toBe(run());
  });
  it("rng is seeded and reproducible", () => {
    const a = new Rng(7), b = new Rng(7);
    const seqA = Array.from({ length: 100 }, () => a.nextFloat());
    const seqB = Array.from({ length: 100 }, () => b.nextFloat());
    expect(seqA).toEqual(seqB);
    expect(new Set(seqA).size).toBeGreaterThan(90);
    for (const v of seqA) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
  });
  it("different seeds diverge", () => {
    const a = createWorld(1), b = createWorld(2);
    for (let t = 0; t < 60; t++) { stepWorld(a); stepWorld(b); }
    expect(a.rngState).not.toEqual(b.rngState);
  });
  it("player stays in bounds over 3600 ticks of random-ish input", () => {
    const s = createWorld(99);
    const rng = new Rng(5);
    for (let t = 0; t < 3600; t++) {
      const sp = s.players[0]; if (sp && sp.hp <= 30) sp.hp = 100; // bounds test, not a survival test (game-over freeze is Phase 4)
      const f = emptyInputFrame(t, 1); const p = f.players[0]; if (!p) throw new Error("player input");
      p.moveX = rng.range(-1, 1); p.moveY = rng.range(-1, 1);
      stepWorld(s, f); // invariants run inside stepWorld and would throw
    }
    expect(s.tick).toBe(3600);
  });
});
