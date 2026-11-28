import type { CoverState, TrapState } from "../sim/types.js";

export interface ArenaLayout { id: string; name: string; obstacles: CoverState[]; traps: TrapState[]; }
function cover(x: number, y: number, w: number, h: number, destructible: boolean, hp = 0, explosive = false): CoverState {
  const c: CoverState = { x, y, w, h, destructible, hp: destructible ? hp : 0, maxHp: destructible ? hp : 0 };
  if (explosive) c.explosive = true;
  return c;
}
/** Explosive relic urn: fragile, blows a 130px AoE when destroyed. */
function urn(x: number, y: number): CoverState { return cover(x, y, 48, 48, true, 20, true); }
/** Floor trap plate (96x96). `offset` staggers the deterministic cycle. */
function trap(x: number, y: number, offset: number): TrapState { return { x, y, w: 96, h: 96, offset }; }

/** Four tighter, distinct combat footprints inside the 1920x1080 grid.
 *  All geometry is tile-aligned (48px), the centre spawn (960, 540) is
 *  always clear, and every layout leaves flow-field routes from all eight
 *  spawn gates to the centre (covered by tests). */
export const ARENAS: readonly ArenaLayout[] = [
  { id: "twin-choke", name: "Twin-Choke Bridge", obstacles: [
    // Two indestructible walls with a single 96px centre gap each: the only
    // way across is the choke. (All geometry is tile-aligned — a wall edge
    // landing mid-tile makes the flow field's centre-sampled blocked test
    // disagree with collision and wedges enemies against the wall tip.)
    cover(624, 96, 48, 384, false), cover(624, 576, 48, 432, false),
    cover(1248, 96, 48, 384, false), cover(1248, 576, 48, 432, false),
    cover(432, 480, 96, 96, true, 60), cover(1392, 480, 96, 96, true, 60),
    urn(528, 528), urn(1344, 528),
  ], traps: [trap(864, 240, 0), trap(864, 720, 61)] },
  { id: "pillar-sanctum", name: "4-Pillar Sanctum", obstacles: [
    cover(672, 288, 96, 96, false), cover(1152, 288, 96, 96, false),
    cover(672, 672, 96, 96, false), cover(1152, 672, 96, 96, false),
    cover(768, 240, 96, 48, true, 50), cover(1056, 240, 96, 48, true, 50),
    cover(768, 768, 96, 48, true, 50), cover(1056, 768, 96, 48, true, 50),
    urn(576, 288), urn(1296, 288), urn(576, 672), urn(1296, 672),
  ], traps: [trap(432, 480, 30), trap(1392, 480, 91)] },
  { id: "crate-maze", name: "Destructible Crate Maze", obstacles: [
    cover(288, 240, 480, 48, true, 40), cover(1152, 240, 480, 48, true, 40),
    cover(288, 768, 480, 48, true, 40), cover(1152, 768, 480, 48, true, 40),
    cover(480, 384, 48, 336, true, 40), cover(1392, 384, 48, 336, true, 40),
    urn(912, 384), urn(912, 672),
  ], traps: [trap(720, 480, 0), trap(1104, 480, 61)] },
  { id: "inner-ring", name: "Inner Ring Courtyard", obstacles: [
    // A stone ring around the spawn with one 96px door per cardinal side.
    cover(432, 240, 384, 48, false), cover(1104, 240, 384, 48, false),
    cover(432, 768, 384, 48, false), cover(1104, 768, 384, 48, false),
    cover(432, 288, 48, 192, false), cover(432, 576, 48, 192, false),
    cover(1440, 288, 48, 192, false), cover(1440, 576, 48, 192, false),
    cover(912, 336, 96, 48, true, 50),
    urn(528, 336), urn(1344, 672), urn(240, 528),
  ], traps: [trap(624, 624, 0), trap(1056, 864, 61)] },
];
export function loadArenaObstacles(arenaIndex: number): CoverState[] {
  const layout = ARENAS[arenaIndex % ARENAS.length] ?? ARENAS[0];
  if (!layout) return [];
  return layout.obstacles.map((o) => ({ ...o }));
}
export function loadArenaTraps(arenaIndex: number): TrapState[] {
  const layout = ARENAS[arenaIndex % ARENAS.length] ?? ARENAS[0];
  if (!layout) return [];
  return layout.traps.map((t) => ({ ...t }));
}
export function arenaName(arenaIndex: number): string {
  return (ARENAS[arenaIndex % ARENAS.length] ?? ARENAS[0])?.name ?? "Arena";
}
