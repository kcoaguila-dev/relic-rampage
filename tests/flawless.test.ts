import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { emptyInputFrame, type InputFrame, type WorldState } from "../src/sim/types.js";

const idle = (s: WorldState): InputFrame => emptyInputFrame(s.tick, s.players.length);

describe("hitless arena clear (FLAWLESS_CLEAR)", () => {
  it("arenaHitTaken starts false and any PLAYER_HURT sets it", () => {
    const s = createWorld(42, 1);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    expect(s.arenaHitTaken).toBe(false);
    const p = s.players[0]; if (!p) throw new Error("player");
    spawnEnemy(s, "swarmer", p.x + 10, p.y); // parked on the hero: contact damage
    for (let i = 0; i < 10 && !s.arenaHitTaken; i++) stepWorld(s, idle(s));
    expect(s.arenaHitTaken).toBe(true);
    expect(p.hp).toBeLessThan(p.maxHp);
  });
  it("a hitless clear pays +10 gems and emits FLAWLESS_CLEAR — but no Life (lives stay scarce)", () => {
    const s = createWorld(42, 1);
    s.wavePlan = []; s.wavePlanIndex = 0; // plan exhausted, no enemies: the next step declares the clear
    const p = s.players[0]; if (!p) throw new Error("player");
    p.shields = 0; // a grant would be visible against zero
    const evs = stepWorld(s, idle(s));
    expect(evs.some((e) => e.type === "FLAWLESS_CLEAR")).toBe(true);
    expect(evs.some((e) => e.type === "ARENA_CLEARED")).toBe(true);
    expect(s.shared.gems).toBe(10);
    expect(p.shields).toBe(0);
  });
  it("a clear after taking a hit pays nothing and emits no FLAWLESS_CLEAR", () => {
    const s = createWorld(42, 1);
    s.wavePlan = []; s.wavePlanIndex = 0;
    s.arenaHitTaken = true;
    const evs = stepWorld(s, idle(s));
    expect(evs.some((e) => e.type === "FLAWLESS_CLEAR")).toBe(false);
    expect(s.shared.gems).toBe(0);
    expect(s.players[0]?.shields).toBe(0); // no Life granted, and runs start with none
  });
});

describe("lives (boss bounty)", () => {
  it("clearing the boss arena grants +1 Life and emits LIFE_EARNED", () => {
    const s = createWorld(42, 1);
    s.arenaIndex = 7; // BOSS_ARENA_INDEX
    s.wavePlan = []; s.wavePlanIndex = 0;
    const p = s.players[0]; if (!p) throw new Error("player");
    expect(p.shields).toBe(0); // runs start with no Lives — this one is earned
    const evs = stepWorld(s, idle(s));
    expect(evs.some((e) => e.type === "LIFE_EARNED")).toBe(true);
    expect(p.shields).toBe(1);
  });
  it("the boss Life grant respects the cap of 3", () => {
    const s = createWorld(42, 1);
    s.arenaIndex = 7;
    s.wavePlan = []; s.wavePlanIndex = 0;
    const p = s.players[0]; if (!p) throw new Error("player");
    p.shields = 3;
    const evs = stepWorld(s, idle(s));
    expect(p.shields).toBe(3);
    expect(evs.some((e) => e.type === "LIFE_EARNED")).toBe(false); // nothing gained, no banner
  });
});

describe("lives (consumed on a lethal hit)", () => {
  it("a charge blocks one death: half HP restored, SHIELD_SAVED emitted, no down", () => {
    const s = createWorld(42, 1);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const p = s.players[0]; if (!p) throw new Error("player");
    p.hp = 5; p.shields = 1;
    spawnEnemy(s, "swarmer", p.x + 10, p.y); // contact hit (10) would be lethal
    let evs: ReturnType<typeof stepWorld> = [];
    for (let i = 0; i < 6 && p.shields > 0; i++) evs = stepWorld(s, idle(s));
    expect(p.shields).toBe(0);
    expect(p.downed).toBe(false);
    expect(p.hp).toBe(50); // ceil(100 / 2)
    expect(evs.some((e) => e.type === "SHIELD_SAVED")).toBe(true);
  });
  it("without a charge the same hit downs the hero", () => {
    const s = createWorld(42, 1);
    s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
    const p = s.players[0]; if (!p) throw new Error("player");
    p.shields = 0; // spend the starting Life: the next death is real
    p.hp = 5;
    spawnEnemy(s, "swarmer", p.x + 10, p.y);
    for (let i = 0; i < 6 && !p.downed; i++) stepWorld(s, idle(s));
    expect(p.downed).toBe(true);
  });
});
