/**
 * Persistent floor decals — render-only aftermath (shell casings, splats,
 * scorch) driven by SimEvents and first-seen projectiles. Pure data, no
 * Pixi imports, so the cap/clear behaviour is unit-testable. The sim never
 * sees this: decals are cosmetic, capped, and cleared on arena transition.
 */
export type DecalKind = "casing" | "splat" | "scorch";
export interface Decal { kind: DecalKind; x: number; y: number; angle: number; seed: number }

export const MAX_DECALS = 200;

export class DecalBuffer {
  private readonly items: Decal[] = [];
  constructor(private readonly cap: number = MAX_DECALS) {}
  get length(): number { return this.items.length; }
  get all(): readonly Decal[] { return this.items; }
  /** Circular buffer: once at cap, the oldest decal is evicted. */
  push(d: Decal): void {
    this.items.push(d);
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
  }
  clear(): void { this.items.length = 0; }
}
