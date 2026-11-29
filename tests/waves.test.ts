import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { aliveCap, buildWavePlan, enrageSpeedMultiplier, maxActiveEnemies, spawnIntervalTicks, waveBudget, MAX_ENEMY_PROJECTILES } from "../src/sim/waveDirector.js";
import { Rng } from "../src/sim/rng.js";
import { ENEMIES } from "../src/data/enemies.js";
import { ARENAS } from "../src/data/arenas.js";
import { emptyInputFrame } from "../src/sim/types.js";

describe("wave director", () => {
  it("budget formula matches the plan: 25 + (act-1)*45 + arena*12", () => {
    expect(waveBudget(1, 0)).toBe(25);
    expect(waveBudget(1, 4)).toBe(73);
    expect(waveBudget(2, 0)).toBe(70);
    expect(waveBudget(3, 5)).toBe(25 + 90 + 60);
  });
  it("plan spends (nearly) the whole budget and is deterministic", () => {
    const a = buildWavePlan(new Rng(7), 2, 3);
    const b = buildWavePlan(new Rng(7), 2, 3);
    expect(a).toEqual(b);
    const spent = a.reduce((s, k) => s + (ENEMIES[k]?.cost ?? 0), 0);
    expect(spent).toBeLessThanOrEqual(waveBudget(2, 3));
    expect(spent).toBeGreaterThan(waveBudget(2, 3) - 10);
    expect(a.filter((k) => k === "totem").length).toBeLessThanOrEqual(2);
  });
  it("hazard caps match the plan", () => {
    expect(MAX_ENEMY_PROJECTILES).toBe(32);
    expect(maxActiveEnemies(1)).toBe(160);
    expect(maxActiveEnemies(3)).toBe(240);
  });
  it("director spawns the plan over time and clears the arena into vacuum + next arena", () => {
    const s = createWorld(41);
    expect(s.wavePlan.length).toBeGreaterThan(5);
    let cleared = false;
    for (let t = 0; t < 60 * 120 && !cleared; t++) {
      const p = s.players[0]; if (!p) throw new Error("player");
      p.nukes = 99; p.hp = 100;
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      if (s.enemies.length > 0 && t % 30 === 0) inp.nuke = true;
      const evs = stepWorld(s, f);
      if (evs.some((e) => e.type === "ARENA_CLEARED")) cleared = true;
    }
    expect(cleared).toBe(true);
  }, 30000);
});

describe("soft enrage", () => {
  it("no enrage before 90s, +15% per 15s after", () => {
    const s = createWorld(42);
    s.arenaTimeTicks = 89 * 60; expect(enrageSpeedMultiplier(s)).toBe(1);
    s.arenaTimeTicks = 90 * 60; expect(enrageSpeedMultiplier(s)).toBeCloseTo(1);
    s.arenaTimeTicks = 105 * 60; expect(enrageSpeedMultiplier(s)).toBeCloseTo(1.15);
    s.arenaTimeTicks = 135 * 60; expect(enrageSpeedMultiplier(s)).toBeCloseTo(1.45);
  });
});

