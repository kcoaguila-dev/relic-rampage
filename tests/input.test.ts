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
const s2w = (x: number, y: number): [number, number] => [x, y];

describe("KBM / gamepad assignment", () => {
  it("1P: active KBM is never overwritten by a connected gamepad", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(-1, 0)]; // pad pushing LEFT
    im.pressKey("d", true); // KBM pushing RIGHT
    const s = createWorld(1, 1);
    const f = im.poll(s, s2w);
    expect(f.players[0]?.moveX).toBe(1); // KBM wins
  });
  it("1P: idle KBM falls back to gamepad 1", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(-1, 0)];
    const s = createWorld(1, 1);
    const f = im.poll(s, s2w);
    expect(f.players[0]?.moveX).toBe(-1);
  });
  it("co-op: pads map strictly to P2-P4 and never drive P1", () => {
    const im = new InputManager();
    im.padsOverride = [fakePad(1, 0), fakePad(0, 1), fakePad(-1, 0)];
    const s = createWorld(1, 3);
    const f = im.poll(s, s2w);
    expect(f.players[0]?.moveX).toBe(0); // P1 KBM idle, pad 1 must NOT leak in
    expect(f.players[1]?.moveX).toBe(1); // P2 <- pads[0]
    expect(f.players[2]?.moveY).toBe(1); // P3 <- pads[1]
  });
  it("clearTransient releases stuck keys and mouse (alt-tab safety)", () => {
    const im = new InputManager();
    im.pressKey("w", true); im.mouseDown = true;
    im.clearTransient();
    const s = createWorld(1, 1);
    const f = im.poll(s, s2w);
    expect(f.players[0]?.moveY).toBe(0);
    expect(f.players[0]?.fire).toBe(false);
  });
});
