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
