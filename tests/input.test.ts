import { describe, expect, it } from "vitest";
import { stickVector } from "../src/input/inputManager.js";

describe("floating stick math", () => {
  it("deadzone: small deflections are zero", () => {
    expect(stickVector(4, 0)).toEqual({ x: 0, y: 0 });
    expect(stickVector(0, 0)).toEqual({ x: 0, y: 0 });
  });
  it("full deflection clamps to magnitude 1 in the drag direction", () => {
    const v = stickVector(200, 0);
    expect(v.x).toBeCloseTo(1); expect(v.y).toBeCloseTo(0);
    const d = stickVector(100, 100);
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1);
    expect(d.x).toBeCloseTo(d.y);
  });
  it("half deflection gives a rescaled analog value between deadzone and 1", () => {
    const v = stickVector(27.5, 0); // mag 0.5 -> (0.5-0.15)/0.85 = 0.41
    expect(v.x).toBeCloseTo(0.41, 1);
  });
});

import { InputManager } from "../src/input/inputManager.js";
import { createWorld } from "../src/sim/step.js";

function fakePad(moveX = 0, moveY = 0): Gamepad {
  return { axes: [moveX, moveY, 0, 0], buttons: Array.from({ length: 8 }, () => ({ pressed: false, value: 0 })) } as unknown as Gamepad;
}


describe("KBM / gamepad assignment", () => {
  it("1P: active KBM is never overwritten by a connected gamepad", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(-1, 0)]; // pad pushing LEFT
    im.pressKey("d", true); // KBM pushing RIGHT
    const s = createWorld(1, 1);
    const f = im.poll(s);
    expect(f.players[0]?.moveX).toBe(1); // KBM wins
  });
  it("1P: idle KBM falls back to gamepad 1", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(-1, 0)];
    const s = createWorld(1, 1);
    const f = im.poll(s);
    expect(f.players[0]?.moveX).toBe(-1);
  });
  it("co-op: pads map strictly to P2-P4 and never drive P1", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(1, 0), fakePad(0, 1), fakePad(-1, 0)];
    const s = createWorld(1, 3);
    const f = im.poll(s);
    expect(f.players[0]?.moveX).toBe(0); // P1 KBM idle, pad 1 must NOT leak in
    expect(f.players[1]?.moveX).toBe(1); // P2 <- pads[0]
    expect(f.players[2]?.moveY).toBe(1); // P3 <- pads[1]
  });
  it("clearTransient releases stuck keys and mouse (alt-tab safety)", () => {
    const im = new InputManager();
    im.pressKey("w", true); im.mouseDown = true;
    im.clearTransient();
    const s = createWorld(1, 1);
    const f = im.poll(s);
    expect(f.players[0]?.moveY).toBe(0);
    expect(f.players[0]?.fire).toBe(false);
  });
});

import { barrelEndpoint } from "../src/render/renderer.js";

