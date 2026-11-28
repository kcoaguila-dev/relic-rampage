import { describe, expect, it } from "vitest";
import { createWorld, stepWorld, hashWorld } from "../src/sim/step.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame } from "../src/sim/types.js";
import { choosePortal, chooseFate, continueEndless, type PortalChoice } from "../src/sim/progression.js";

describe("soak", () => {
  it("36,000 ticks (10 simulated minutes) with zero invariant violations, all portal branches exercised", () => {
    const s = createWorld(777);
    const p0 = s.players[0]; if (!p0) throw new Error("player");
    p0.nukes = 100000;
    // Rotate portal choices so next / fate temple / bonus vault branches all run.
    const rotation: PortalChoice[] = ["next", "fate", "vault"];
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
      if (s.phase === "portal_choice") {
        s.shared.keys = 99; // portal pricing (mockup) is covered in progression.test; the soak buys every branch
        const choice = rotation[portalCount % rotation.length] ?? "next";
        portalCount++;
        branchesVisited.add(choice);
        const rng = Rng.fromState(s.rngState);
        choosePortal(s, choice, rng, []);
        s.rngState = rng.state;
      } else if (s.phase === "fate_temple") {
        branchesVisited.add("fate_temple");
        const offer = s.fateOffers[0];
        if (offer) {
          const rng = Rng.fromState(s.rngState);
          chooseFate(s, 0, offer, rng, []);
          s.rngState = rng.state;
        }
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
    expect(branchesVisited.has("next")).toBe(true);
    expect(branchesVisited.has("fate_temple")).toBe(true);
    expect(branchesVisited.has("bonus_vault")).toBe(true);
    expect(elapsed).toBeLessThan(3000);
  }, 30000);
});
