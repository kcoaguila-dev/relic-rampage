import { Application, Container, Graphics } from "pixi.js";
import { ARENA_HEIGHT, ARENA_WIDTH, type SimEvent, type WorldState } from "../sim/types.js";
import { PALETTE } from "./palette.js";
import { Camera } from "./camera.js";

interface Ghost { x: number; y: number; ttl: number; }

export class Renderer {
  readonly app = new Application();
  readonly camera = new Camera();
  private readonly world = new Container();
  private readonly gfx = new Graphics();
  private readonly ghosts: Ghost[] = [];
  scale = 1; offsetX = 0; offsetY = 0;
  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ background: PALETTE.floor, antialias: true, resizeTo: window });
    parent.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.world.addChild(this.gfx);
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }
  private resize(): void {
    this.scale = Math.min(window.innerWidth / ARENA_WIDTH, window.innerHeight / ARENA_HEIGHT);
    this.offsetX = (window.innerWidth - ARENA_WIDTH * this.scale) / 2;
    this.offsetY = (window.innerHeight - ARENA_HEIGHT * this.scale) / 2;
  }
  screenToWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.offsetX - this.camera.offsetX * this.scale) / this.scale, (sy - this.offsetY - this.camera.offsetY * this.scale) / this.scale];
  }
  handleEvents(events: readonly SimEvent[], now: number): void {
    for (const e of events) {
      if (e.type === "ENEMY_KILLED") { this.camera.addTrauma(0.25); this.camera.hitstop(20, now); }
      if (e.type === "PLAYER_HURT") this.camera.addTrauma(0.45);
      if (e.type === "PLAYER_DASH") this.camera.addTrauma(0.12);
      if (e.type === "NUKE_TRIGGERED") { this.camera.addTrauma(1); this.camera.hitstop(45, now); }
    }
  }
  render(state: WorldState, dtSeconds: number): void {
    this.camera.update(dtSeconds);
    this.world.scale.set(this.scale);
    this.world.x = this.offsetX + this.camera.offsetX * this.scale;
    this.world.y = this.offsetY + this.camera.offsetY * this.scale;
    const g = this.gfx; g.clear();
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
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const gh = this.ghosts[i]; if (!gh) continue; gh.ttl -= dtSeconds;
      if (gh.ttl <= 0) { this.ghosts.splice(i, 1); continue; }
      g.circle(gh.x, gh.y, 20).fill({ color: PALETTE.player, alpha: 0.35 * (gh.ttl / 0.25) });
    }
    for (const pk of state.pickups) {
      if (pk.kind === "gem") g.circle(pk.x, pk.y, 7).fill(PALETTE.gem);
      else if (pk.kind === "key") g.circle(pk.x, pk.y, 8).fill(PALETTE.key);
      else if (pk.kind === "nuke") g.circle(pk.x, pk.y, 10).fill(PALETTE.key).stroke({ width: 2, color: 0xffffff });
      else g.rect(pk.x - 10, pk.y - 10, 20, 20).fill(PALETTE.multiplier).stroke({ width: 2, color: 0xffffff });
    }
    const kindColor: Record<string, number> = { swarmer: PALETTE.enemy, runner: 0xff6b60, spitter: PALETTE.spitter, brute: PALETTE.elite, totem: 0xc2185b };
    for (const e of state.enemies) {
      const flash = e.hitFlashTicks > 0;
      g.circle(e.x, e.y, e.radius).fill(flash ? 0xffffff : (kindColor[e.kind] ?? PALETTE.enemy));
      if (e.shieldHp > 0) g.circle(e.x, e.y, e.radius + 5).stroke({ width: 3, color: 0x8ecbff });
      if (e.markedTicks > 0) g.circle(e.x, e.y, e.radius + 9).stroke({ width: 2, color: PALETTE.multiplier });
      if (e.hp < e.maxHp) g.rect(e.x - e.radius, e.y - e.radius - 10, e.radius * 2 * Math.max(0, e.hp / e.maxHp), 4).fill(PALETTE.enemy);
    }
    for (const pr of state.projectiles) {
      if (pr.lifeTicks <= 0) continue;
      if (!pr.friendly) { g.circle(pr.x, pr.y, 6).fill(PALETTE.spitter); continue; }
      g.circle(pr.x, pr.y, 5).fill(PALETTE.player);
      g.circle(pr.x, pr.y, 2).fill(PALETTE.playerCore);
    }
    for (const p of state.players) {
      g.circle(p.x, p.y, 20).fill(PALETTE.player);
      g.circle(p.x, p.y, 8).fill(PALETTE.playerCore);
      g.moveTo(p.x, p.y); g.lineTo(p.x + p.aimX * 34, p.y + p.aimY * 34).stroke({ width: 3, color: PALETTE.player });
    }
  }
}