describe("enemy roster", () => {
  it("all 5 archetypes spawn with table stats", () => {
    const s = createWorld(43);
    for (const kind of ["swarmer", "runner", "spitter", "brute", "totem"]) {
      const e = spawnEnemy(s, kind, 300, 300);
      expect(e.hp).toBe(ENEMIES[kind]?.hp);
      expect(e.radius).toBe(ENEMIES[kind]?.radius);
    }
    const brute = s.enemies.find((e) => e.kind === "brute");
    expect(brute?.shieldHp).toBe(60);
  });
  it("spitter shoots enemy projectiles at the player (capped, damaging)", () => {
    const s = createWorld(44); const p = s.players[0]; if (!p) throw new Error("player");
    s.nextSpawnTick = 999999999; // isolate: director never spawns, plan never exhausts
    const sp = spawnEnemy(s, "spitter", p.x - 260, p.y); // west of P1: a clear line through the choke gap
    sp.shootCooldownTicks = 0;
    let sawProjectile = false;
    for (let t = 0; t < 30; t++) {
      stepWorld(s, emptyInputFrame(s.tick, 1));
      if (s.projectiles.some((pr) => pr.lifeTicks > 0 && !pr.friendly)) sawProjectile = true;
    }
    expect(sawProjectile).toBe(true);
    const enemyShots = s.projectiles.filter((pr) => !pr.friendly && pr.lifeTicks > 0).length;
    expect(enemyShots).toBeLessThanOrEqual(MAX_ENEMY_PROJECTILES);
  });
  it("brute shield absorbs damage before HP", () => {
    const s = createWorld(45); const p = s.players[0]; if (!p) throw new Error("player");
    s.nextSpawnTick = 999999999; // isolate: director never spawns, plan never exhausts
    const brute = spawnEnemy(s, "brute", p.x + 100, p.y);
    const hp0 = brute.hp, sh0 = brute.shieldHp;
    for (let t = 0; t < 200 && brute.shieldHp === sh0; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.fire = true; inp.aimX = 1; inp.aimY = 0;
      const live = s.enemies.find((e) => e.id === brute.id); if (live) { live.x = p.x + 100; live.y = p.y; }
      stepWorld(s, f);
    }
    const live = s.enemies.find((e) => e.id === brute.id);
    expect(live).toBeDefined();
    expect(live?.shieldHp).toBeLessThan(sh0);
    expect(live?.hp).toBe(hp0); // shield soaked the first hits entirely
  });
  it("totem spawns swarmers and stays put", () => {
    const s = createWorld(46);
    s.nextSpawnTick = 999999999; // isolate: director never spawns, plan never exhausts
    const totem = spawnEnemy(s, "totem", 500, 500);
    totem.spawnCooldownTicks = 0;
    const x0 = totem.x, y0 = totem.y;
    stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(s.enemies.some((e) => e.kind === "swarmer")).toBe(true);
    const live = s.enemies.find((e) => e.id === totem.id);
    expect(live?.x).toBe(x0); expect(live?.y).toBe(y0);
  });
  it("runner is faster than swarmer", () => {
    expect(ENEMIES["runner"]?.speed).toBeGreaterThan(ENEMIES["swarmer"]?.speed ?? 0);
  });
});

describe("destructible arenas", () => {
  it("ships 8 distinct layouts", () => {
    expect(ARENAS.length).toBe(8);
    expect(new Set(ARENAS.map((a) => a.id)).size).toBe(8);
    for (const a of ARENAS) expect(a.obstacles.length).toBeGreaterThanOrEqual(4);
  });
  it("shooting destructible cover destroys it and it stops blocking", () => {
    const s = createWorld(47); const p = s.players[0]; if (!p) throw new Error("player");
    s.nextSpawnTick = 999999999; // isolate: director never spawns, plan never exhausts
    // Twin-Choke (layout 0) has a destructible crate at (432,480,96,96). Stand west of it, shoot east into it.
    p.x = 350; p.y = 528;
    const before = s.obstacles.length;
    for (let t = 0; t < 600 && s.obstacles.length === before; t++) {
      const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.fire = true; inp.aimX = 1; inp.aimY = 0;
      stepWorld(s, f);
    }
    expect(s.obstacles.length).toBe(before - 1);
  });
});

describe("onboarding gating (difficulty pass)", () => {
  it("arena 1 contains swarmers, runners and spitters — no brutes or totems", () => {
    for (const seed of [1, 7, 42, 99]) {
      const plan = buildWavePlan(new Rng(seed), 1, 0);
      expect(plan.length).toBeGreaterThan(10);
      expect(plan.every((k) => k === "swarmer" || k === "runner" || k === "spitter")).toBe(true);
    }
  });
  it("spitters are present from arena 1; brutes and totems still arrive later", () => {
    const kinds = (a: number, ar: number) => new Set(buildWavePlan(new Rng(3), a, ar));
    expect(kinds(1, 0).has("spitter")).toBe(true);
    expect(kinds(1, 1).has("brute")).toBe(false);
    expect(kinds(1, 2).has("totem")).toBe(false);
  });
  it("spawn pacing ramps within an arena and early alive cap is 16", () => {
    const s = createWorld(5, 1);
    expect(aliveCap(s)).toBe(16);
    expect(spawnIntervalTicks(s)).toBe(56);
    s.wavePlanIndex = s.wavePlan.length;
    expect(spawnIntervalTicks(s)).toBe(26);
  });
});
