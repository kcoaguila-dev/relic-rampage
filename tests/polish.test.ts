import { describe, expect, it } from "vitest";
import { applyPalette, PALETTE } from "../src/render/palette.js";
import { renderModal, runSummaryHtml, type ModalActions } from "../src/ui/modals.js";
import { bar10, renderHud } from "../src/ui/hud.js";
import { TEMP_WEAPONS } from "../src/data/weapons.js";
import { createWorld } from "../src/sim/step.js";

/** Minimal DOM stand-ins: renderModal only needs style, innerHTML and
 *  querySelectorAll("button") with getAttribute/addEventListener. */
class FakeButton {
  private readonly attrs = new Map<string, string>();
  private readonly listeners: (() => void)[] = [];
  constructor(tagAttrs: string) {
    for (const m of tagAttrs.matchAll(/([\w-]+)="([^"]*)"/g)) this.attrs.set(m[1] as string, m[2] as string);
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  addEventListener(_type: string, fn: () => void): void {
    this.listeners.push(fn);
  }
  click(): void {
    for (const fn of this.listeners) fn();
  }
}
class FakeEl {
  style = { display: "" };
  buttons: FakeButton[] = [];
  private html = "";
  set innerHTML(v: string) {
    this.html = v;
    this.buttons = [...v.matchAll(/<button([^>]*)>/g)].map((m) => new FakeButton(m[1] as string));
  }
  get innerHTML(): string {
    return this.html;
  }
  querySelectorAll(_sel: string): FakeButton[] {
    return this.buttons;
  }
}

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
  it("victory modal offers Endless / End Run and wires both buttons; a won run ends as RUN COMPLETE", () => {
    const s = createWorld(62, 1);
    s.phase = "victory";
    s.campaignWon = true;
    const calls: string[] = [];
    const actions: ModalActions = {
      shopBuy: () => calls.push("buy"),
      shopReroll: () => calls.push("reroll"),
      shopLock: () => calls.push("lock"),
      shopLeave: () => calls.push("leave"),
      continueEndless: () => calls.push("endless"),
      endRun: () => calls.push("end"),
    };
    const el = new FakeEl();
    expect(renderModal(el as unknown as HTMLElement, s, actions)).toBe("victory");
    expect(el.innerHTML).toContain("VICTORY!"); // mockup plaque copy
    expect(el.buttons.length).toBe(2);
    el.buttons[0]?.click();
    el.buttons[1]?.click();
    expect(calls).toEqual(["endless", "end"]);
    // After ending: the summary is a completion, not a death.
    s.gameOver = true;
    renderModal(el as unknown as HTMLElement, s, actions);
    expect(el.innerHTML).toContain("RUN COMPLETE");
    expect(el.innerHTML).not.toContain("RUN ENDED");
    // A plain death reads RUN ENDED (mockup copy).
    const d = createWorld(63, 1);
    d.gameOver = true;
    renderModal(el as unknown as HTMLElement, d, actions);
    expect(el.innerHTML).toContain("RUN ENDED");
  });
  it("game-over RETRY is labeled by the checkpoint's act, and absent without a this-run checkpoint", () => {
    const s = createWorld(64, 1);
    s.gameOver = true;
    s.actIndex = 3; // died in Act 3…
    const calls: string[] = [];
    const base: ModalActions = {
      shopBuy: () => undefined, shopReroll: () => undefined, shopLock: () => undefined,
      shopLeave: () => undefined, continueEndless: () => undefined, endRun: () => undefined,
      retryCheckpoint: () => calls.push("retry"),
      newRun: () => calls.push("new"),
    };
    const el = new FakeEl();
    // …but this run's checkpoint is from Act 2: the button must say so.
    renderModal(el as unknown as HTMLElement, s, { ...base, retryActIndex: 2 });
    expect(el.innerHTML).toContain("RETRY ACT 2");
    expect(el.innerHTML).not.toContain("RETRY ACT 3");
    el.buttons.find((b) => b.getAttribute("data-action") === "retry")?.click();
    expect(calls).toEqual(["retry"]);
    // No this-run checkpoint (died in Act 1): no RETRY button at all,
    // even if some other run's checkpoint exists in localStorage.
    renderModal(el as unknown as HTMLElement, s, { ...base, hasCheckpoint: true });
    expect(el.innerHTML).not.toContain("RETRY ACT");
  });
  it("shop cards an item cannot afford are marked: cant-afford class, ✗ price tag, disabled buy button", () => {
    const s = createWorld(65, 1);
    s.phase = "shop";
    s.shared.gems = 10;
    s.shopStock = [
      { itemId: "damage", price: 45, sold: false, locked: false },
      { itemId: "heal", price: 5, sold: false, locked: false },
    ];
    const actions: ModalActions = {
      shopBuy: () => undefined, shopReroll: () => undefined, shopLock: () => undefined,
      shopLeave: () => undefined, continueEndless: () => undefined, endRun: () => undefined,
    };
    const el = new FakeEl();
    expect(renderModal(el as unknown as HTMLElement, s, actions)).toBe("shop");
    // The 45-gem card against 10 gems: visibly unaffordable.
    expect(el.innerHTML).toContain("shop-card cant-afford");
    expect(el.innerHTML).toContain("✗ 💎 45");
    expect(el.innerHTML).toContain('data-buy="0" disabled');
    // The 5-gem card renders normally.
    expect(el.innerHTML).toContain("💎 5");
    expect(el.innerHTML).not.toContain("✗ 💎 5");
    expect(el.innerHTML).toContain('data-buy="1">');
  });
  it("HUD never throws on out-of-range bars (regression: Greed battery 140 crashed the loop, repeat(-4))", () => {
    const s = createWorld(64, 1);
    const p = s.players[0]; if (!p) throw new Error("player");
    p.fates.push("greed");
    p.tempWeaponId = "minigun";
    p.tempWeaponBattery = Math.round((TEMP_WEAPONS["minigun"]?.batteryMax ?? 100) * 1.4); // the exact crash state
    const el = new FakeEl();
    expect(() => renderHud(el as unknown as HTMLElement, s, 60)).not.toThrow();
    expect(el.innerHTML).toContain("Minigun"); // HUD shows the weapon display name
    expect(bar10(1.4)).toBe("█".repeat(10));
    expect(bar10(-0.4)).toBe("░".repeat(10));
    expect(bar10(0.5)).toBe("█".repeat(5) + "░".repeat(5));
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
