import { describe, expect, it } from "vitest";
import { applyPalette, PALETTE } from "../src/render/palette.js";
import { runSummaryHtml } from "../src/ui/modals.js";
import { createWorld } from "../src/sim/step.js";

describe("Phase 6 polish", () => {
  it("colorblind palette swaps enemy/player hues and restores cleanly", () => {
    const defEnemy = PALETTE.enemy; const defPlayer = PALETTE.player;
    applyPalette("colorblind");
    expect(PALETTE.enemy).not.toBe(defEnemy);
    expect(PALETTE.player).not.toBe(defPlayer);
    applyPalette("default");
    expect(PALETTE.enemy).toBe(defEnemy);
    expect(PALETTE.player).toBe(defPlayer);
  });
  it("every Fate has an icon", async () => {
    const { FATES, FATE_IDS } = await import("../src/data/fates.js");
    for (const id of FATE_IDS) expect(FATES[id].icon.length).toBeGreaterThan(0);
  });
  it("run summary reports act, time, kills, gems and score", () => {
    const s = createWorld(61, 1);
    s.shared.totalKills = 42; s.shared.totalGemsCollected = 137; s.shared.score = 9001;
    s.tick = 3600 + 60 * 23; s.actIndex = 2;
    const html = runSummaryHtml(s);
    expect(html).toContain("Act 2");
    expect(html).toContain("42");
    expect(html).toContain("137");
    expect(html).toContain("9001");
    expect(html).toContain("1:23");
  });
});
