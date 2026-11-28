import { describe, expect, it } from "vitest";
import { createWorld, stepWorld } from "../src/sim/step.js";
import { spawnSwarmer, grantTempWeapon } from "../src/sim/combat.js";
import { dropPickup, handleKillDrops, stepEconomy, triggerLootVacuum } from "../src/sim/economy.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";

function frame(tick: number, s: WorldState) { return emptyInputFrame(tick, s.players.length); }
function collectGemAtPlayer(s: WorldState): void {
  const p = s.players[0]; if (!p) throw new Error("player");
  dropPickup(s, "gem", p.x, p.y, 1);
  stepWorld(s, frame(s.tick, s));
}

describe("5x multiplier", () => {
  it("climbs tiers with gem chains and caps at 5x", () => {
    const s = createWorld(31);
    for (let i = 0; i < 60 && s.shared.multiplierTier < 5; i++) collectGemAtPlayer(s);
    expect(s.shared.multiplierTier).toBe(5);
  });
  it("taking damage drops exactly 1 tier: 5x -> 4x, never a wipe", () => {
    const s = createWorld(32); const p = s.players[0]; if (!p) throw new Error("player");
    s.shared.multiplierTier = 5; s.shared.multiplierProgress = 1;
    spawnSwarmer(s, p.x, p.y);
    const events = stepWorld(s, frame(0, s));
    expect(p.hp).toBeLessThan(100);
    expect(s.shared.multiplierTier).toBe(4);
    expect(events.some((e) => e.type === "MULTIPLIER_DOWN" && e.tier === 4)).toBe(true);
  });
  it("damage at 1x stays at 1x", () => {
    const s = createWorld(33); const p = s.players[0]; if (!p) throw new Error("player");
    spawnSwarmer(s, p.x, p.y);
    stepWorld(s, frame(0, s));
    expect(s.shared.multiplierTier).toBe(1);
  });
});

describe("base weapon auto-scaling", () => {
  it("upgrades base tier automatically at the 25-gem milestone", () => {
    const s = createWorld(34); const p = s.players[0]; if (!p) throw new Error("player");
    expect(p.baseWeaponTier).toBe(1);
    for (let i = 0; i < 25; i++) collectGemAtPlayer(s);
    expect(s.shared.totalGemsCollected).toBe(25);
    expect(p.baseWeaponTier).toBe(2);
  });
});

describe("temp overload weapons", () => {
  it("battery expiry reverts cleanly to the upgraded base weapon", () => {
    const s = createWorld(35); const p = s.players[0]; if (!p) throw new Error("player");
    p.baseWeaponTier = 3;
    const events: unknown[] = [];
    expect(grantTempWeapon(s, 0, "minigun", events as never[])).toBe(true);
    expect(p.tempWeaponId).toBe("minigun");
    p.tempWeaponBattery = 1.5; // nearly empty: a couple of shots + decay empties it
    let expired = false;
    for (let t = 0; t < 120 && !expired; t++) {
      const f = frame(s.tick, s); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.fire = true;
      const evs = stepWorld(s, f);
      if (evs.some((e) => e.type === "TEMP_WEAPON_EXPIRED")) expired = true;
    }
    expect(expired).toBe(true);
    expect(p.tempWeaponId).toBeNull();
    expect(p.tempWeaponBattery).toBe(0);
    expect(p.baseWeaponTier).toBe(3); // base intact underneath
    // And the base rifle still fires after expiry
    const before = s.projectiles.filter((pr) => pr.lifeTicks > 0).length;
    const f = frame(s.tick, s); const inp = f.players[0]; if (!inp) throw new Error("input");
    inp.fire = true; p.fireCooldownTicks = 0;
    stepWorld(s, f);
    expect(s.projectiles.filter((pr) => pr.lifeTicks > 0).length).toBeGreaterThan(before);
  });
  it("weapon pickup equips the temp slot", () => {
    const s = createWorld(36); const p = s.players[0]; if (!p) throw new Error("player");
    dropPickup(s, "weapon", p.x, p.y, 0, "railgun");
    stepWorld(s, frame(0, s));
    expect(p.tempWeaponId).toBe("railgun");
    expect(p.tempWeaponBattery).toBeGreaterThan(90);
  });
  it("all 4 heavy weapons exist with distinct stats", async () => {
    const { TEMP_WEAPONS } = await import("../src/data/weapons.js");
    expect(Object.keys(TEMP_WEAPONS).sort()).toEqual(["flamethrower", "minigun", "railgun", "sawblade"]);
    expect(TEMP_WEAPONS["railgun"]?.damage).toBeGreaterThan(TEMP_WEAPONS["minigun"]?.damage ?? 0);
    expect(TEMP_WEAPONS["minigun"]?.cooldownTicks).toBeLessThan(TEMP_WEAPONS["railgun"]?.cooldownTicks ?? 99);
  });
});

