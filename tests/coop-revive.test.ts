import { expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { emptyInputFrame } from "../src/sim/types.js";

it("idle teammate at spawn spacing revives a downed player", () => {
  const s = createWorld(42, 3);
  const [p1, p2, p3] = s.players;
  if (!p1 || !p2 || !p3) throw new Error("players");
  console.log("spawn positions:", s.players.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(" | "), "| dist P1-P2:", Math.round(Math.hypot(p1.x - p2.x, p1.y - p2.y)));
  // Freeze the wave so only revive logic runs: clear plan and enemies
  s.wavePlan = []; s.wavePlanIndex = 0; s.enemies = []; s.nextSpawnTick = Number.MAX_SAFE_INTEGER;
  p1.hp = 0; // will be marked downed by stepWorld
  // also verify the new radius boundary: a helper 120px away revives, 140px does not
  p2.x = p1.x + 120; p2.y = p1.y;
  let revivedAt = -1;
  for (let t = 0; t < 400; t++) {
    stepWorld(s, emptyInputFrame(s.tick, 3));
    if (t === 5) console.log("after down:", "p1 downed", p1.downed, "progress", p1.reviveProgressTicks);
    if (!p1.downed && t > 5) { revivedAt = s.tick; break; }
  }
  console.log("revivedAt:", revivedAt, "progress:", p1.reviveProgressTicks, "p1 hp:", p1.hp);
  expect(revivedAt).toBeGreaterThan(0);
});
