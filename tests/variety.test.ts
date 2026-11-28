import { describe, expect, it } from "vitest";
import { ARENAS, arenaFlavorFor, type ArenaFlavor } from "../src/data/arenas.js";
import { layoutIndexFor, loadArena } from "../src/sim/progression.js";
import { createWorld } from "../src/sim/step.js";
import { Rng } from "../src/sim/rng.js";
import { ARENAS_PER_ACT, BOSS_ARENA_INDEX } from "../src/sim/types.js";
import { enrageSpeedMultiplier } from "../src/sim/waveDirector.js";
import { handleKillDrops } from "../src/sim/economy.js";

/** The anti-repetition pass: 8 layouts in per-act rotation, per-arena
 *  flavors rolled from the run seed. Everything here is a pure function
 *  of (seed, act, arena) so snapshots and lockstep re-derive it. */
describe("layout variety", () => {
  it("ships 8 layouts; every act visits all of them, in an order that rotates per act", () => {
    expect(ARENAS.length).toBe(8);
    const orders: string[] = [];
    for (let act = 1; act <= 3; act++) {
      const picks = Array.from({ length: ARENAS_PER_ACT }, (_, arena) => layoutIndexFor(act, arena));
      expect(new Set(picks).size).toBe(ARENAS_PER_ACT);
      orders.push(picks.join(","));
    }
    expect(orders[0]).not.toBe(orders[1]);
    expect(orders[1]).not.toBe(orders[2]);
  });

  it("every layout + flavor combination keeps obstacles tile-aligned, non-overlapping, spawn clear", () => {
    for (let seed = 1; seed <= 30; seed++) {
      for (let act = 1; act <= 3; act++) {
        for (let arena = 0; arena < ARENAS_PER_ACT; arena++) {
          const s = createWorld(seed);
          s.actIndex = act; s.arenaIndex = arena;
          loadArena(s, new Rng(seed), []);
          for (const o of s.obstacles) {
            expect(o.x % 48, `seed ${seed} act ${act} arena ${arena}`).toBe(0);
            expect(o.y % 48).toBe(0);
            expect(o.w % 48).toBe(0);
            expect(o.h % 48).toBe(0);
            // Centre spawn (960,540) is never inside an obstacle.
            expect(960 >= o.x && 960 < o.x + o.w && 540 >= o.y && 540 < o.y + o.h).toBe(false);
          }
          for (let i = 0; i < s.obstacles.length; i++) {
            for (let j = i + 1; j < s.obstacles.length; j++) {
              const a = s.obstacles[i]!, b = s.obstacles[j]!;
              const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
              expect(overlap, `seed ${seed} act ${act} arena ${arena}: obstacles ${i}/${j} overlap`).toBe(false);
            }
          }
          for (const t of s.traps) {
            expect(t.x % 48).toBe(0);
            expect(t.y % 48).toBe(0);
            for (const o of s.obstacles) {
              const overlap = t.x < o.x + o.w && o.x < t.x + t.w && t.y < o.y + o.h && o.y < t.y + t.h;
              expect(overlap, `seed ${seed} act ${act} arena ${arena}: trap on obstacle`).toBe(false);
            }
          }
        }
      }
    }
  });
});

describe("arena flavors", () => {
  it("are deterministic, never on boss arenas, and cover all five kinds across seeds", () => {
    const seen = new Set<ArenaFlavor | null>();
    for (let seed = 1; seed <= 60; seed++) {
      for (let act = 1; act <= 3; act++) {
        for (let arena = 0; arena < ARENAS_PER_ACT; arena++) {
          const f = arenaFlavorFor(seed, act, arena);
          expect(arenaFlavorFor(seed, act, arena)).toBe(f);
          if (arena === BOSS_ARENA_INDEX) expect(f).toBeNull();
          seen.add(f);
        }
      }
    }
    for (const kind of ["urns", "traps", "surge", "haste", "bounty"] as const) expect(seen.has(kind)).toBe(true);
    expect(seen.has(null)).toBe(true);
  });

  it("urns flavor adds explosive urns beyond the layout's own; traps flavor adds plates", () => {
    let urnChecked = false, trapChecked = false;
    for (let seed = 1; seed <= 80 && !(urnChecked && trapChecked); seed++) {
      for (let arena = 0; arena < ARENAS_PER_ACT; arena++) {
        const flavor = arenaFlavorFor(seed, 1, arena);
        if (flavor !== "urns" && flavor !== "traps") continue;
        const s = createWorld(seed);
        s.actIndex = 1; s.arenaIndex = arena;
        loadArena(s, new Rng(seed), []);
        const layout = ARENAS[layoutIndexFor(1, arena)]!;
        if (flavor === "urns") {
          const baseUrns = layout.obstacles.filter((o) => o.explosive).length;
          expect(s.obstacles.filter((o) => o.explosive).length).toBeGreaterThan(baseUrns);
          urnChecked = true;
        } else {
          expect(s.traps.length).toBeGreaterThan(layout.traps.length);
          trapChecked = true;
        }
      }
    }
    expect(urnChecked).toBe(true);
    expect(trapChecked).toBe(true);
  });

  it("haste flavor raises the speed multiplier from tick 0; bounty pays milestone gems twice as often", () => {
    let hasteSeed = -1, plainSeed = -1, bountySeed = -1;
    for (let seed = 1; seed <= 120; seed++) {
      const f = arenaFlavorFor(seed, 1, 0);
      if (f === "haste" && hasteSeed < 0) hasteSeed = seed;
      if (f === null && plainSeed < 0) plainSeed = seed;
      if (f === "bounty" && bountySeed < 0) bountySeed = seed;
    }
    expect(hasteSeed).toBeGreaterThan(0);
    expect(plainSeed).toBeGreaterThan(0);
    expect(bountySeed).toBeGreaterThan(0);
    const haste = createWorld(hasteSeed); haste.actIndex = 1; haste.arenaIndex = 0;
    const plain = createWorld(plainSeed); plain.actIndex = 1; plain.arenaIndex = 0;
    expect(enrageSpeedMultiplier(haste)).toBeGreaterThan(enrageSpeedMultiplier(plain));

    const bounty = createWorld(bountySeed); bounty.actIndex = 1; bounty.arenaIndex = 0;
    bounty.shared.totalKills = 9; // next kill is the 10th
    const before = bounty.pickups.length;
    handleKillDrops(bounty, 500, 500, (n) => n - 1, () => 0);
    // 10th kill in a bounty arena: base gem + value-5 milestone gem.
    expect(bounty.pickups.length).toBe(before + 2);
    expect(bounty.pickups.some((p) => p.kind === "gem" && p.value === 5)).toBe(true);
    const plainWorld = createWorld(plainSeed); plainWorld.actIndex = 1; plainWorld.arenaIndex = 0;
    plainWorld.shared.totalKills = 9;
    handleKillDrops(plainWorld, 500, 500, (n) => n - 1, () => 0);
    expect(plainWorld.pickups.some((p) => p.kind === "gem" && p.value === 5)).toBe(false);
  });
});
