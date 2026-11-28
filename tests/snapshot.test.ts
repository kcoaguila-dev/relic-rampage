import { describe, expect, it } from "vitest";
import { createWorld, hashWorld, stepWorld } from "../src/sim/step.js";
import { loadArena, restoreFromSnapshot } from "../src/sim/progression.js";
import { deserializeSnapshot, serializeSnapshot, snapshotChecksum, toSnapshot } from "../src/sim/snapshot.js";
import { grantFate } from "../src/sim/fates.js";
import { Rng } from "../src/sim/rng.js";
import { emptyInputFrame, type WorldState } from "../src/sim/types.js";

/** Deterministic policy: same inputs for identical states. */
function policyTicks(s: WorldState, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    const t = s.tick;
    const f = emptyInputFrame(t, s.players.length);
    s.players.forEach((p, idx) => {
      const inp = f.players[idx]; if (!inp) return;
      if (p.hp <= 40) p.hp = 100;
      inp.moveX = Math.cos(t / 50 + idx); inp.moveY = Math.sin(t / 50 + idx);
      const e = s.enemies[0];
      if (e) { inp.aimX = e.x - p.x; inp.aimY = e.y - p.y; } else { inp.aimX = 1; inp.aimY = 0; }
      inp.fire = t % 2 === 0;
      inp.dash = t % 240 === idx * 60;
      inp.nuke = s.enemies.length > 14 && p.nukes > 0;
    });
    stepWorld(s, f);
    if ((s.phase as string) === "portal_choice") {
      // Deterministic portal behaviour for the replay: always Next
      const { choosePortal } = requirePortal();
      const rng = Rng.fromState(s.rngState); choosePortal(s, "next", rng, []); s.rngState = rng.state;
    }
  }
}
import { choosePortal } from "../src/sim/progression.js";
function requirePortal(): typeof import("../src/sim/progression.js") { return { choosePortal } as never; }

function reachAct2(): WorldState {
  const s = createWorld(2024, 1);
  grantFate(s, 0, "chain", []);
  const p = s.players[0]; if (!p) throw new Error("player");
  p.baseWeaponTier = 3; p.nukes = 99; p.hp = 100;
  s.shared.gems = 40; s.shared.totalGemsCollected = 40;
  const rng = new Rng(9);
  s.arenaIndex = 5; s.enemies = [];
  loadArena(s, rng, []); s.rngState = rng.state;
  for (let t = 0; t < 60 * 60 && s.actIndex === 1; t++) {
    const f = emptyInputFrame(s.tick, 1); const inp = f.players[0]; if (!inp) throw new Error("input");
    if (s.enemies.length > 0 && t % 12 === 0) inp.nuke = true;
    if (p.hp <= 40) p.hp = 100;
    stepWorld(s, f);
  }
  if (s.actIndex !== 2) throw new Error(`expected Act 2, got ${s.actIndex}`);
  return s;
}

describe("RunSnapshot serialization", () => {
  it("round-trips through JSON with a valid checksum", () => {
    const s = createWorld(88, 2);
    const snap = toSnapshot(s);
    const restored = deserializeSnapshot(serializeSnapshot(snap));
    expect(restored).toEqual(snap);
    expect(snapshotChecksum(restored)).toBe(snapshotChecksum(snap));
  });
  it("rejects tampered snapshots (checksum)", () => {
    const snap = toSnapshot(createWorld(89, 1));
    const json = serializeSnapshot(snap);
    const tampered = json.replace('"gems": 0', '"gems": 9999');
    expect(tampered).not.toBe(json);
    expect(() => deserializeSnapshot(tampered)).toThrow(/checksum/i);
  });
  it("rejects wrong schema version and malformed payloads (Zod, fail-closed)", () => {
    const snap = toSnapshot(createWorld(90, 1));
    const bad = JSON.parse(serializeSnapshot(snap)) as { snapshot: { schemaVersion: number }, checksum: string };
    bad.snapshot.schemaVersion = 99;
    expect(() => deserializeSnapshot(JSON.stringify(bad))).toThrow();
    expect(() => deserializeSnapshot("not json")).toThrow();
    expect(() => deserializeSnapshot("{}")).toThrow();
  });
});

describe("Act checkpoint determinism (Phase 5 gate)", () => {
  it("checkpoint is captured automatically at the Act 1 portal, pointing at Act 2", () => {
    const s = reachAct2();
    expect(s.lastSnapshot).not.toBeNull();
    expect(s.lastSnapshot?.actIndex).toBe(2);
    expect(s.lastSnapshot?.arenaIndex).toBe(0);
    expect(s.lastSnapshot?.players[0]?.fates).toContain("chain");
    expect(s.lastSnapshot?.players[0]?.baseWeaponTier).toBe(3);
  });
  it("save at Act 2 -> reload from JSON -> identical inputs => byte-identical hash after 1,000 ticks", () => {
    const original = reachAct2();
    const snap = original.lastSnapshot; if (!snap) throw new Error("no checkpoint");
    const json = serializeSnapshot(snap);
    const restored = restoreFromSnapshot(deserializeSnapshot(json));
    expect(restored.actIndex).toBe(2);
    expect(restored.players[0]?.fates).toContain("chain");
    expect(restored.shared.gems).toBe(original.shared.gems);
    policyTicks(original, 1000);
    policyTicks(restored, 1000);
    expect(hashWorld(restored)).toBe(hashWorld(original));
  }, 30000);
});
