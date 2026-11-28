import { describe, expect, it } from "vitest";
import { createWorld, hashWorld, stepWorld } from "../src/sim/step.js";
import { buyShopItem, enterShop } from "../src/sim/shop.js";
import { Rng } from "../src/sim/rng.js";
import { toSnapshot } from "../src/sim/snapshot.js";
import { restoreFromSnapshot } from "../src/sim/progression.js";
import { spawnEnemy, grantTempWeapon } from "../src/sim/combat.js";
import { grantFate } from "../src/sim/fates.js";
import { dropPickup } from "../src/sim/economy.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";

function isolate(s: WorldState): void { s.nextSpawnTick = Number.MAX_SAFE_INTEGER; }
function shoot(s: WorldState, ticks: number, aimX = 1, aimY = 0): void {
  for (let t = 0; t < ticks; t++) {
    const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
    inp.fire = true; inp.aimX = aimX; inp.aimY = aimY;
    stepWorld(s, f);
  }
}
function pin(s: WorldState, id: number, x: number, y: number): void {
  const e = s.enemies.find((en) => en.id === id); if (e) { e.x = x; e.y = y; e.attackCooldownTicks = 99; }
}

describe("the 6 Fates", () => {
  it("Ricochet: projectile bounces to a second enemy at reduced damage", () => {
    const s = createWorld(51); isolate(s); const p = s.players[0]; if (!p) throw new Error("player");
    grantFate(s, 0, "ricochet", []);
    const a = spawnEnemy(s, "swarmer", p.x + 110, p.y);
    const b = spawnEnemy(s, "swarmer", p.x + 110, p.y - 120);
    const bHp = b.hp;
    for (let t = 0; t < 240 && b.hp === bHp; t++) { pin(s, a.id, p.x + 110, p.y); pin(s, b.id, p.x + 110, p.y - 120); shoot(s, 1); }
    expect(b.hp).toBeLessThan(bHp);
  });
  it("Phase: a kill within 1s of dashing refunds recharge and shockwaves neighbours", () => {
    const s = createWorld(52); isolate(s); const p = s.players[0]; if (!p) throw new Error("player");
    grantFate(s, 0, "phase", []);
    const victim = spawnEnemy(s, "swarmer", p.x + 100, p.y); victim.hp = 10;
    const neighbour = spawnEnemy(s, "swarmer", p.x + 150, p.y + 40);
    const nHp = neighbour.hp;
    // Dash first (uses a charge, starts recharge timer), then kill inside the window
    const f0 = emptyInputFrame(s.tick, 1); const i0 = f0.players[0]; if (!i0) throw new Error("input");
    i0.dash = true; i0.moveX = -1; stepWorld(s, f0);
    expect(p.dashCharges).toBe(1);
    const cooldownBefore = p.dashCooldownTicks;
    for (let t = 0; t < 120 && s.enemies.some((e) => e.id === victim.id); t++) { pin(s, victim.id, p.x + 100, p.y); pin(s, neighbour.id, p.x + 150, p.y + 40); shoot(s, 1); }
    expect(s.enemies.some((e) => e.id === victim.id)).toBe(false);
    expect(p.dashCooldownTicks).toBeGreaterThan(cooldownBefore); // refunded progress
    const liveN = s.enemies.find((e) => e.id === neighbour.id);
    expect((liveN?.hp ?? 0)).toBeLessThan(nHp); // shockwave hit (or it died to it)
  });
  it("Chain: every 4th hit arcs to nearby enemies", () => {
    const s = createWorld(53); isolate(s); const p = s.players[0]; if (!p) throw new Error("player");
    grantFate(s, 0, "chain", []);
    const main = spawnEnemy(s, "brute", p.x + 130, p.y); // high HP so it survives many hits
    const bystander = spawnEnemy(s, "swarmer", p.x + 200, p.y + 60);
    const bHp = bystander.hp;
    for (let t = 0; t < 400 && bystander.hp === bHp && s.enemies.some((e) => e.id === bystander.id); t++) {
      pin(s, main.id, p.x + 130, p.y); pin(s, bystander.id, p.x + 200, p.y + 60); shoot(s, 1);
    }
    const live = s.enemies.find((e) => e.id === bystander.id);
    expect(live === undefined || live.hp < bHp).toBe(true); // arced (damaged or killed by arcs)
    expect(p.hitCounter).toBeGreaterThanOrEqual(4);
  });
  it("Greed: double magnet, faster multiplier, +40% battery", () => {
    const s = createWorld(54); isolate(s); const p = s.players[0]; if (!p) throw new Error("player");
    grantFate(s, 0, "greed", []);
    dropPickup(s, "gem", p.x + 250, p.y, 1); // outside the normal 150 radius, inside greed's 300
    for (let t = 0; t < 120 && s.shared.gems === 0; t++) stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(s.shared.gems).toBe(1);
    expect(s.shared.multiplierProgress).toBeCloseTo(0.12 * 1.25, 5);
    grantTempWeapon(s, 0, "minigun", []);
    expect(p.tempWeaponBattery).toBe(140);
  });
  it("Vanguard: drone blocks an enemy projectile and its darts damage enemies", () => {
    const s = createWorld(55); isolate(s); const p = s.players[0]; if (!p) throw new Error("player");
    grantFate(s, 0, "vanguard", []);
    // Incoming enemy shot right next to the player: drone should eat it, player unharmed
    s.projectiles.push({ id: 99999, ownerId: -1, friendly: false, x: p.x + 50, y: p.y, vx: -380, vy: 0, damage: 8, lifeTicks: 100, pierce: false, hitEnemyIds: [], bouncesLeft: 0 });
    stepWorld(s, emptyInputFrame(s.tick, 1));
    expect(p.hp).toBe(100);
    expect(p.droneCooldownTicks).toBeGreaterThan(200);
    // Darts: park an enemy in range and let the drone work
    const e = spawnEnemy(s, "brute", p.x + 250, p.y);
    const hp0 = e.hp + e.shieldHp;
    for (let t = 0; t < 600; t++) { pin(s, e.id, p.x + 250, p.y); stepWorld(s, emptyInputFrame(s.tick, 1)); }
    const live = s.enemies.find((en) => en.id === e.id);
    expect(live === undefined || live.hp + live.shieldHp < hp0).toBe(true);
  });
  it("Detonation: marked enemies explode on death, hurting neighbours", () => {
    const s = createWorld(56); isolate(s); const p = s.players[0]; if (!p) throw new Error("player");
    grantFate(s, 0, "detonation", []);
    const victim = spawnEnemy(s, "swarmer", p.x + 100, p.y);
    const neighbour = spawnEnemy(s, "brute", p.x + 150, p.y + 30);
    const nHp = neighbour.hp + neighbour.shieldHp;
    for (let t = 0; t < 300 && s.enemies.some((e) => e.id === victim.id); t++) { pin(s, victim.id, p.x + 100, p.y); pin(s, neighbour.id, p.x + 150, p.y + 30); shoot(s, 1); }
    expect(s.enemies.some((e) => e.id === victim.id)).toBe(false);
    const live = s.enemies.find((e) => e.id === neighbour.id);
    // Neighbour took explosion (25) plus possibly nothing else: strictly less than start, by at least the blast minus shield math
    expect(live === undefined || live.hp + live.shieldHp <= nHp - 10).toBe(true);
  });
  it("granting the same fate twice fails closed", () => {
    const s = createWorld(57);
    expect(grantFate(s, 0, "chain", [])).toBe(true);
    expect(grantFate(s, 0, "chain", [])).toBe(false);
  });
});

