import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";
import { spawnEnemy } from "../src/sim/combat.js";

function moveInput(s: WorldState) {
  const f = emptyInputFrame(s.tick, s.players.length);
  const p = f.players[0]; if (!p) throw new Error("no input");
  p.moveX = 1; p.moveY = 0; p.fire = true; p.dash = true; p.nuke = true;
  p.aimX = 0; p.aimY = 1; // try to swing aim down
  return f;
}

describe("modal phases freeze the arena (portal / fate temple / victory)", () => {
  for (const phase of ["portal_choice", "fate_temple", "victory"] as const) {
    it(`${phase}: player cannot move, fire, dash or nuke, and aim does not snap`, () => {
      const s = createWorld(99, 1);
      const p = s.players[0]; if (!p) throw new Error("no player");
      p.aimX = -1; p.aimY = 0;
      spawnEnemy(s, "swarmer", p.x + 200, p.y);
      s.phase = phase;
      const x0 = p.x, y0 = p.y, nukes0 = p.nukes;
      for (let i = 0; i < 60; i++) stepWorld(s, moveInput(s));
      expect(p.x).toBe(x0); expect(p.y).toBe(y0);
      expect(p.aimX).toBe(-1); expect(p.aimY).toBe(0);
      expect(p.nukes).toBe(nukes0);
      expect(s.projectiles.length).toBe(0);
      expect(s.tick).toBe(60); // world still ticks: lockstep/progression unaffected
    });
    it(`${phase}: enemies freeze and cannot hurt the player`, () => {
      const s = createWorld(100, 1);
      const p = s.players[0]; if (!p) throw new Error("no player");
      const e = spawnEnemy(s, "runner", p.x + 30, p.y); // touching distance
      s.phase = phase;
      const ex = e.x, ey = e.y;
      for (let i = 0; i < 60; i++) stepWorld(s, moveInput(s));
      expect(e.x).toBe(ex); expect(e.y).toBe(ey);
      expect(p.hp).toBe(p.maxHp);
    });
  }
  it("bonus_vault stays playable: the player still moves", () => {
    const s = createWorld(101, 1);
    const p = s.players[0]; if (!p) throw new Error("no player");
    s.phase = "bonus_vault";
    const x0 = p.x;
    for (let i = 0; i < 30; i++) stepWorld(s, moveInput(s));
    expect(p.x).toBeGreaterThan(x0);
  });
  it("combat still moves (control case)", () => {
    const s = createWorld(102, 1);
    const p = s.players[0]; if (!p) throw new Error("no player");
    const x0 = p.x;
    for (let i = 0; i < 30; i++) stepWorld(s, moveInput(s));
    expect(p.x).toBeGreaterThan(x0);
  });
});
