// Uniform-grid spatial hash, rebuilt O(N) per tick. Pure sim code.
export interface HashEntity { id: number; x: number; y: number; }

export class SpatialHash {
  readonly cellSize: number;
  private readonly buckets = new Map<number, HashEntity[]>();
  constructor(cellSize = 64) { this.cellSize = cellSize; }
  private key(cx: number, cy: number): number { return cx * 100000 + cy; }
  private cell(v: number): number { return Math.floor(v / this.cellSize); }
  clear(): void { this.buckets.clear(); }
  rebuild(entities: readonly HashEntity[]): void {
    this.clear();
    for (const e of entities) {
      const k = this.key(this.cell(e.x), this.cell(e.y));
      const arr = this.buckets.get(k); if (arr) arr.push(e); else this.buckets.set(k, [e]);
    }
  }
  /** All entities in cells overlapping the circle. Superset of true hits; callers do the exact circle check. */
  queryCircle(x: number, y: number, radius: number, out: HashEntity[] = []): HashEntity[] {
    out.length = 0;
    const minCx = this.cell(x - radius), maxCx = this.cell(x + radius);
    const minCy = this.cell(y - radius), maxCy = this.cell(y + radius);
    for (let cx = minCx; cx <= maxCx; cx++) for (let cy = minCy; cy <= maxCy; cy++) {
      const arr = this.buckets.get(this.key(cx, cy)); if (arr) out.push(...arr);
    }
    return out;
  }
}