describe("hero starting Fates (createWorld)", () => {
  it("grants each seat its starting Fate; omitted/null seats get none", () => {
    const s = createWorld(777, 3, ["greed", null, "chain"]);
    expect(s.players[0]?.fates).toEqual(["greed"]);
    expect(s.players[1]?.fates).toEqual([]);
    expect(s.players[2]?.fates).toEqual(["chain"]);
    const plain = createWorld(777, 2);
    expect(plain.players.every((p) => p.fates.length === 0)).toBe(true);
  });
  it("is deterministic (same seed + fates = same hash) and survives a snapshot round-trip", () => {
    const a = createWorld(778, 2, ["phase", "vanguard"]);
    const b = createWorld(778, 2, ["phase", "vanguard"]);
    expect(hashWorld(a)).toBe(hashWorld(b));
    const restored = restoreFromSnapshot(toSnapshot(a));
    expect(restored.players[0]?.fates).toEqual(["phase"]);
    expect(restored.players[1]?.fates).toEqual(["vanguard"]);
  });
  it("a starting Fate is never stocked in the shop, and buying a stocked Fate grants it", () => {
    // Fate stock targets the hero with the fewest fates and excludes owned
    // ones: across many shop rolls, "greed" (already owned) must never stock.
    let fateSeen = 0;
    for (let seed = 0; seed < 24; seed++) {
      const s = createWorld(779, 1, ["greed"]);
      s.arenaIndex = 3; // stage 3: fate stock unlocks
      enterShop(s, new Rng(seed));
      for (const item of s.shopStock) {
        if (item.itemId === "fate") { fateSeen++; expect(item.fateId).not.toBe("greed"); }
      }
    }
    expect(fateSeen).toBeGreaterThan(0);
    const s = createWorld(780, 1);
    s.phase = "shop";
    s.shopStock = [{ itemId: "fate", price: 10, fateId: "phase", sold: false, locked: false }];
    s.shared.gems = 50;
    expect(buyShopItem(s, 0, [])).toBe(true);
    expect(s.players[0]?.fates).toContain("phase");
    expect(s.shared.gems).toBe(40);
  });
});