describe("unified stop-to-shoot (all platforms; supersedes the old move+shoot rule)", () => {
  it("KBM: no fire while moving even with the mouse held; fire starts on stopping, and an idle pad never suppresses it", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(0, 0)]; // neutral pad plugged in (the original hijack scenario)
    const s = createWorld(1, 1);
    spawnEnemy(s, "swarmer", 1100, 540); // in auto-aim range, east of the player
    im.pressKey("w", true); im.pressKey("d", true); im.mouseDown = true;
    for (let i = 0; i < 120; i++) {
      const f = im.poll(s);
      expect(f.players[0]?.moveX).toBe(1);
      expect(f.players[0]?.moveY).toBe(-1);
      expect(f.players[0]?.fire).toBe(false); // moving = not shooting, mouse held or not
      expect(f.players[0]?.aimX).toBeGreaterThan(0); // aim already tracking the target
    }
    im.pressKey("w", false); im.pressKey("d", false); // stop: commit to the spot and fire
    expect(im.poll(s).players[0]?.fire).toBe(true);
  });
  it("gamepad (co-op P2): same rule — stick neutral fires at the nearest enemy, stick pushed does not", () => {
    const im = new InputManager();
    const s = createWorld(1, 2);
    const p2 = s.players[1]!;
    spawnEnemy(s, "swarmer", p2.x + 140, p2.y);
    im.padsOverride = [fakePad(0, 0)]; // P2 stick neutral
    let f = im.poll(s);
    expect(f.players[1]?.fire).toBe(true);
    expect(f.players[1]?.aimX).toBeGreaterThan(0);
    im.padsOverride = [fakePad(1, 0)]; // P2 pushing east
    f = im.poll(s);
    expect(f.players[1]?.moveX).toBe(1);
    expect(f.players[1]?.fire).toBe(false);
  });
  it("1P: a neutral (idle) pad never takes P1 back over after KBM use", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(0, 0)]; // connected but untouched
    im.pressKey("d", true);
    const s = createWorld(1, 1);
    expect(im.poll(s).players[0]?.moveX).toBe(1);
    im.pressKey("d", false); // hands off everything — idle pad must NOT hijack
    const f = im.poll(s);
    expect(f.players[0]?.moveX).toBe(0);
    expect(f.players[0]?.fire).toBe(false);
  });
  it("1P: actively using the pad after KBM hands P1 back to the gamepad (reversible latch)", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(-1, 0)]; // pad stick pushed LEFT
    im.pressKey("d", true); // KBM in use, pushing RIGHT
    const s = createWorld(1, 1);
    expect(im.poll(s).players[0]?.moveX).toBe(1); // actively-held KBM wins
    im.pressKey("d", false); // KBM released; the pad is actively used → it owns P1 now
    expect(im.poll(s).players[0]?.moveX).toBe(-1);
    // And KBM takes it back just as cleanly when used again.
    im.pressKey("d", true);
    expect(im.poll(s).players[0]?.moveX).toBe(1);
    im.pressKey("d", false);
    expect(im.poll(s).players[0]?.moveX).toBe(-1);
  });
});

describe("gun barrel endpoint (regression: the death-screen line)", () => {
  it("a far-away cursor still yields a 34px barrel, not a screen-long ray", () => {
    const [ex, ey] = barrelEndpoint(960, 540, -900, -500); // mouse parked top-left
    expect(Math.hypot(ex - 960, ey - 540)).toBeCloseTo(34);
  });
  it("zero aim draws no barrel", () => {
    expect(barrelEndpoint(100, 100, 0, 0)).toEqual([100, 100]);
  });
});

import { spawnEnemy } from "../src/sim/combat.js";

describe("touch scheme (phone)", () => {
  const setStick = (im: InputManager, x: number, y: number): void => {
    (im as unknown as { stickVec: { x: number; y: number } }).stickVec = { x, y };
  };
  it("stop-to-shoot: auto-aim tracks the nearest enemy, but fire waits for the stick to be released", () => {
    const im = new InputManager();
    im.touchMode = true;
    const s = createWorld(7, 1);
    spawnEnemy(s, "swarmer", 1100, 540); // 140px east of the player: inside the 560px auto-aim cap
    setStick(im, 1, 0); // stick held: moving east
    let f = im.poll(s);
    expect(f.players[0]?.moveX).toBe(1);
    expect(f.players[0]?.aimX).toBeGreaterThan(0); // aim already tracking
    expect(f.players[0]?.fire).toBe(false); // ...but no fire while moving
    setStick(im, 0, 0); // stick released: commit to the spot and shoot
    f = im.poll(s);
    expect(f.players[0]?.fire).toBe(true);
  });
  it("out of auto-aim range: no fire even standing still", () => {
    const im = new InputManager();
    im.touchMode = true;
    const s = createWorld(7, 1);
    spawnEnemy(s, "swarmer", 200, 540); // 760px west: beyond the cap
    setStick(im, 0, 0);
    const f = im.poll(s);
    expect(f.players[0]?.fire).toBe(false);
  });
});
