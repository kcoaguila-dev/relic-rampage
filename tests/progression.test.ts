import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { BOSS_ARENA_INDEX, completeAct, continueEndless, endRun, loadArena } from "../src/sim/progression.js";
import { buyShopItem, enterShop, leaveShop, rerollCost, rerollShop, toggleShopLock, VAULT_PRICE } from "../src/sim/shop.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";

function clearCurrentArena(s: WorldState): void {
  // Fast-forward: exhaust the plan, nuke everything, step until the shop opens (or act advances)
  const p = s.players[0]; if (!p) throw new Error("player");
  p.nukes = 999; p.hp = 100;
  for (let t = 0; t < 60 * 90; t++) {
    if (s.phase === "shop") break;
    if (s.phase !== "combat" && s.phase !== "loot_vacuum") break;
    s.wavePlanIndex = s.wavePlan.length;
    const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
    if (s.enemies.length > 0) inp.nuke = true;
    const before = { act: s.actIndex, phase: s.phase };
    stepWorld(s, f);
    if ((s.phase as string) === "shop") break;
    if (s.actIndex !== before.act) break;
    void before;
  }
}

describe("shop (replaces portal & fate temple)", () => {
  it("clearing an arena opens the shop with 4 distinct slots; leaving advances the arena", () => {
    const s = createWorld(61);
    clearCurrentArena(s);
    expect(s.phase).toBe("shop");
    expect(s.shopStock.length).toBe(4);
    expect(new Set(s.shopStock.map((i) => i.itemId)).size).toBe(4);
    const arenaBefore = s.arenaIndex;
    expect(leaveShop(s, "next", new Rng(6), [])).toBe(true);
    expect(s.phase).toBe("combat");
    expect(s.arenaIndex).toBe(arenaBefore + 1);
  });
  it("buying applies the team upgrade and charges gems; sold slots stay sold", () => {
    const s = createWorld(62);
    s.phase = "shop";
    s.shopStock = [{ itemId: "damage", price: 30, sold: false, locked: false }];
    s.shared.gems = 50;
    expect(buyShopItem(s, 0, [])).toBe(true);
    expect(s.shared.gems).toBe(20);
    expect(s.shared.damageMul).toBeCloseTo(1.10);
    expect(s.shopStock[0]?.sold).toBe(true);
    expect(buyShopItem(s, 0, [])).toBe(false); // already sold
    expect(s.shared.gems).toBe(20);
  });
  it("unaffordable buys and vault entries are rejected and charge nothing", () => {
    const s = createWorld(65);
    clearCurrentArena(s);
    expect(s.phase).toBe("shop");
    s.shared.gems = 5;
    const pricey = s.shopStock.findIndex((i) => i.price > 5);
    if (pricey >= 0) expect(buyShopItem(s, pricey, [])).toBe(false);
    expect(leaveShop(s, "vault", new Rng(9), [])).toBe(false);
    expect(s.phase).toBe("shop");
    expect(s.shared.gems).toBe(5);
    s.shared.gems = VAULT_PRICE;
    expect(leaveShop(s, "vault", new Rng(9), [])).toBe(true);
    expect(s.shared.gems).toBe(0);
    expect(s.phase).toBe("bonus_vault");
  });
  it("shop actions are rejected outside the shop phase", () => {
    const s = createWorld(63);
    expect(buyShopItem(s, 0, [])).toBe(false);
    expect(rerollShop(s, new Rng(7))).toBe(false);
    expect(leaveShop(s, "next", new Rng(7), [])).toBe(false);
  });
  it("reroll ladder escalates within a visit and resets at the next shop", () => {
    const s = createWorld(64);
    s.arenaIndex = 3;
    enterShop(s, new Rng(1));
    const first = rerollCost(s);
    s.shared.gems = 1000;
    expect(rerollShop(s, new Rng(2))).toBe(true);
    expect(rerollCost(s)).toBeGreaterThan(first);
    expect(s.shared.gems).toBe(1000 - first);
    enterShop(s, new Rng(3)); // next visit
    expect(s.shopRerolls).toBe(0);
    expect(rerollCost(s)).toBe(first);
  });
  it("locked items keep their slot and price across rerolls and shop visits", () => {
    const s = createWorld(66);
    s.arenaIndex = 2;
    enterShop(s, new Rng(4));
    const lockedIdx = 1;
    const lockedItem = s.shopStock[lockedIdx]; if (!lockedItem) throw new Error("stock");
    expect(toggleShopLock(s, lockedIdx)).toBe(true);
    s.shared.gems = 1000;
    expect(rerollShop(s, new Rng(5))).toBe(true);
    expect(s.shopStock.some((i) => i.itemId === lockedItem.itemId && i.price === lockedItem.price && i.locked)).toBe(true);
    enterShop(s, new Rng(6)); // next visit: the lock survives
    expect(s.shopStock.some((i) => i.itemId === lockedItem.itemId && i.price === lockedItem.price && i.locked)).toBe(true);
  });
});

describe("bonus vault", () => {
  it("vault spawns a hoard + guardians; collecting and clearing advances the arena", () => {
    const s = createWorld(64);
    clearCurrentArena(s);
    const arenaBefore = s.arenaIndex;
    s.shared.gems = VAULT_PRICE;
    expect(leaveShop(s, "vault", new Rng(8), [])).toBe(true);
    expect(s.shared.gems).toBe(0);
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
    s.arenaIndex = BOSS_ARENA_INDEX; s.enemies = [];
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
    s.actIndex = 3; s.arenaIndex = BOSS_ARENA_INDEX; s.enemies = [];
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
    p.shields = 0; // no Life: this death ends the run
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
