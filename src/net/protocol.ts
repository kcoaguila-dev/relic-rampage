// Online co-op wire protocol (design: docs/online-coop-design.md).
// Pure data + codecs: no DOM, no sockets, no wall-clock — safe to unit-test headlessly.
import { z } from "zod";
import { RunSnapshotSchema } from "../data/schemas.js";
import type { PlayerInput } from "../sim/types.js";

/** Quantized per-player input for one tick (~7 bytes on the wire).
 *  Move axes: int8 (x127). Aim: unit vector int16 (x32767) — the sim only ever
 *  uses aim direction, and quantizing through the SAME codec for the local player
 *  is what makes every client's inputs bit-identical. Buttons: bitmask. */
export interface WireInput {
  t: number; mx: number; my: number; ax: number; ay: number; b: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export function encodeInput(tick: number, inp: PlayerInput): WireInput {
  const len = Math.hypot(inp.aimX, inp.aimY);
  const ux = len < 1e-6 ? 0 : inp.aimX / len;
  const uy = len < 1e-6 ? 0 : inp.aimY / len;
  return {
    t: tick,
    mx: Math.round(clamp(inp.moveX, -1, 1) * 127),
    my: Math.round(clamp(inp.moveY, -1, 1) * 127),
    ax: Math.round(clamp(ux, -1, 1) * 32767),
    ay: Math.round(clamp(uy, -1, 1) * 32767),
    b: (inp.fire ? 1 : 0) | (inp.dash ? 2 : 0) | (inp.nuke ? 4 : 0) | (inp.interact ? 8 : 0),
  };
}
export function decodeInput(w: WireInput): PlayerInput {
  return {
    moveX: w.mx / 127, moveY: w.my / 127,
    aimX: w.ax / 32767, aimY: w.ay / 32767,
    fire: (w.b & 1) !== 0, dash: (w.b & 2) !== 0, nuke: (w.b & 4) !== 0, interact: (w.b & 8) !== 0,
  };
}

export const WireInputSchema = z.object({
  t: z.number().int().min(0), mx: z.number().int().min(-127).max(127), my: z.number().int().min(-127).max(127),
  ax: z.number().int().min(-32767).max(32767), ay: z.number().int().min(-32767).max(32767),
  b: z.number().int().min(0).max(15),
});

/** All relay traffic. The relay forwards these verbatim; it never interprets them. */
export const NetMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), build: z.string(), version: z.literal(1) }),
  z.object({ type: z.literal("start"), seed: z.number().int() }),
  z.object({ type: z.literal("input"), frames: z.array(WireInputSchema).min(1).max(3) }),
  z.object({ type: z.literal("hash"), tick: z.number().int().min(0), hash: z.string() }),
  z.object({ type: z.literal("command"), cmd: z.enum(["shop"]), value: z.string(), atTick: z.number().int().min(0) }),
  z.object({ type: z.literal("snapshot"), snap: RunSnapshotSchema }),
  z.object({ type: z.literal("leave") }),
]);
export type NetMessage = z.infer<typeof NetMessageSchema>;
/** Shop actions travel as one command kind; value = "buy:<i>" | "reroll" |
 *  "lock:<i>" | "leave:next" | "leave:vault". */
export type NetCommand = { cmd: "shop"; value: string };