describe("nukes & vacuum & drops", () => {
  it("nuke clears all enemies, consumes the charge, and drops gems", () => {
    const s = createWorld(37); const p = s.players[0]; if (!p) throw new Error("player");
    for (let i = 0; i < 5; i++) spawnSwarmer(s, 200 + i * 60, 200);
    const nukesBefore = p.nukes;
    const f = frame(0, s); const inp = f.players[0]; if (!inp) throw new Error("input");
    inp.nuke = true;
    const events = stepWorld(s, f);
    expect(events.some((e) => e.type === "NUKE_TRIGGERED")).toBe(true);
    expect(p.nukes).toBe(nukesBefore - 1);
    expect(s.enemies.length).toBe(0);
    expect(s.pickups.filter((pk) => pk.kind === "gem").length).toBeGreaterThanOrEqual(5);
  });
  it("kills drop gems that magnet to the player", () => {
    const s = createWorld(38); const p = s.players[0]; if (!p) throw new Error("player");
    const e = spawnSwarmer(s, p.x + 100, p.y); e.hp = 10;
    let collected = false;
    for (let t = 0; t < 240 && !collected; t++) {
      const f = frame(s.tick, s); const inp = f.players[0]; if (!inp) throw new Error("input");
      inp.fire = true; inp.aimX = 1; inp.aimY = 0;
      const live = s.enemies.find((en) => en.id === e.id); if (live) { live.x = p.x + 100; live.y = p.y; live.attackCooldownTicks = 99; }
      const evs = stepWorld(s, f);
      if (evs.some((ev) => ev.type === "GEM_COLLECTED")) collected = true;
    }
    expect(collected).toBe(true);
    expect(s.shared.gems).toBeGreaterThan(0);
  });
  it("loot vacuum pulls distant gems from across the arena", () => {
    const s = createWorld(39); const p = s.players[0]; if (!p) throw new Error("player");
    dropPickup(s, "gem", 60, 60, 1);
    triggerLootVacuum(s);
    expect(s.phase).toBe("loot_vacuum");
    for (let t = 0; t < 300 && s.phase === "loot_vacuum"; t++) stepWorld(s, frame(s.tick, s));
    expect(s.shared.gems).toBe(1);
    expect(s.phase).toBe("combat");
  });
});

describe("hearts (sustain)", () => {
  it("kills drop hearts at ~3% and a heart heals 30, banking at full HP", () => {
    const s = createWorld(11, 1);
    const rng = Rng.fromState(s.rngState);
    let hearts = 0;
    for (let i = 0; i < 1000; i++) { const before = s.pickups.length; handleKillDrops(s, 500, 500, (n: number) => rng.nextInt(n), (a: number, b: number) => rng.range(a, b)); hearts += s.pickups.slice(before).filter((pk) => pk.kind === "heart").length; }
    s.rngState = rng.state;
    expect(hearts).toBeGreaterThan(10); expect(hearts).toBeLessThan(60); // ~30 expected
    // heal: hurt player, place heart on them, step economy
    const p = s.players[0]; if (!p) throw new Error("p1");
    s.pickups = s.pickups.filter((pk) => pk.kind !== "heart");
    p.hp = 40; p.x = 500; p.y = 500;
    dropPickup(s, "heart", 500, 500, 30);
    stepEconomy(s, []);
    expect(p.hp).toBe(70);
    // bank: full HP player does not consume
    p.hp = p.maxHp; dropPickup(s, "heart", 500, 500, 30);
    stepEconomy(s, []);
    expect(s.pickups.some((pk) => pk.kind === "heart")).toBe(true);
  });
});

describe("hearts in loot vacuum", () => {
  it("a banked heart is consumed by the vacuum so the phase can end", () => {
    const s = createWorld(13, 1);
    const p = s.players[0]; if (!p) throw new Error("p1");
    p.hp = p.maxHp;
    dropPickup(s, "heart", p.x + 10, p.y, 30);
    triggerLootVacuum(s);
    for (let i = 0; i < 120 && s.phase === "loot_vacuum"; i++) stepEconomy(s, []);
    expect(s.phase).toBe("combat");
    expect(s.pickups.length).toBe(0);
  });
});
