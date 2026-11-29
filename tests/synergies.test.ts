import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { dropPickup } from "../src/sim/economy.js";
import { emptyInputFrame, type InputFrame, type WorldState } from "../src/sim/types.js";
import { synergyNameFor } from "../src/data/fates.js";

/** Director isolation: leave the plan intact, never spawn from it. */
function arenaWith(seed = 42): WorldState {
  const s = createWorld(seed, 1);
  s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
  return s;
}
const idle = (s: WorldState): InputFrame => emptyInputFrame(s.tick, s.players.length);
function firing(s: WorldState): InputFrame {
  const f = emptyInputFrame(s.tick, s.players.length);
  const p = f.players[0]; if (p) { p.fire = true; p.aimX = 1; p.aimY = 0; }
  return f;
}

describe("duo synergy — Arc Bounce (Ricochet + Chain)", () => {
  function setup(fates: string[]): { s: WorldState; a: ReturnType<typeof spawnEnemy>; b: ReturnType<typeof spawnEnemy>; c: ReturnType<typeof spawnEnemy> } {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    for (const f of fates) p.fates.push(f as never);
    // A is shot, B is the bounce target (nearest to the hit), C only the arc can reach.
    const a = spawnEnemy(s, "swarmer", p.x + 140, p.y); a.speed = 0;
    const b = spawnEnemy(s, "swarmer", p.x + 220, p.y); b.speed = 0;
    const c = spawnEnemy(s, "swarmer", p.x + 140, p.y - 110); c.speed = 0;
    return { s, a, b, c };
  }
  it("a bounced bullet also arcs 12 lightning to a third enemy", () => {
    const { s, b, c } = setup(["ricochet", "chain"]);
    // Within 12 ticks exactly one bullet has reached A (the next lands ~tick
    // 13, Chain's own 4th-hit arc cannot exist yet) — so C's damage here can
    // only be the bounce's Arc Bounce.
    for (let i = 0; i < 12 && c.hp >= c.maxHp; i++) stepWorld(s, firing(s));
    expect(c.hp).toBe(c.maxHp - 12);
    for (let i = 0; i < 30 && b.hp >= b.maxHp; i++) stepWorld(s, firing(s));
    expect(b.hp).toBeLessThan(b.maxHp); // and the bounced bullet itself landed on B
  });
  it("the Arc Bounce zap emits a CHAIN_ARC event from the hit enemy to the arc target", () => {
    const { s, c } = setup(["ricochet", "chain"]);
    const events: ReturnType<typeof stepWorld>[] = [];
    for (let i = 0; i < 12 && c.hp >= c.maxHp; i++) events.push(stepWorld(s, firing(s)));
    const arc = events.flat().find((e) => e.type === "CHAIN_ARC");
    expect(arc).toBeDefined();
    if (arc?.type === "CHAIN_ARC") { expect(arc.toX).toBe(c.x); expect(arc.toY).toBe(c.y); }
  });
  it("control: Ricochet alone never arcs (C is only reachable by an arc in this window)", () => {
    const { s, c } = setup(["ricochet"]);
    for (let i = 0; i < 18; i++) stepWorld(s, firing(s)); // A still alive: bounces go A -> B only
    expect(c.hp).toBe(c.maxHp);
  });
});

