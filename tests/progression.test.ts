import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { chooseFate, choosePortal, completeAct, continueEndless, endRun, loadArena } from "../src/sim/progression.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";

function clearCurrentArena(s: WorldState): void {
  // Fast-forward: exhaust the plan, nuke everything, step until the portal opens (or act advances)
  const p = s.players[0]; if (!p) throw new Error("player");
  p.nukes = 999; p.hp = 100;
  for (let t = 0; t < 60 * 90; t++) {
    if ((s.phase as string) === "portal_choice") break;
    if (s.phase !== "combat" && s.phase !== "loot_vacuum") break;
    s.wavePlanIndex = s.wavePlan.length;
    const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
    if (s.enemies.length > 0) inp.nuke = true;
    const before = { act: s.actIndex, phase: s.phase };
    stepWorld(s, f);
    if ((s.phase as string) === "portal_choice") break;
    if (s.actIndex !== before.act) break;
    void before;
  }
}

describe("portal & fate temple", () => {
  it("clearing an arena opens the portal; Fate Temple offers 3 and the pick persists into the next arena", () => {
    const s = createWorld(61);
    clearCurrentArena(s);
    expect(s.phase).toBe("portal_choice");
    s.shared.keys = 1; // Fate Temple costs 1 key (portal mockup pricing)
    const rng = new Rng(5);
    expect(choosePortal(s, "fate", rng, [])).toBe(true);
    expect(s.shared.keys).toBe(0);
    expect(s.phase).toBe("fate_temple");
    expect(s.fateOffers.length).toBe(3);
    expect(new Set(s.fateOffers).size).toBe(3);
    const pick = s.fateOffers[0]; if (!pick) throw new Error("offer");
    const arenaBefore = s.arenaIndex;
    expect(chooseFate(s, 0, pick, rng, [])).toBe(true);
    expect(s.players[0]?.fates).toContain(pick);
    expect(s.phase).toBe("combat");
    expect(s.arenaIndex).toBe(arenaBefore + 1);
  });
  it("Next Arena choice skips the temple", () => {
    const s = createWorld(62);
    clearCurrentArena(s);
    const arenaBefore = s.arenaIndex;
    expect(choosePortal(s, "next", new Rng(6), [])).toBe(true);
    expect(s.phase).toBe("combat");
    expect(s.arenaIndex).toBe(arenaBefore + 1);
    expect(s.players[0]?.fates.length).toBe(0);
  });
  it("portal choices are rejected outside portal phase", () => {
    const s = createWorld(63);
    expect(choosePortal(s, "next", new Rng(7), [])).toBe(false);
  });
  it("unaffordable portal choices are rejected and charge nothing (mockup pricing)", () => {
    const s = createWorld(65);
    clearCurrentArena(s);
    expect(s.phase).toBe("portal_choice");
    expect(s.shared.keys).toBe(0);
    expect(choosePortal(s, "fate", new Rng(9), [])).toBe(false);
    expect(choosePortal(s, "vault", new Rng(9), [])).toBe(false);
    expect(s.phase).toBe("portal_choice");
    expect(s.shared.keys).toBe(0);
    s.shared.keys = 1; // enough for the temple, not the vault
    expect(choosePortal(s, "vault", new Rng(9), [])).toBe(false);
    expect(s.shared.keys).toBe(1);
    expect(choosePortal(s, "fate", new Rng(9), [])).toBe(true);
    expect(s.shared.keys).toBe(0);
  });
});

describe("bonus vault", () => {
  it("vault spawns a hoard + guardians; collecting and clearing advances the arena", () => {
    const s = createWorld(64);
    clearCurrentArena(s);
    const arenaBefore = s.arenaIndex;
    s.shared.keys = 2; // Bonus Vault costs 2 keys (portal mockup pricing)
    expect(choosePortal(s, "vault", new Rng(8), [])).toBe(true);
    expect(s.shared.keys).toBe(0);
    expect(s.phase).toBe("bonus_vault");
    expect(s.pickups.length).toBeGreaterThanOrEqual(13);
    expect(s.enemies.filter((e) => e.kind === "runner").length).toBe(4);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.nukes = 99; p.hp = 100;
    for (let t = 0; t < 60 * 60 && s.phase === "bonus_vault"; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      if (s.enemies.length > 0 && t % 20 === 0) inp.nuke = true;
      // Walk the player over any remaining pickups
      const pk = s.pickups[0]; if (pk && s.enemies.length === 0) { p.x = pk.x; p.y = pk.y; }
      stepWorld(s, f);
    }
    expect(s.phase).toBe("combat");
    expect(s.arenaIndex).toBe(arenaBefore + 1);
    expect(s.shared.gems).toBeGreaterThan(0);
  }, 20000);
});

