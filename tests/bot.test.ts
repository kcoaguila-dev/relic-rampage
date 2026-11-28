import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { continueEndless } from "../src/sim/progression.js";
import { buyShopItem, leaveShop, rerollCost, rerollShop } from "../src/sim/shop.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";
import { computeFlowField, worldToTile } from "../src/sim/flowField.js";

function losBlocked(s: WorldState, x1: number, y1: number, x2: number, y2: number): boolean {
  // sample the segment; blocked if any sample sits inside an obstacle
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    const x = x1 + ((x2 - x1) * i) / steps, y = y1 + ((y2 - y1) * i) / steps;
    for (const o of s.obstacles) if (x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h) return true;
  }
  return false;
}

/**
 * Competent-play bot: orbits the nearest enemy at mid-range, fires, dashes out of piles,
 * nukes crowds, takes portals. Exists to prove the game is BEATABLE by skilled play —
 * if this bot cannot clear Act 1, the balance is wrong, not the bot.
 */
function botPlay(s: WorldState, maxTicks: number, stopWhen: (s: WorldState) => boolean): { ticks: number; log: string[]; sawVictory: boolean } {
  const log: string[] = [];
  let sawVictory = false;
  for (let t = 0; t < maxTicks; t++) {
    if (s.gameOver) break;
    if (stopWhen(s)) break;
    const rng = Rng.fromState(s.rngState);
    if (s.phase === "victory") { sawVictory = true; continueEndless(s, rng, []); s.rngState = rng.state; continue; }
    if (s.phase === "shop") {
      // Greedy shopper: fates first, then damage, then survivability. One
      // reroll if the stock whiffed and gems are plentiful. Never vaults.
      const p0 = s.players[0];
      const priority = ["fate", "damage", "maxhp", "dash", "speed", "magnet", "shield", "nuke", "heal"];
      let boughtAny = false;
      for (let guard = 0; guard < 12; guard++) {
        let bought = false;
        for (const want of priority) {
          if (want === "heal" && p0 && p0.hp >= p0.maxHp * 0.6) continue;
          const idx = s.shopStock.findIndex((it) => !it.sold && it.itemId === want && s.shared.gems >= it.price);
          if (idx >= 0 && buyShopItem(s, idx, [])) { bought = true; boughtAny = true; break; }
        }
        if (!bought) break;
      }
      if (!boughtAny && s.shared.gems > rerollCost(s) + 80) rerollShop(s, rng);
      leaveShop(s, "next", rng, []);
      s.rngState = rng.state;
      continue;
    }
    const f = emptyInputFrame(s.tick, 1);
    const inp = f.players[0]; const p = s.players[0];
    if (!inp || !p) throw new Error("bot frame");
    // nearest enemy
    let target = s.enemies[0]; let bestD = Number.POSITIVE_INFINITY;
    for (const e of s.enemies) { const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bestD) { bestD = d; target = e; } }
    if (target) {
      inp.aimX = target.x - p.x; inp.aimY = target.y - p.y; inp.fire = true;
      const dx = p.x - target.x, dy = p.y - target.y; const d = Math.max(1, Math.hypot(dx, dy));
      if (losBlocked(s, p.x, p.y, target.x, target.y)) {
        // Navigate around cover: follow our own BFS gradient toward the target's tile.
        const field = computeFlowField([worldToTile(target.x, target.y)], s.obstacles);
        const [ptx, pty] = worldToTile(p.x, p.y);
        let bx = ptx, by = pty, bd = field[pty * 40 + ptx] ?? -1;
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = ptx + ox, ny = pty + oy; const nd = field[ny * 40 + nx] ?? -1;
          if (nd >= 0 && (bd < 0 || nd < bd)) { bd = nd; bx = nx; by = ny; }
        }
        inp.moveX = bx * 48 + 24 - p.x; inp.moveY = by * 48 + 24 - p.y;
        inp.fire = false;
      } else {
        // orbit: radial correction + tangential strafe
        const radial = d < 200 ? -1 : d > 340 ? 0.7 : 0;
        const tx = -dy / d, ty = dx / d;
        inp.moveX = (dx / d) * -radial + tx * 0.9;
        inp.moveY = (dy / d) * -radial + ty * 0.9;
      }
      if (bestD < 110 && p.dashCharges > 0) inp.dash = true;
      const crowd = s.enemies.filter((e) => Math.hypot(e.x - p.x, e.y - p.y) < 320).length;
      if (crowd >= 8 && p.nukes > 0) inp.nuke = true;
    } else if (s.pickups.length > 0) {
      const pk = s.pickups[0]; if (pk) { inp.moveX = pk.x - p.x; inp.moveY = pk.y - p.y; inp.aimX = inp.moveX; inp.aimY = inp.moveY; }
    }
    const before = `${s.actIndex}/${s.arenaIndex}/${s.phase}`;
    stepWorld(s, f);
    const after = `${s.actIndex}/${s.arenaIndex}/${s.phase}`;
    if (before !== after) log.push(`tick ${s.tick}: ${before} -> ${after} (hp ${Math.ceil(p.hp)}, kills ${s.shared.totalKills})`);
  }
  return { ticks: s.tick, log, sawVictory };
}

describe("bot playthrough (balance proof)", () => {
  it("a competent bot clears Act 1 and reaches Act 2", () => {
    const s = createWorld(2026, 1);
    const { log } = botPlay(s, 60 * 60 * 12, (w) => w.actIndex >= 2);
    console.log("bot run:", log.join(" | ") || "no transitions", `| final: act ${s.actIndex} arena ${s.arenaIndex} phase ${s.phase} hp ${Math.ceil(s.players[0]?.hp ?? 0)} kills ${s.shared.totalKills} score ${s.shared.score} gameOver=${s.gameOver}`);
    console.log("remaining enemies:", s.enemies.map((e) => `${e.kind}@${Math.round(e.x)},${Math.round(e.y)} hp${Math.ceil(e.hp)}`).join(" ") || "none", "| wave left:", s.wavePlan.length - s.wavePlanIndex, "| player:", Math.round(s.players[0]?.x ?? 0), Math.round(s.players[0]?.y ?? 0), "| pickups:", s.pickups.length);
    expect(s.gameOver).toBe(false);
    expect(s.actIndex).toBe(2);
  }, 120000);

  it("a competent bot clears the whole campaign (Acts 1–3), wins, and enters Endless Overdrive", () => {
    const s = createWorld(2026, 1);
    const { log, sawVictory } = botPlay(s, 60 * 60 * 45, (w) => w.actIndex >= 4 && w.arenaIndex >= 1);
    console.log("campaign run:", log.join(" | ") || "no transitions", `| final: act ${s.actIndex} arena ${s.arenaIndex} phase ${s.phase} hp ${Math.ceil(s.players[0]?.hp ?? 0)} kills ${s.shared.totalKills} score ${s.shared.score} gameOver=${s.gameOver} campaignWon=${s.campaignWon}`);
    expect(s.gameOver).toBe(false);
    expect(sawVictory).toBe(true); // the victory screen was reached (Act 3 boss beaten)
    expect(s.campaignWon).toBe(true);
    expect(s.actIndex).toBe(4); // chose Endless and cleared its first arena
    expect(s.arenaIndex).toBeGreaterThanOrEqual(1);
  }, 180000);
});
