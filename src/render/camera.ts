// Trauma-based camera shake (render-side). shake = trauma^2 * maxOffset.
export class Camera {
  trauma = 0; offsetX = 0; offsetY = 0; hitstopUntil = 0; shakeScale = 1; // accessibility: 0..1
  addTrauma(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }
  hitstop(ms: number, now: number): void { this.hitstopUntil = Math.max(this.hitstopUntil, now + ms); }
  isHitstopped(now: number): boolean { return now < this.hitstopUntil; }
  update(dtSeconds: number): void {
    this.trauma = Math.max(0, this.trauma - dtSeconds * 1.6);
    const shake = this.trauma * this.trauma * 24 * this.shakeScale;
    this.offsetX = (Math.random() * 2 - 1) * shake;
    this.offsetY = (Math.random() * 2 - 1) * shake;
  }
}
