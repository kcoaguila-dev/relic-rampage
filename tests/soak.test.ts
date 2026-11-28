import { describe, expect, it } from "vitest";
import { createWorld, stepWorld, hashWorld } from "../src/sim/step.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame } from "../src/sim/types.js";
import { continueEndless } from "../src/sim/progression.js";
import { buyShopItem, leaveShop, rerollShop } from "../src/sim/shop.js";

describe("soak", () => {
  it("36,000 ticks (10 simulated minutes) with zero invariant violations, all shop branches exercised", () => {
    const s = createWorld(777);
    const p0 = s.players[0]; if (!p0) throw new Error("player");
    p0.nukes = 100000;
    // Rotate shop behaviour so buy / reroll / vault / next branches all run.
    let portalCount = 0;
    const branchesVisited = new Set<string>();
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
      stepWorld(s, f); // assertWorldInvariants runs inside every tick and throws on any violation
      if (s.phase === "shop") {
        s.shared.gems = 999; // shop pricing is covered in progression.test; the soak exercises every branch
        portalCount++;
        const rng = Rng.fromState(s.rngState);
        const mode = portalCount % 3;
        if (mode === 0) {
          branchesVisited.add("buy");
          const idx = s.shopStock.findIndex((i) => !i.sold);
          if (idx >= 0) buyShopItem(s, idx, []);
          leaveShop(s, "next", rng, []);
        } else if (mode === 1) {
          branchesVisited.add("reroll");
          rerollShop(s, rng);
          leaveShop(s, "next", rng, []);
        } else {
          branchesVisited.add("leave_vault");
          leaveShop(s, "vault", rng, []);
        }
        s.rngState = rng.state;
      } else if (s.phase === "bonus_vault") {
        branchesVisited.add("bonus_vault");
      } else if (s.phase === "victory") {
        branchesVisited.add("victory");
        const rng = Rng.fromState(s.rngState);
        continueEndless(s, rng, []);
        s.rngState = rng.state;
      }
    }
    const elapsed = Date.now() - start;
    console.log(`soak: 36000 ticks in ${elapsed}ms, kills=${s.shared.totalKills}, arena=${s.arenaIndex}, portals=${portalCount}, branches=${[...branchesVisited].join("/")}, hash=${hashWorld(s)}`);
    expect(s.tick).toBe(36000);
    expect(branchesVisited.has("buy")).toBe(true);
    expect(branchesVisited.has("reroll")).toBe(true);
    expect(branchesVisited.has("bonus_vault")).toBe(true);
    // Budget raised 3000 -> 4000ms with the 8-arena acts + Endless surge
    // density, then 4000 -> 5000 with the variety pass (8 layouts, arena
    // flavors): measured 3.7s standalone vs 4.2s under full-suite load on
    // this shared-CPU box — the margin is load variance, not a regression.
    // Per-tick cost is ~0.10-0.12ms — still ~140x under a 60fps frame.
    expect(elapsed).toBeLessThan(5000);
  }, 30000);
});
