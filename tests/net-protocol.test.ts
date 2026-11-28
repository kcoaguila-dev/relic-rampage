import { describe, expect, it } from "vitest";
import { decodeInput, encodeInput, NetMessageSchema } from "../src/net/protocol.js";
import { emptyPlayerInput, type PlayerInput } from "../src/sim/types.js";

describe("input quantization codec", () => {
  it("round-trips representative inputs within quantization error", () => {
    const cases: PlayerInput[] = [
      { moveX: 0, moveY: 0, aimX: 1, aimY: 0, fire: false, dash: false, nuke: false, interact: false },
      { moveX: 1, moveY: -1, aimX: 300, aimY: 400, fire: true, dash: true, nuke: false, interact: false },
      { moveX: -0.5, moveY: 0.25, aimX: -1, aimY: -1, fire: false, dash: false, nuke: true, interact: true },
      { moveX: 0.33, moveY: -0.66, aimX: 0, aimY: 0, fire: true, dash: false, nuke: false, interact: false },
    ];
    for (const inp of cases) {
      const out = decodeInput(encodeInput(7, inp));
      expect(Math.abs(out.moveX - inp.moveX)).toBeLessThan(0.01);
      expect(Math.abs(out.moveY - inp.moveY)).toBeLessThan(0.01);
      // Aim decodes to the same DIRECTION (unit vector), regardless of input magnitude.
      const inLen = Math.hypot(inp.aimX, inp.aimY);
      if (inLen > 0.01) {
        expect(Math.abs(out.aimX - inp.aimX / inLen)).toBeLessThan(0.001);
        expect(Math.abs(out.aimY - inp.aimY / inLen)).toBeLessThan(0.001);
      } else { expect(out.aimX).toBe(0); expect(out.aimY).toBe(0); }
      expect(out.fire).toBe(inp.fire); expect(out.dash).toBe(inp.dash);
      expect(out.nuke).toBe(inp.nuke); expect(out.interact).toBe(inp.interact);
    }
  });
  it("is deterministic: same input encodes identically (lockstep bit-identity)", () => {
    const inp: PlayerInput = { ...emptyPlayerInput(), moveX: 0.7, aimX: 123, aimY: -45, fire: true };
    expect(encodeInput(3, inp)).toEqual(encodeInput(3, inp));
  });
  it("message schema validates good traffic and rejects garbage fail-closed", () => {
    expect(NetMessageSchema.safeParse({ type: "input", frames: [encodeInput(0, emptyPlayerInput())] }).success).toBe(true);
    expect(NetMessageSchema.safeParse({ type: "input", frames: [{ t: -1, mx: 0, my: 0, ax: 0, ay: 0, b: 0 }] }).success).toBe(false);
    expect(NetMessageSchema.safeParse({ type: "command", cmd: "portal", value: "fate", atTick: 10 }).success).toBe(true);
    expect(NetMessageSchema.safeParse({ type: "nope" }).success).toBe(false);
  });
});
