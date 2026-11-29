import { ARENA_HEIGHT, ARENA_WIDTH, TILE_SIZE, type CoverState } from "./types.js";

export const GRID_COLS = Math.ceil(ARENA_WIDTH / TILE_SIZE);   // 40
export const GRID_ROWS = Math.ceil(ARENA_HEIGHT / TILE_SIZE);  // 23

export interface Rect { x: number; y: number; w: number; h: number; }
/** Default (arena 0) cover, kept for tests/back-compat. Live games use WorldState.obstacles. */
export const ARENA_OBSTACLES: readonly Rect[] = [
  { x: 384, y: 240, w: 96, h: 240 },
  { x: 1440, y: 600, w: 96, h: 240 },
  { x: 864, y: 96, w: 192, h: 48 },
  { x: 864, y: 936, w: 192, h: 48 },
];

export function tileIndex(tx: number, ty: number): number { return ty * GRID_COLS + tx; }
export function worldToTile(x: number, y: number): [number, number] {
  return [Math.min(GRID_COLS - 1, Math.max(0, Math.floor(x / TILE_SIZE))),
          Math.min(GRID_ROWS - 1, Math.max(0, Math.floor(y / TILE_SIZE)))];
}
export function isBlockedTile(tx: number, ty: number, obstacles: readonly Rect[] = ARENA_OBSTACLES): boolean {
  const cx = tx * TILE_SIZE + TILE_SIZE / 2, cy = ty * TILE_SIZE + TILE_SIZE / 2;
  for (const o of obstacles) if (cx >= o.x && cx < o.x + o.w && cy >= o.y && cy < o.y + o.h) return true;
  return false;
}
export function computeBlocked(obstacles: readonly Rect[]): boolean[] {
  const out: boolean[] = [];
  for (let ty = 0; ty < GRID_ROWS; ty++) for (let tx = 0; tx < GRID_COLS; tx++) out.push(isBlockedTile(tx, ty, obstacles));
  return out;
}
export const BLOCKED: readonly boolean[] = computeBlocked(ARENA_OBSTACLES);

/** BFS distance field from target tiles. -1 = unreachable/blocked. */
export function computeFlowField(targets: ReadonlyArray<readonly [number, number]>, obstacles: readonly Rect[] = ARENA_OBSTACLES): number[] {
  const blocked = computeBlocked(obstacles);
  const dist: number[] = new Array<number>(GRID_COLS * GRID_ROWS).fill(-1);
  const queue: number[] = [];
  for (const [tx, ty] of targets) {
    if (tx < 0 || ty < 0 || tx >= GRID_COLS || ty >= GRID_ROWS) continue;
    const i = tileIndex(tx, ty); if (dist[i] === -1 && !blocked[i]) { dist[i] = 0; queue.push(i); }
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]; if (cur === undefined) break;
    const cx = cur % GRID_COLS, cy = Math.floor(cur / GRID_COLS); const d = (dist[cur] ?? -1) + 1;
    const neighbours: ReadonlyArray<readonly [number, number]> = [[cx+1,cy],[cx-1,cy],[cx,cy+1],[cx,cy-1]];
    for (const [nx, ny] of neighbours) {
      if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
      const ni = tileIndex(nx, ny);
      if (dist[ni] === -1 && !blocked[ni]) { dist[ni] = d; queue.push(ni); }
    }
  }
  return dist;
}

export function flowDirection(dist: readonly number[], x: number, y: number): [number, number] {
  const [tx, ty] = worldToTile(x, y);
  let best = dist[tileIndex(tx, ty)] ?? -1; let bx = tx, by = ty;
  const cand: ReadonlyArray<readonly [number, number]> = [[tx+1,ty],[tx-1,ty],[tx,ty+1],[tx,ty-1],[tx+1,ty+1],[tx+1,ty-1],[tx-1,ty+1],[tx-1,ty-1]];
  for (const [nx, ny] of cand) {
    if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
    const d = dist[tileIndex(nx, ny)] ?? -1;
    if (d !== -1 && (best === -1 || d < best)) { best = d; bx = nx; by = ny; }
  }
  const cx = bx * TILE_SIZE + TILE_SIZE / 2, cy = by * TILE_SIZE + TILE_SIZE / 2;
  const dx = cx - x, dy = cy - y; const len = Math.hypot(dx, dy);
  if (len < 0.001 || best === -1) return [0, 0];
  return [dx / len, dy / len];
}

export function resolveObstacleCollision(x: number, y: number, radius: number, obstacles: readonly Rect[] = ARENA_OBSTACLES): [number, number] {
  let nx = x, ny = y;
  for (const o of obstacles) {
    const closestX = Math.min(o.x + o.w, Math.max(o.x, nx));
    const closestY = Math.min(o.y + o.h, Math.max(o.y, ny));
    const dx = nx - closestX, dy = ny - closestY; const d2 = dx * dx + dy * dy;
    if (d2 < radius * radius) {
      if (d2 > 0.0001) { const d = Math.sqrt(d2); nx = closestX + (dx / d) * radius; ny = closestY + (dy / d) * radius; }
      else {
        // Centre inside the rect: eject through the NEAREST face. The old
        // always-up ejection could push an entity out through the far
        // side of a thick wall (e.g. strand a player outside the arena's
        // perimeter ring after an arena transition dropped a wall on them).
        const dl = nx - o.x, dr = o.x + o.w - nx, dt2 = ny - o.y, db = o.y + o.h - ny;
        const m = Math.min(dl, dr, dt2, db);
        if (m === dl) nx = o.x - radius;
        else if (m === dr) nx = o.x + o.w + radius;
        else if (m === dt2) ny = o.y - radius;
        else ny = o.y + o.h + radius;
      }
    }
  }
  return [nx, ny];
}

export type { CoverState };
