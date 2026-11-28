import { Application, Container, Graphics } from "pixi.js";
import { ARENA_HEIGHT, ARENA_WIDTH, PLAYER_RADIUS, PROJECTILE_RADIUS, TILE_SIZE, type SimEvent, type WorldState } from "../sim/types.js";
import { GRID_COLS as GRID_W, GRID_ROWS as GRID_H } from "../sim/flowField.js";
import { PALETTE } from "./palette.js";
import { Camera } from "./camera.js";

interface Ghost { x: number; y: number; ttl: number; }

/** Barrel tip 34px from the player along the aim DIRECTION (aim itself is unnormalized). */
export function barrelEndpoint(x: number, y: number, aimX: number, aimY: number): [number, number] {
  const len = Math.hypot(aimX, aimY);
  if (len < 0.001) return [x, y];
  return [x + (aimX / len) * 34, y + (aimY / len) * 34];
}

export class Renderer {
  debugOverlay = false;
  readonly app = new Application();
  readonly camera = new Camera();
  private readonly world = new Container();
  private readonly gfx = new Graphics();
  private readonly fx = new Graphics(); // separate layer: Pixi arc() on the shared path drew a stray line from (0,0)
  private readonly ghosts: Ghost[] = [];
  scale = 1; offsetX = 0; offsetY = 0;
  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ background: PALETTE.floor, antialias: true, resizeTo: window });
    parent.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.world.addChild(this.gfx); this.world.addChild(this.fx);
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }
  private resize(): void {
    this.scale = Math.min(window.innerWidth / ARENA_WIDTH, window.innerHeight / ARENA_HEIGHT);
    this.offsetX = (window.innerWidth - ARENA_WIDTH * this.scale) / 2;
    this.offsetY = (window.innerHeight - ARENA_HEIGHT * this.scale) / 2;
  }
  /** F3 overlay: hitboxes for every entity + flow-field direction arrows per tile. */
  private drawDebug(state: WorldState): void {
    const g = this.gfx;
    g.rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).stroke({ width: 2, color: 0xffffff, alpha: 0.35 });
    for (const e of state.enemies) g.circle(e.x, e.y, e.radius).stroke({ width: 1, color: 0xffffff, alpha: 0.6 });
    for (const p of state.players) g.circle(p.x, p.y, PLAYER_RADIUS).stroke({ width: 1, color: 0xffffff, alpha: 0.8 });
    for (const pr of state.projectiles) g.circle(pr.x, pr.y, PROJECTILE_RADIUS).stroke({ width: 1, color: 0xffff00, alpha: 0.7 });
    const dist = state.flowDistances;
    if (dist.length === GRID_W * GRID_H) {
      const nb: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let ty = 0; ty < GRID_H; ty++) for (let tx = 0; tx < GRID_W; tx++) {
        const d = dist[ty * GRID_W + tx] ?? -1; if (d <= 0) continue;
        let bx = 0, by = 0, bd = d;
        for (const [dx, dy] of nb) { const nd = dist[(ty + dy) * GRID_W + (tx + dx)] ?? -1; if (nd >= 0 && nd < bd) { bd = nd; bx = dx; by = dy; } }
        if (bx === 0 && by === 0) continue;
        const cx = tx * TILE_SIZE + TILE_SIZE / 2, cy = ty * TILE_SIZE + TILE_SIZE / 2;
        g.moveTo(cx, cy); g.lineTo(cx + bx * 14, cy + by * 14).stroke({ width: 1, color: 0x00e5ff, alpha: 0.35 });
      }
    }
  }
  screenToWorld(sx: number, sy: number): [number, number] {
    const s = this.viewScale || this.scale;
    return [(sx - (this.viewX || this.offsetX) - this.camera.offsetX * s) / s, (sy - (this.viewY || this.offsetY) - this.camera.offsetY * s) / s];
  }
  handleEvents(events: readonly SimEvent[], now: number): void {
    for (const e of events) {
      if (e.type === "ENEMY_KILLED") { this.camera.addTrauma(0.25); this.camera.hitstop(20, now); }
      if (e.type === "PLAYER_HURT") this.camera.addTrauma(0.45);
      if (e.type === "PLAYER_DASH") this.camera.addTrauma(0.12);
      if (e.type === "NUKE_TRIGGERED") { this.camera.addTrauma(1); this.camera.hitstop(45, now); }
    }
  }
  private viewScale = 0; private viewX = 0; private viewY = 0;
  render(state: WorldState, dtSeconds: number): void {
    this.camera.update(dtSeconds);
    // Dynamic bounding-box camera for co-op: fit all players (+padding), clamped to the arena view.
    let targetScale = this.scale, targetX = this.offsetX, targetY = this.offsetY;
    if (state.players.length > 1) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of state.players) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
      const bw = Math.max(320, maxX - minX + 520), bh = Math.max(240, maxY - minY + 400);
      // fitScale (this.scale) fits the WHOLE arena: it is the zoom FLOOR, so the camera
      // never zooms out past the arena bounds. Close-together players may zoom IN to 1.25x.
      const fitScale = this.scale;
      const bboxFit = Math.min(window.innerWidth / bw, window.innerHeight / bh);
      targetScale = Math.min(fitScale * 1.25, Math.max(fitScale, bboxFit));
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      targetX = window.innerWidth / 2 - cx * targetScale;
      targetY = window.innerHeight / 2 - cy * targetScale;
      targetX = Math.min(Math.max(targetX, window.innerWidth - ARENA_WIDTH * targetScale), 0 + Math.max(0, (window.innerWidth - ARENA_WIDTH * targetScale) / 2));
      targetY = Math.min(Math.max(targetY, window.innerHeight - ARENA_HEIGHT * targetScale), Math.max(0, (window.innerHeight - ARENA_HEIGHT * targetScale) / 2));
      if (targetScale >= this.scale - 0.001) { targetScale = this.scale; targetX = this.offsetX; targetY = this.offsetY; }
    }
    if (this.viewScale === 0) { this.viewScale = targetScale; this.viewX = targetX; this.viewY = targetY; }
    const lerp = Math.min(1, dtSeconds * 5);
    this.viewScale += (targetScale - this.viewScale) * lerp;
    this.viewX += (targetX - this.viewX) * lerp;
    this.viewY += (targetY - this.viewY) * lerp;
    this.world.scale.set(this.viewScale);
    this.world.x = this.viewX + this.camera.offsetX * this.viewScale;
    this.world.y = this.viewY + this.camera.offsetY * this.viewScale;
    const g = this.gfx; g.clear(); this.fx.clear();
    g.rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).fill(PALETTE.floor);
    g.setStrokeStyle({ width: 1, color: PALETTE.grid });
    for (let x = 0; x <= ARENA_WIDTH; x += 48) { g.moveTo(x, 0); g.lineTo(x, ARENA_HEIGHT); }
    for (let y = 0; y <= ARENA_HEIGHT; y += 48) { g.moveTo(0, y); g.lineTo(ARENA_WIDTH, y); }
    g.stroke();
    for (const o of state.obstacles) {
      const alpha = o.destructible ? 0.45 + 0.55 * (o.hp / Math.max(1, o.maxHp)) : 1;
      g.rect(o.x, o.y, o.w, o.h).fill({ color: o.destructible ? PALETTE.cover : PALETTE.wall, alpha });
    }
    g.rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).stroke({ width: 4, color: PALETTE.wall });
    // Dash ghost trail (render-side history)
    for (const p of state.players) if (p.iframeTicks > 0 && p.dashTicks > 0) this.ghosts.push({ x: p.x, y: p.y, ttl: 0.25 });
    if (this.debugOverlay) this.drawDebug(state);
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const gh = this.ghosts[i]; if (!gh) continue; gh.ttl -= dtSeconds;
      if (gh.ttl <= 0) { this.ghosts.splice(i, 1); continue; }
      g.circle(gh.x, gh.y, 20).fill({ color: PALETTE.player, alpha: 0.35 * (gh.ttl / 0.25) });
    }
    for (const pk of state.pickups) {
      if (pk.kind === "gem") g.circle(pk.x, pk.y, 7).fill(PALETTE.gem);
      else if (pk.kind === "heart") { g.circle(pk.x, pk.y, 9).fill(PALETTE.heart); g.rect(pk.x - 2, pk.y - 6, 4, 12).fill(0xffffff); g.rect(pk.x - 6, pk.y - 2, 12, 4).fill(0xffffff); }
      else if (pk.kind === "key") g.circle(pk.x, pk.y, 8).fill(PALETTE.key);
      else if (pk.kind === "nuke") g.circle(pk.x, pk.y, 10).fill(PALETTE.key).stroke({ width: 2, color: 0xffffff });
      else g.rect(pk.x - 10, pk.y - 10, 20, 20).fill(PALETTE.multiplier).stroke({ width: 2, color: 0xffffff });
    }
    const kindColor: Record<string, number> = { swarmer: PALETTE.enemy, runner: PALETTE.runner, spitter: PALETTE.spitter, brute: PALETTE.elite, totem: PALETTE.totem };
    for (const e of state.enemies) {
      const flash = e.hitFlashTicks > 0;
      g.circle(e.x, e.y, e.radius).fill(flash ? 0xffffff : (kindColor[e.kind] ?? PALETTE.enemy));
      if (e.shieldHp > 0) g.circle(e.x, e.y, e.radius + 5).stroke({ width: 3, color: PALETTE.shield });
      if (e.markedTicks > 0) g.circle(e.x, e.y, e.radius + 9).stroke({ width: 2, color: PALETTE.multiplier });
      if (e.hp < e.maxHp) g.rect(e.x - e.radius, e.y - e.radius - 10, e.radius * 2 * Math.max(0, e.hp / e.maxHp), 4).fill(PALETTE.enemy);
    }
    for (const pr of state.projectiles) {
      if (pr.lifeTicks <= 0) continue;
      if (!pr.friendly) { g.circle(pr.x, pr.y, 6).fill(PALETTE.spitter); continue; }
      g.circle(pr.x, pr.y, 5).fill(PALETTE.player);
      g.circle(pr.x, pr.y, 2).fill(PALETTE.playerCore);
    }
    const playerColors = [PALETTE.player, PALETTE.gem, PALETTE.multiplier, PALETTE.key];
    for (const p of state.players) {
      const color = playerColors[p.id % playerColors.length] ?? PALETTE.player;
      if (p.downed) {
        g.circle(p.x, p.y, PLAYER_RADIUS).fill({ color: PALETTE.downed, alpha: 0.7 });
        this.fx.circle(p.x, p.y, 36).stroke({ width: 2, color, alpha: 0.35 });
        // moveTo the arc's start point first: Pixi connects an arc to the path's
        // current point, which is (0,0) on a freshly cleared Graphics — that
        // connecting segment was the corner-to-player line on every death screen
        // (solo death also sets downed=true, sim/step.ts). The gun barrel was
        // innocent; two earlier fixes treated the wrong drawing call.
        this.fx.moveTo(p.x, p.y - 36);
        this.fx.arc(p.x, p.y, 36, -Math.PI / 2, -Math.PI / 2 + (p.reviveProgressTicks / 150) * Math.PI * 2).stroke({ width: 6, color });
        continue;
      }
      g.circle(p.x, p.y, 20).fill(color);
      g.circle(p.x, p.y, 8).fill(PALETTE.playerCore);
      // Gun barrel as a filled quad (path-free): the moveTo/lineTo version could
      // still emit a (0,0)-origin segment on the death frame in Pixi v8, even with
      // the aim normalized — a polygon shape instruction cannot.
      const bp = barrelEndpoint(p.x, p.y, p.aimX, p.aimY);
      const ux = (bp[0] - p.x) / 34, uy = (bp[1] - p.y) / 34; // unit aim (barrel is 34 long)
      const px = -uy * 1.5, py = ux * 1.5; // perpendicular half-width
      if (ux !== 0 || uy !== 0) this.fx.poly([p.x + px, p.y + py, bp[0] + px, bp[1] + py, bp[0] - px, bp[1] - py, p.x - px, p.y - py]).fill(color);
      if (p.hp < p.maxHp) g.rect(p.x - 20, p.y - 32, 40 * Math.max(0, p.hp / p.maxHp), 4).fill(color);
    }
  }
}
