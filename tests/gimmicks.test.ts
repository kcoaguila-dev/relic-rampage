import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { detonateBarrel, BARREL_RADIUS } from "../src/sim/combat.js";
import { emptyInputFrame, trapPhaseAt, TRAP_PERIOD_TICKS, type TrapState } from "../src/sim/types.js";
import { ARENAS, loadArenaObstacles } from "../src/data/arenas.js";
import { computeFlowField, worldToTile, tileIndex } from "../src/sim/flowField.js";

describe("explosive relic urns", () => {
  it("detonation damages enemies inside 130px, spares those outside, and emits the event", () => {
    const s = createWorld(501);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const near = spawnEnemy(s, "brute", 500, 500); // brute: 90 hp + 60 shield
    const far = spawnEnemy(s, "swarmer", 500 + BARREL_RADIUS + 120, 500);
    const nearHp = near.hp + near.shieldHp; const farHp = far.hp;
    const evs: ReturnType<typeof stepWorld> = [];
    detonateBarrel(s, evs, 500, 500, s.players[0]);
    expect(evs.some((e) => e.type === "BARREL_EXPLODED")).toBe(true);
    expect(near.hp + near.shieldHp).toBeLessThan(nearHp);
    expect(far.hp).toBe(farHp);
  });

  it("shooting an urn dead detonates it through the real projectile path", () => {
    const s = createWorld(502);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    // Twin-Choke layout (index 0) has an urn at (528, 516); park an enemy on it.
    const urn = s.obstacles.find((o) => o.explosive);
    expect(urn).toBeDefined(); if (!urn) return;
    const cx = urn.x + urn.w / 2, cy = urn.y + urn.h / 2;
    const victim = spawnEnemy(s, "swarmer", cx + 40, cy);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = cx - 220; p.y = cy;
    let exploded = false;
    for (let t = 0; t < 240 && !exploded; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.aimX = 1; inp.aimY = 0; inp.fire = true;
      const evs = stepWorld(s, f);
      if (evs.some((e) => e.type === "BARREL_EXPLODED")) exploded = true;
    }
    expect(exploded).toBe(true);
    expect(s.obstacles.some((o) => o.explosive && o.x === urn.x && o.y === urn.y)).toBe(false);
    expect(victim.hp).toBeLessThan(victim.maxHp);
  });
});

describe("floor traps", () => {
  const trap: TrapState = { x: 912, y: 492, w: 96, h: 96, offset: 0 };
  it("cycle phases: idle 120 -> warn 45 -> active 20, period 185", () => {
    expect(trapPhaseAt(trap, 0)).toBe("idle");
    expect(trapPhaseAt(trap, 119)).toBe("idle");
    expect(trapPhaseAt(trap, 120)).toBe("warn");
    expect(trapPhaseAt(trap, 164)).toBe("warn");
    expect(trapPhaseAt(trap, 165)).toBe("active");
    expect(trapPhaseAt(trap, 184)).toBe("active");
    expect(trapPhaseAt(trap, TRAP_PERIOD_TICKS)).toBe("idle");
  });

  it("active trap burns enemies standing on the plate", () => {
    const s = createWorld(503);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER; // director idle, plan intact: phase stays combat
    s.traps = [{ x: 240, y: 240, w: 96, h: 96, offset: 0 }]; // far from the player: no contact damage noise
    const e = spawnEnemy(s, "brute", 288, 288);
    const eHp = e.hp + e.shieldHp;
    s.tick = 160; // active window is 165..184
    for (let t = 0; t < 25; t++) {
      e.x = 288; e.y = 288; // pin the brute on the plate
      stepWorld(s, emptyInputFrame(s.tick, 1));
    }
    expect(e.hp + e.shieldHp).toBeLessThan(eHp);
  });

  it("active trap hurts a standing player exactly once per window", () => {
    const s = createWorld(506);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER; // director idle, plan intact: phase stays combat
    s.traps = [{ ...trap }];
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 960; p.y = 540;
    s.tick = 160;
    let playerHurts = 0;
    for (let t = 0; t < 25; t++) {
      p.x = 960; p.y = 540; // stand on the plate, no enemies around
      const evs = stepWorld(s, emptyInputFrame(s.tick, 1));
      playerHurts += evs.filter((ev) => ev.type === "PLAYER_HURT").length;
    }
    expect(playerHurts).toBe(1); // 30-tick i-frames cover the whole 20-tick window
    expect(p.hp).toBe(90);
  });

  it("dash i-frames make a player immune to the active trap", () => {
    const s = createWorld(504);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    s.traps = [{ ...trap }];
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = 960; p.y = 540;
    s.tick = 165; // first active tick
    p.iframeTicks = 30; // as if mid-dash for the whole window
    for (let t = 0; t < 20; t++) {
      p.x = 960; p.y = 540; p.iframeTicks = Math.max(p.iframeTicks, 5);
      stepWorld(s, emptyInputFrame(s.tick, 1));
    }
    expect(p.hp).toBe(100);
  });
});