describe("boss & acts & endless", () => {
  it("boss arena spawns an act-scaled boss; killing it completes the act and checkpoints", () => {
    const s = createWorld(65);
    const rng = new Rng(9);
    s.arenaIndex = 5; s.enemies = [];
    loadArena(s, rng, []);
    expect(s.arenaKind).toBe("boss");
    const boss = s.enemies.find((e) => e.kind === "boss");
    expect(boss).toBeDefined();
    expect((boss?.maxHp ?? 0)).toBe(1500 + 700);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.nukes = 99; p.hp = 100;
    let actDone = false;
    for (let t = 0; t < 60 * 60 && !actDone; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      if (s.enemies.length > 0 && t % 15 === 0) inp.nuke = true;
      const evs = stepWorld(s, f);
      if (evs.some((e) => e.type === "ACT_COMPLETED")) actDone = true;
    }
    expect(actDone).toBe(true);
    expect(s.actIndex).toBe(2);
    expect(s.arenaIndex).toBe(0);
    expect(s.lastCheckpointAct).toBe(1);
  }, 20000);
  it("finishing Act 3 WINS the campaign: victory screen first, Endless only by choice", () => {
    const s = createWorld(66);
    const rng = new Rng(10);
    s.actIndex = 3; s.arenaIndex = 5; s.enemies = [];
    loadArena(s, rng, []);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.nukes = 99; p.hp = 100;
    for (let t = 0; t < 60 * 60 && s.phase !== "victory"; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      if (s.enemies.length > 0 && t % 15 === 0) inp.nuke = true;
      stepWorld(s, f);
    }
    // The win is a stop, not a roll-through: still Act 3, campaign flagged won.
    expect(s.phase).toBe("victory");
    expect(s.campaignWon).toBe(true);
    expect(s.actIndex).toBe(3);
    expect(s.lastCheckpointAct).toBe(3);
    expect(s.gameOver).toBe(false);
    // Choice 1: Endless Overdrive — Act 4 starts, checkpoint points at it.
    const rng2 = Rng.fromState(s.rngState);
    expect(continueEndless(s, rng2, [])).toBe(true);
    s.rngState = rng2.state;
    expect(s.actIndex).toBe(4);
    expect(s.phase).toBe("combat");
    expect(s.lastSnapshot?.actIndex).toBe(4);
    expect(s.lastSnapshot?.campaignWon).toBe(true);
  }, 20000);

  it("ending the run at the victory screen closes it as a win, not a death", () => {
    const s = createWorld(68);
    s.actIndex = 3;
    const rng = new Rng(11);
    completeAct(s, rng, []);
    expect(s.phase).toBe("victory");
    expect(endRun(s)).toBe(true);
    expect(s.gameOver).toBe(true);
    expect(s.campaignWon).toBe(true);
    // And the helpers refuse to fire outside the victory phase.
    expect(endRun(s)).toBe(false);
    expect(continueEndless(s, rng, [])).toBe(false);
  });
});

describe("game over", () => {
  it("squad wipe ends the run and freezes the sim", async () => {
    const { spawnEnemy } = await import("../src/sim/combat.js");
    const s = createWorld(67);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const p = s.players[0]; if (!p) throw new Error("player");
    p.hp = 5;
    spawnEnemy(s, "swarmer", p.x, p.y);
    const evs = stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(p.hp).toBe(0);
    expect(s.gameOver).toBe(true);
    expect(evs.some((e) => e.type === "PLAYER_DIED")).toBe(true);
    const tick = s.tick;
    stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(s.tick).toBe(tick); // frozen
  });
});
