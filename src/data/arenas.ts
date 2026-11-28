import type { CoverState } from "../sim/types.js";

export interface ArenaLayout { id: string; name: string; obstacles: CoverState[]; }
function cover(x: number, y: number, w: number, h: number, destructible: boolean, hp = 0): CoverState {
  return { x, y, w, h, destructible, hp: destructible ? hp : 0, maxHp: destructible ? hp : 0 };
}
export const ARENAS: readonly ArenaLayout[] = [
  { id: "gate-yard", name: "Gate Yard", obstacles: [
    cover(384, 240, 96, 240, true, 60), cover(1440, 600, 96, 240, true, 60),
    cover(864, 96, 192, 48, false), cover(864, 936, 192, 48, false),
  ]},
  { id: "cross-reliquary", name: "Cross Reliquary", obstacles: [
    cover(912, 300, 96, 480, true, 90), cover(660, 492, 600, 96, true, 90),
    cover(192, 192, 144, 48, false), cover(1584, 840, 144, 48, false),
    cover(192, 840, 144, 48, false), cover(1584, 192, 144, 48, false),
  ]},
  { id: "twin-vaults", name: "Twin Vaults", obstacles: [
    cover(480, 180, 48, 720, false), cover(1392, 180, 48, 720, false),
    cover(700, 500, 220, 80, true, 70), cover(1000, 500, 220, 80, true, 70),
    cover(880, 120, 160, 48, true, 50), cover(880, 912, 160, 48, true, 50),
  ]},
];
export function loadArenaObstacles(arenaIndex: number): CoverState[] {
  const layout = ARENAS[arenaIndex % ARENAS.length] ?? ARENAS[0];
  if (!layout) return [];
  return layout.obstacles.map((o) => ({ ...o }));
}
export function arenaName(arenaIndex: number): string {
  return (ARENAS[arenaIndex % ARENAS.length] ?? ARENAS[0])?.name ?? "Arena";
}
