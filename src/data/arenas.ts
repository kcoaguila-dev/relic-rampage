import { ARENA_HEIGHT, ARENA_WIDTH, ARENAS_PER_ACT, BOSS_ARENA_INDEX, type CoverState, type RunePad, type TrapState } from "../sim/types.js";

export interface ArenaLayout { id: string; name: string; obstacles: CoverState[]; traps: TrapState[]; runePads?: RunePad[]; }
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
    cover(624, 144, 48, 336, false), cover(624, 576, 48, 336, false),
    cover(1248, 144, 48, 336, false), cover(1248, 576, 48, 336, false),
    cover(432, 480, 96, 96, true, 60), cover(1392, 480, 96, 96, true, 60),
    urn(528, 528), urn(1344, 528),
  ], traps: [trap(864, 240, 0), trap(864, 720, 61)], runePads: [{ x: 960, y: 528, radius: 72 }] },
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
  ], traps: [trap(624, 624, 0), trap(1056, 816, 61)], runePads: [{ x: 288, y: 288, radius: 64 }] },
  { id: "shattered-cross", name: "Shattered Cross", obstacles: [
    // A broken plus of stone walls: four quadrant fights, open crossroads.
    cover(912, 144, 48, 288, false), cover(912, 624, 48, 288, false),
    cover(480, 480, 384, 48, false), cover(1056, 480, 384, 48, false),
    cover(624, 240, 96, 48, true, 50), cover(1200, 240, 96, 48, true, 50),
    cover(624, 768, 96, 48, true, 50), cover(1200, 768, 96, 48, true, 50),
    urn(720, 240), urn(1152, 768),
  ], traps: [trap(240, 240, 0), trap(1584, 720, 61)], runePads: [{ x: 960, y: 528, radius: 72 }] },
  { id: "pillar-grid", name: "Pillar Grid", obstacles: [
    // Six stone pillars in two rows: a slalom that breaks sight lines.
    cover(480, 240, 96, 96, false), cover(912, 240, 96, 96, false), cover(1344, 240, 96, 96, false),
    cover(480, 720, 96, 96, false), cover(912, 720, 96, 96, false), cover(1344, 720, 96, 96, false),
    cover(672, 480, 96, 96, true, 50), cover(1152, 480, 96, 96, true, 50),
    urn(240, 528), urn(1632, 528),
  ], traps: [trap(672, 240, 30), trap(1152, 720, 91)] },
  { id: "the-lanes", name: "The Lanes", obstacles: [
    // Two long bars with offset gaps: three horizontal lanes, two crossings.
    cover(144, 336, 624, 48, false), cover(1056, 336, 720, 48, false),
    cover(144, 672, 432, 48, false), cover(864, 672, 912, 48, false),
    cover(816, 192, 96, 48, true, 50), cover(816, 816, 96, 48, true, 50),
    urn(480, 528), urn(1392, 528),
  ], traps: [trap(240, 480, 0), trap(1440, 480, 61)], runePads: [{ x: 960, y: 504, radius: 72 }] },
  { id: "urn-vault", name: "The Urn Vault", obstacles: [
    // You spawn inside a destructible crate vault with an urn hoard: hold
    // the north door, crack out through the crates, mind the chain reaction.
    cover(720, 336, 192, 48, true, 40), cover(1008, 336, 192, 48, true, 40),
    cover(720, 720, 480, 48, true, 40),
    cover(720, 384, 48, 336, true, 40), cover(1152, 384, 48, 336, true, 40),
    urn(864, 480), urn(1008, 480), urn(960, 576),
    urn(240, 240), urn(1632, 816),
  ], traps: [trap(432, 240, 0), trap(1392, 720, 61)] },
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
export function loadArenaRunePads(arenaIndex: number): RunePad[] {
  const layout = ARENAS[arenaIndex % ARENAS.length] ?? ARENAS[0];
  if (!layout) return [];
  return (layout.runePads ?? []).map((p) => ({ ...p }));
}
/** Playable-bounds inset: standard arenas pull the fight 3 tiles (144px)
 *  in from the arena edge; boss arenas only 1 tile (48px), so boss bullet
 *  patterns and 4-player co-op keep their dodging room. */
export function arenaInset(bossArena: boolean): number { return bossArena ? 48 : 144; }
/** Thick indestructible stone perimeter walls at the inset bounds. They
 *  are ordinary cover to the sim (collision + flow field treat them like
 *  any wall), tile-aligned, and composed ahead of the layout's own pieces
 *  by loadArena — layouts are authored to meet them without overlapping.
 *  Note the bottom wall's top edge sits at ARENA_HEIGHT - inset - 24:
 *  1080 is 22.5 tiles, so a bottom wall anchored flush to the arena edge
 *  would land mid-tile (the flow field's centre-sampled blocked test
 *  would disagree with collision). The ring closes on the last full
 *  tile boundary instead, leaving a 24px dead strip below it. */
export function perimeterObstacles(bossArena: boolean): CoverState[] {
  const inset = arenaInset(bossArena);
  // HUD safe zone: the TOP wall is always 144 thick (even on boss
  // arenas, whose other sides stay at 48) so nothing can walk, spawn,
  // or drop behind the top HUD cards (they reach ~112px down).
  const top = 144;
  const bottomY = ARENA_HEIGHT - inset - 24;
  return [
    cover(0, 0, ARENA_WIDTH, top, false),
    cover(0, bottomY, ARENA_WIDTH, inset, false),
    cover(0, top, inset, bottomY - top, false),
    cover(ARENA_WIDTH - inset, top, inset, bottomY - top, false),
  ];
}
export function arenaName(arenaIndex: number): string {
  return (ARENAS[arenaIndex % ARENAS.length] ?? ARENAS[0])?.name ?? "Arena";
}

/** Per-arena flavor: a small deterministic twist rolled from the run seed,
 *  so two runs through the same act do not play the same arenas. Pure
 *  function of (seed, act, arena) — snapshot restore replays loadArena and
 *  re-derives the same flavor, and every flavor is implemented as a rule
 *  over sim state (extra props at load, first-burst size, speed curve,
 *  drop cadence), never as stored state. Boss arenas are never flavored. */
export type ArenaFlavor = "urns" | "traps" | "surge" | "haste" | "bounty";
export const FLAVOR_LABELS: Readonly<Record<ArenaFlavor, string>> = {
  urns: "🏺 URN FIELD", traps: "🕯 TRAP HALL", surge: "⚠ SURGE", haste: "💨 HASTE", bounty: "💰 BOUNTY",
};
const FLAVOR_TABLE: readonly (ArenaFlavor | null)[] = [
  null, null, null, null, "urns", "traps", "surge", "haste", "bounty", "urns",
];
export function arenaFlavorFor(seed: number, actIndex: number, arenaIndex: number): ArenaFlavor | null {
  if (arenaIndex === BOSS_ARENA_INDEX) return null;
  const g = (actIndex - 1) * ARENAS_PER_ACT + arenaIndex;
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (g + 1), 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return FLAVOR_TABLE[h % FLAVOR_TABLE.length] ?? null;
}