describe("duo synergy — Phantom Blast (Phase + Detonation)", () => {
  function dashThrough(fates: string[]): { s: WorldState; e: ReturnType<typeof spawnEnemy>; f: ReturnType<typeof spawnEnemy> } {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    for (const ft of fates) p.fates.push(ft as never);
    const e = spawnEnemy(s, "swarmer", p.x + 130, p.y); e.speed = 0;
    const f = spawnEnemy(s, "swarmer", p.x + 210, p.y); f.speed = 0; // 80px from E: inside the 110px blast
    const input = emptyInputFrame(s.tick, 1);
    const p0 = input.players[0]; if (p0) { p0.dash = true; p0.moveX = 1; }
    stepWorld(s, input); // dash starts, covers ~19px/tick at 1150px/s
    for (let i = 0; i < 8; i++) stepWorld(s, idle(s)); // dash carries the hero through E
    return { s, e, f };
  }
  it("dashing through an enemy phantom-marks it; the mark detonates on expiry (1.5s)", () => {
    const { s, e, f } = dashThrough(["phase", "detonation"]);
    expect(e.phantomMarkTicks).toBeGreaterThan(0);
    expect(e.phantomMarkBy).toBe(0);
    for (let i = 0; i < 100; i++) stepWorld(s, idle(s));
    expect(f.hp).toBe(f.maxHp - 25); // blast on expiry
    expect(e.hp).toBe(e.maxHp); // the marked enemy itself is not its own blast victim
  });
  it("a marked enemy also detonates when it dies before expiry", () => {
    const { s, e, f } = dashThrough(["phase", "detonation"]);
    expect(e.phantomMarkTicks).toBeGreaterThan(0);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.x = e.x - 140; p.y = e.y; // the dash carried the hero past E; step back west to shoot it
    e.hp = 5; // one rifle hit (10) finishes it
    for (let i = 0; i < 20 && f.hp >= f.maxHp; i++) stepWorld(s, firing(s));
    // F takes the 25 blast PLUS Phase's own 15 shockwave (the kill lands
    // within 1s of the dash) — so: strictly more than the shockwave alone.
    expect(f.hp).toBeLessThan(f.maxHp - 15);
  });
  it("control: Phase without Detonation leaves no phantom mark", () => {
    const { e } = dashThrough(["phase"]);
    expect(e.phantomMarkTicks).toBe(0);
  });
});

describe("duo synergy — Magnet Turret (Vanguard + Greed)", () => {
  it("the drone fires 35% faster (45t -> 33t) when the owner also has Greed", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    p.fates.push("vanguard", "greed");
    const e = spawnEnemy(s, "swarmer", p.x + 200, p.y); e.speed = 0; e.hp = 100000;
    p.droneFireTicks = 0;
    stepWorld(s, idle(s));
    expect(p.droneFireTicks).toBe(33);
  });
  it("control: Vanguard alone keeps the 45t drone cadence", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    p.fates.push("vanguard");
    const e = spawnEnemy(s, "swarmer", p.x + 200, p.y); e.speed = 0; e.hp = 100000;
    p.droneFireTicks = 0;
    stepWorld(s, idle(s));
    expect(p.droneFireTicks).toBe(45);
  });
  it("gems are pulled from 380px — beyond Greed's own 300px magnet, inside the turret's 420px", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    p.fates.push("vanguard", "greed");
    const gem = dropPickup(s, "gem", p.x + 380, p.y, 1);
    stepWorld(s, idle(s));
    expect(gem.x).toBeLessThan(p.x + 380); // pulled toward the player
  });
  it("control: Greed alone does not pull a gem at 380px", () => {
    const s = arenaWith();
    const p = s.players[0]; if (!p) throw new Error("player");
    p.fates.push("greed");
    const gem = dropPickup(s, "gem", p.x + 380, p.y, 1);
    stepWorld(s, idle(s));
    expect(gem.x).toBe(p.x + 380); // untouched: outside the 300px greed magnet
  });
});

describe("synergy data (shop SYNERGY READY badge source)", () => {
  it("synergyNameFor resolves each pair from either half, and only when the partner is owned", () => {
    expect(synergyNameFor("chain", ["ricochet"])).toBe("ARC BOUNCE");
    expect(synergyNameFor("ricochet", ["chain"])).toBe("ARC BOUNCE");
    expect(synergyNameFor("detonation", ["phase"])).toBe("PHANTOM BLAST");
    expect(synergyNameFor("phase", ["detonation"])).toBe("PHANTOM BLAST");
    expect(synergyNameFor("greed", ["vanguard"])).toBe("MAGNET TURRET");
    expect(synergyNameFor("vanguard", ["greed"])).toBe("MAGNET TURRET");
    expect(synergyNameFor("chain", [])).toBeNull();
    expect(synergyNameFor("chain", ["greed"])).toBeNull();
  });
});
