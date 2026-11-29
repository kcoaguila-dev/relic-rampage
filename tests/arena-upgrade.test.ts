import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { loadArena } from "../src/sim/progression.js";
import { Rng } from "../src/sim/rng.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { spawnGatesFor } from "../src/sim/waveDirector.js";
import { computeFlowField, worldToTile, GRID_COLS } from "../src/sim/flowField.js";
import { arenaInset } from "../src/data/arenas.js";
import {
  ARENA_HEIGHT, ARENA_WIDTH, ARENAS_PER_ACT, BOSS_ARENA_INDEX,
  emptyInputFrame, onRunePad, type InputFrame, type WorldState,
} from "../src/sim/types.js";

/** Director isolation: leave the plan intact, never spawn from it, and
 *  park a live decoy far away so the arena never reads as cleared. */
function arenaWith(seed = 42): WorldState {
  const s = createWorld(seed, 1);
  s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
  const decoy = spawnEnemy(s, "swarmer", 250, 880);
  decoy.speed = 0;
  return s;
}
const idle = (s: WorldState): InputFrame => emptyInputFrame(s.tick, s.players.length);
function firingDown(s: WorldState): InputFrame {
  const f = emptyInputFrame(s.tick, s.players.length);
  const p = f.players[0]; if (p) { p.fire = true; p.aimX = 0; p.aimY = 1; }
  return f;
}
function firingRight(s: WorldState): InputFrame {
  const f = emptyInputFrame(s.tick, s.players.length);
  const p = f.players[0]; if (p) { p.fire = true; p.aimX = 1; p.aimY = 0; }
  return f;
}

describe("inset playable bounds (perimeter walls)", () => {
  it("every act/arena gets the right stone ring, with traps and pads strictly inside it", () => {
    for (let act = 1; act <= 3; act++) {
      for (let arena = 0; arena < ARENAS_PER_ACT; arena++) {
        const s = createWorld(7);
        s.actIndex = act; s.arenaIndex = arena;
        loadArena(s, new Rng(7), []);
        const boss = arena === BOSS_ARENA_INDEX;
        const inset = arenaInset(boss);
        expect(inset).toBe(boss ? 48 : 144);
        // The first four obstacles are the perimeter ring.
        const ring = s.obstacles.slice(0, 4);
        expect(ring.every((o) => !o.destructible)).toBe(true);
        // The top wall is always 144 (HUD safe zone), even on boss
        // arenas whose other sides use the thinner inset.
        expect(ring[0]).toMatchObject({ x: 0, y: 0, w: ARENA_WIDTH, h: 144 });
        expect(ring[1]).toMatchObject({ x: 0, y: ARENA_HEIGHT - inset - 24, w: ARENA_WIDTH, h: inset });
        expect(ring[2]).toMatchObject({ x: 0, y: 144, w: inset, h: ARENA_HEIGHT - inset - 24 - 144 });
        expect(ring[3]).toMatchObject({ x: ARENA_WIDTH - inset, y: 144, w: inset, h: ARENA_HEIGHT - inset - 24 - 144 });
        for (const t of s.traps) {
          expect(t.x).toBeGreaterThanOrEqual(inset);
          expect(t.y).toBeGreaterThanOrEqual(144); // HUD safe zone (top wall)
          expect(t.x + t.w).toBeLessThanOrEqual(ARENA_WIDTH - inset);
          expect(t.y + t.h).toBeLessThanOrEqual(ARENA_HEIGHT - inset);
        }
        for (const pad of s.runePads) {
          expect(pad.x - pad.radius).toBeGreaterThanOrEqual(inset);
          expect(pad.y - pad.radius).toBeGreaterThanOrEqual(144);
          expect(pad.x + pad.radius).toBeLessThanOrEqual(ARENA_WIDTH - inset);
          expect(pad.y + pad.radius).toBeLessThanOrEqual(ARENA_HEIGHT - inset);
        }
      }
    }
  });

  it("spawn gates sit inside the bounds and every gate, trap and pad is reachable from the centre spawn", () => {
    for (let act = 1; act <= 3; act++) {
      for (let arena = 0; arena < ARENAS_PER_ACT; arena++) {
        const s = createWorld(11);
        s.actIndex = act; s.arenaIndex = arena;
        loadArena(s, new Rng(11), []);
        const inset = arenaInset(arena === BOSS_ARENA_INDEX);
        const flow = computeFlowField([worldToTile(960, 540)], s.obstacles);
        const reachable = (x: number, y: number): boolean => {
          const [tx, ty] = worldToTile(x, y);
          return (flow[ty * GRID_COLS + tx] ?? -1) !== -1;
        };
        for (const [gx, gy] of spawnGatesFor(s)) {
          expect(gx).toBeGreaterThan(inset);
          expect(gy).toBeGreaterThan(inset);
          expect(gx).toBeLessThan(ARENA_WIDTH - inset);
          expect(gy).toBeLessThan(ARENA_HEIGHT - inset);
          expect(reachable(gx, gy), `act ${act} arena ${arena} gate ${gx},${gy}`).toBe(true);
        }
        for (const t of s.traps) expect(reachable(t.x + t.w / 2, t.y + t.h / 2), `act ${act} arena ${arena} trap`).toBe(true);
        for (const pad of s.runePads) expect(reachable(pad.x, pad.y), `act ${act} arena ${arena} pad`).toBe(true);
      }
    }
  });
});

