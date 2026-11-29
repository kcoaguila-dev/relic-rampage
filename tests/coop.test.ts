import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnEnemy } from "../src/sim/combat.js";
import { dropPickup } from "../src/sim/economy.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";

function isolate(s: WorldState): void { s.nextSpawnTick = Number.MAX_SAFE_INTEGER; }

describe("local co-op", () => {
  it("supports 2-4 players with independent movement", () => {
    for (const n of [2, 3, 4]) {
      const s = createWorld(71, n); isolate(s);
      expect(s.players.length).toBe(n);
      const f = emptyInputFrame(0, n); const inp = f.players[n - 1]; if (!inp) throw new Error("input");
      inp.moveX = 1;
      const x0 = s.players.map((p) => p.x);
      stepWorld(s, f);
      expect(s.players[n - 1]?.x).toBeGreaterThan(x0[n - 1] ?? 0);
      expect(s.players[0]?.x).toBe(x0[0]);
    }
  });
  it("economy is shared: a gem collected by P2 fills the squad pool", () => {
    const s = createWorld(72, 2); isolate(s);
    const p2 = s.players[1]; if (!p2) throw new Error("p2");
    dropPickup(s, "gem", p2.x, p2.y, 5);
    stepWorld(s, emptyInputFrame(0, 2));
    expect(s.shared.gems).toBe(5);
    expect(s.shared.totalGemsCollected).toBe(5);
  });
  it("dash/nukes are instanced per player", () => {
    const s = createWorld(73, 2); isolate(s);
    const f = emptyInputFrame(0, 2); const i2 = f.players[1]; if (!i2) throw new Error("input");
    i2.dash = true;
    stepWorld(s, f);
    expect(s.players[1]?.dashCharges).toBe(1);
    expect(s.players[0]?.dashCharges).toBe(2);
  });
  it("a downed player is revived by a teammate in the ring for 3s (180 ticks)", () => {
    const s = createWorld(74, 2); isolate(s);
    const p1 = s.players[0]; const p2 = s.players[1]; if (!p1 || !p2) throw new Error("players");
    p2.hp = 10;
    p2.shields = 0; // no Life in reserve: the hit must really down her
    spawnEnemy(s, "brute", p2.x, p2.y); // contact 23 will down P2
    stepWorld(s, emptyInputFrame(s.tick, 2));
    expect(p2.downed).toBe(true);
    expect(s.gameOver).toBe(false);
    // Park P1 in the ring and wait out the channel
    s.enemies = [];
    p1.x = p2.x + 40; p1.y = p2.y;
    let revived = false;
    for (let t = 0; t < 200 && !revived; t++) {
      const evs = stepWorld(s, emptyInputFrame(s.tick, 2));
      if (evs.some((e) => e.type === "PLAYER_REVIVED" && e.playerId === 1)) revived = true;
    }
    expect(revived).toBe(true);
    expect(p2.downed).toBe(false);
    expect(p2.hp).toBe(50);
  });
  it("a downed player cannot move or fire", () => {
    const s = createWorld(75, 2); isolate(s);
    const p2 = s.players[1]; if (!p2) throw new Error("p2");
    p2.hp = 0; // will be marked downed on the next tick
    p2.shields = 0;
    stepWorld(s, emptyInputFrame(s.tick, 2));
    expect(p2.downed).toBe(true);
    const x = p2.x;
    const f = emptyInputFrame(s.tick, 2); const i2 = f.players[1]; if (!i2) throw new Error("input");
    i2.moveX = 1; i2.fire = true;
    stepWorld(s, f);
    expect(p2.x).toBe(x);
    expect(s.projectiles.filter((pr) => pr.lifeTicks > 0 && pr.ownerId === 1).length).toBe(0);
  });
  it("game over only when the WHOLE squad is down", () => {
    const s = createWorld(76, 2); isolate(s);
    const p1 = s.players[0]; const p2 = s.players[1]; if (!p1 || !p2) throw new Error("players");
    p1.shields = 0; p2.shields = 0; // Lives would otherwise convert the downs into revives
    p2.hp = 0;
    stepWorld(s, emptyInputFrame(s.tick, 2));
    expect(s.gameOver).toBe(false);
    p1.hp = 0;
    spawnEnemy(s, "swarmer", p1.x, p1.y);
    stepWorld(s, emptyInputFrame(s.tick, 2));
    expect(s.gameOver).toBe(true);
  });
});
