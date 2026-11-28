import { describe, expect, it } from "vitest";
import { ARP_TEMPLE, BASS_BOSS, BASS_COMBAT, BGM_BPM, LEAD, bgmModeFor, stepSeconds } from "../src/audio/bgm.js";

describe("procedural BGM (Phase D)", () => {
  it("mode selection: temple/menu states win, boss beats combat", () => {
    expect(bgmModeFor({ phase: "combat", titleOpen: true, bossAlive: true })).toBe("temple");
    expect(bgmModeFor({ phase: "fate_temple", titleOpen: false, bossAlive: false })).toBe("temple");
    expect(bgmModeFor({ phase: "portal_choice", titleOpen: false, bossAlive: true })).toBe("temple");
    expect(bgmModeFor({ phase: "victory", titleOpen: false, bossAlive: false })).toBe("temple");
    expect(bgmModeFor({ phase: "combat", titleOpen: false, bossAlive: true })).toBe("boss");
    expect(bgmModeFor({ phase: "combat", titleOpen: false, bossAlive: false })).toBe("combat");
    expect(bgmModeFor({ phase: "bonus_vault", titleOpen: false, bossAlive: false })).toBe("combat");
  });
  it("tempos match the plan: 145 BPM combat/boss, 95 BPM temple", () => {
    expect(BGM_BPM.combat).toBe(145);
    expect(BGM_BPM.boss).toBe(145);
    expect(BGM_BPM.temple).toBe(95);
    expect(stepSeconds(145)).toBeCloseTo(60 / 145 / 4, 10);
    expect(stepSeconds(95)).toBeCloseTo(60 / 95 / 4, 10);
  });
  it("pattern tables are full 32-step loops of MIDI notes or rests", () => {
    for (const table of [BASS_COMBAT, BASS_BOSS, ARP_TEMPLE, LEAD]) {
      expect(table.length).toBe(32);
      for (const n of table) if (n !== null) { expect(n).toBeGreaterThanOrEqual(12); expect(n).toBeLessThanOrEqual(96); }
    }
    expect(BASS_COMBAT.some((n) => n !== null)).toBe(true);
    expect(ARP_TEMPLE.some((n) => n !== null)).toBe(true);
  });
});