describe("crate micro-loot", () => {
  function smashCrate(seed: number): { s: WorldState; smashed: boolean } {
    const s = arenaWith(seed);
    const p = s.players[0]; if (!p) throw new Error("player");
    const crate = s.obstacles.find((o) => o.destructible && !o.explosive);
    if (!crate) throw new Error("no crate in layout 0");
    crate.hp = 1;
    p.x = crate.x + crate.w / 2; p.y = crate.y - 240;
    let smashed = false;
    for (let i = 0; i < 90 && !smashed; i++) {
      const evs = stepWorld(s, firingDown(s));
      if (evs.some((e) => e.type === "CRATE_SMASHED")) smashed = true;
    }
    return { s, smashed };
  }

  it("a smashed crate spills 1-2 gems, deterministically", () => {
    const a = smashCrate(42);
    expect(a.smashed).toBe(true);
    const gemsA = a.s.pickups.filter((pk) => pk.kind === "gem");
    expect(gemsA.length).toBeGreaterThanOrEqual(1);
    expect(gemsA.length).toBeLessThanOrEqual(2);
    expect(a.s.obstacles.some((o) => o.destructible && !o.explosive && o.x === 432 && o.y === 480)).toBe(false);
    const b = smashCrate(42);
    const gemsB = b.s.pickups.filter((pk) => pk.kind === "gem");
    expect(gemsB.map((g) => [g.x, g.y])).toEqual(gemsA.map((g) => [g.x, g.y]));
  });

  it("across many crates, ~5% drop a heart and gems are always 1-2", () => {
    let hearts = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const { s, smashed } = smashCrate(seed);
      expect(smashed).toBe(true);
      const gems = s.pickups.filter((pk) => pk.kind === "gem").length;
      expect(gems).toBeGreaterThanOrEqual(1);
      expect(gems).toBeLessThanOrEqual(2);
      hearts += s.pickups.filter((pk) => pk.kind === "heart").length;
    }
    expect(hearts).toBeGreaterThanOrEqual(1);
    expect(hearts).toBeLessThanOrEqual(20);
  });
});

describe("dash vs the perimeter ring (soft-lock regression)", () => {
  function dashInput(s: WorldState, mx: number, my: number): InputFrame {
    const f = emptyInputFrame(s.tick, s.players.length);
    const p = f.players[0]; if (p) { p.moveX = mx; p.moveY = my; p.dash = true; }
    return f;
  }
  function moveInput(s: WorldState, mx: number, my: number): InputFrame {
    const f = emptyInputFrame(s.tick, s.players.length);
    const p = f.players[0]; if (p) { p.moveX = mx; p.moveY = my; }
    return f;
  }

  it("a dash into the stone ring stops at its face — the player never ends up inside the wall", () => {
    const s = arenaWith(42);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 960; p.y = 220;
    stepWorld(s, dashInput(s, 0, -1));
    for (let i = 0; i < 14; i++) stepWorld(s, idle(s));
    // Stopped at the wall's inner face (144 + radius 20), not through it.
    expect(p.y).toBeGreaterThanOrEqual(163);
    expect(p.y).toBeLessThan(230);
    // And can simply walk away again (not trapped in the band).
    for (let i = 0; i < 10; i++) stepWorld(s, moveInput(s, 0, 1));
    expect(p.y).toBeGreaterThan(200);
  });

  it("a dash still passes through destructible low cover", () => {
    const s = arenaWith(42);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 480; p.y = 380; // crate at (432,480,96,96) directly below
    stepWorld(s, dashInput(s, 0, 1));
    for (let i = 0; i < 14; i++) stepWorld(s, idle(s));
    expect(p.y).toBeGreaterThan(576); // crossed the crate, ejected past its far face
  });

  it("an entity whose centre lands inside a wall ejects through the nearest face", () => {
    const s = arenaWith(42);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 655; p.y = 300; // inside the choke wall (624..672), nearer its right face
    stepWorld(s, idle(s));
    expect(Math.abs(p.x - 692)).toBeLessThan(1.5);
  });
});

describe("consecrated rune pads", () => {
  it("onRunePad reads the layout's pad (twin-choke centre)", () => {
    const s = createWorld(42, 1);
    expect(s.runePads.length).toBe(1);
    expect(onRunePad(s, 960, 528)).toBe(true);
    expect(onRunePad(s, 960 + 100, 528)).toBe(false);
  });

  it("standing on the pad fires ~25% faster", () => {
    const shots = (onPad: boolean): number => {
      const s = arenaWith(42);
      const p = s.players[0]; if (!p) throw new Error("player");
      if (onPad) { p.x = 960; p.y = 528; } else { p.x = 300; p.y = 300; }
      expect(onRunePad(s, p.x, p.y)).toBe(onPad);
      const before = s.nextEntityId;
      for (let i = 0; i < 240; i++) stepWorld(s, firingRight(s));
      return s.nextEntityId - before;
    };
    const off = shots(false);
    const on = shots(true);
    expect(off).toBeGreaterThan(10);
    expect(on).toBeGreaterThan(off * 1.15);
  });

  it("standing on the pad recharges dash ~35% faster", () => {
    const ticksToRecharge = (onPad: boolean): number => {
      const s = arenaWith(42);
      const p = s.players[0]; if (!p) throw new Error("player");
      if (onPad) { p.x = 960; p.y = 528; } else { p.x = 300; p.y = 300; }
      p.dashCharges = 1; p.dashCooldownTicks = 0;
      let ticks = 0;
      while (p.dashCharges < 2 && ticks < 300) { stepWorld(s, idle(s)); ticks++; }
      return ticks;
    };
    const off = ticksToRecharge(false);
    const on = ticksToRecharge(true);
    expect(off).toBeGreaterThan(100);
    expect(on).toBeLessThan(off * 0.85);
  });
});