describe("elites & splitters (content iteration B)", () => {
  it("a killed splitter bursts into exactly two minis", () => {
    const s = createWorld(601);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const sp = spawnEnemy(s, "splitter", 700, 300);
    const evs: ReturnType<typeof stepWorld> = [];
    detonateBarrel(s, evs, 700, 300, undefined);
    expect(sp.hp).toBeLessThanOrEqual(0);
    const minis = s.enemies.filter((e) => e.kind === "mini");
    expect(minis.length).toBe(2);
    expect(minis.every((m) => m.hp === m.maxHp && !m.elite)).toBe(true);
  });

  it("the director promotes spawn slot 6 (stage >= 2) to an elite", () => {
    const s = createWorld(602);
    s.arenaIndex = 2; // global stage 2: elites + splitters unlocked
    s.wavePlan = Array.from({ length: 20 }, () => "brute");
    s.wavePlanIndex = 0;
    s.nextSpawnTick = 0;
    const order = new Map<number, boolean>();
    for (let t = 0; t < 900 && order.size < 8; t++) {
      stepWorld(s, emptyInputFrame(s.tick, 1));
      for (const e of s.enemies) if (!order.has(e.id)) order.set(e.id, e.elite);
    }
    const flags = [...order.values()];
    expect(flags.length).toBeGreaterThanOrEqual(7);
    expect(flags[6]).toBe(true);
    expect(flags.filter(Boolean).length).toBe(1);
    const elite = s.enemies.find((e) => e.elite);
    expect(elite).toBeDefined();
    expect(elite?.maxHp).toBe(792); // 240 base × 3 elite × 1.1 act HP scaling (arena 3)
  });

  it("an elite kill pays 5x score and drops a guaranteed key", () => {
    const s = createWorld(603);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const p = s.players[0]; if (!p) throw new Error("player");
    const e = spawnEnemy(s, "runner", p.x + 130, p.y, true);
    e.hp = 5; // one bullet finishes it
    const score0 = s.shared.score;
    for (let t = 0; t < 90 && e.hp > 0; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.aimX = 1; inp.aimY = 0; inp.fire = true;
      stepWorld(s, f);
    }
    expect(e.hp).toBeLessThanOrEqual(0);
    expect(s.shared.score - score0).toBeGreaterThanOrEqual(500);
    expect(s.pickups.some((pk) => pk.kind === "gem" && pk.value === 5)).toBe(true); // elite gem cache
  });
});

describe("arena layouts", () => {
  it("all layouts: spawn clear, traps off obstacles, every gate reaches the centre", () => {
    const gates: Array<readonly [number, number]> = [
      [60, 60], [1860, 60], [60, 1020], [1860, 1020],
      [960, 60], [960, 1020], [60, 540], [1860, 540],
    ];
    for (let li = 0; li < ARENAS.length; li++) {
      const layout = ARENAS[li]; if (!layout) throw new Error("layout");
      const obstacles = loadArenaObstacles(li);
      // Centre spawn tile is walkable
      const dist = computeFlowField([worldToTile(960, 540)], obstacles);
      const [ctx, cty] = worldToTile(960, 540);
      expect(dist[tileIndex(ctx, cty)], `${layout.id} centre blocked`).toBe(0);
      // Every spawn gate can path to the centre
      for (const [gx, gy] of gates) {
        const [tx, ty] = worldToTile(gx, gy);
        expect(dist[tileIndex(tx, ty)], `${layout.id} gate ${gx},${gy} unreachable`).toBeGreaterThanOrEqual(0);
      }
      // Traps never sit inside an obstacle
      for (const t of layout.traps) {
        for (const o of layout.obstacles) {
          const overlap = t.x < o.x + o.w && t.x + t.w > o.x && t.y < o.y + o.h && t.y + t.h > o.y;
          expect(overlap, `${layout.id} trap overlaps obstacle`).toBe(false);
        }
      }
      // Every layout carries at least one explosive urn
      expect(layout.obstacles.some((o) => o.explosive), `${layout.id} has an urn`).toBe(true);
      // All geometry tile-aligned: a mid-tile edge makes the flow field's
      // centre-sampled blocked test disagree with collision (wedge bug).
      for (const o of layout.obstacles) {
        expect([o.x % 48, o.y % 48, o.w % 48, o.h % 48], `${layout.id} obstacle not tile-aligned`).toEqual([0, 0, 0, 0]);
      }
      for (const t of layout.traps) {
        expect([t.x % 48, t.y % 48], `${layout.id} trap not tile-aligned`).toEqual([0, 0]);
      }
    }
  });

  it("burst spawning: telegraph precedes a 5-10 cluster from 2-3 gates", () => {
    const s = createWorld(505);
    let telegraphs = 0; let spawnedAtOnce = 0;
    for (let t = 0; t < 400 && spawnedAtOnce === 0; t++) {
      const before = s.enemies.length;
      const evs = stepWorld(s, emptyInputFrame(s.tick, 1));
      telegraphs += evs.filter((e) => e.type === "SPAWN_TELEGRAPH").length;
      if (s.enemies.length > before) spawnedAtOnce = s.enemies.length - before;
    }
    expect(telegraphs).toBeGreaterThanOrEqual(2);
    expect(telegraphs).toBeLessThanOrEqual(3);
    expect(spawnedAtOnce).toBeGreaterThanOrEqual(5);
    expect(spawnedAtOnce).toBeLessThanOrEqual(10);
  });
});
