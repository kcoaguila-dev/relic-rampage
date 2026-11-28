import { describe, expect, it } from "vitest";
import { applyPalette, PALETTE } from "../src/render/palette.js";
import { renderModal, runSummaryHtml, type ModalActions } from "../src/ui/modals.js";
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
      choosePortal: () => calls.push("portal"),
      chooseFate: () => calls.push("fate"),
      continueEndless: () => calls.push("endless"),
      endRun: () => calls.push("end"),
    };
    const el = new FakeEl();
    expect(renderModal(el as unknown as HTMLElement, s, actions)).toBe("victory");
    expect(el.innerHTML).toContain("CAMPAIGN COMPLETE");
    expect(el.buttons.length).toBe(2);
    el.buttons[0]?.click();
    el.buttons[1]?.click();
    expect(calls).toEqual(["endless", "end"]);
    // After ending: the summary is a completion, not a death.
    s.gameOver = true;
    renderModal(el as unknown as HTMLElement, s, actions);
    expect(el.innerHTML).toContain("RUN COMPLETE");
    expect(el.innerHTML).not.toContain("RUN OVER");
    // A plain death still reads RUN OVER.
    const d = createWorld(63, 1);
    d.gameOver = true;
    renderModal(el as unknown as HTMLElement, d, actions);
    expect(el.innerHTML).toContain("RUN OVER");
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
