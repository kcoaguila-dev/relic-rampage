import { Application, Container, Graphics } from "pixi.js";
import { ARENA_HEIGHT, ARENA_WIDTH, type WorldState } from "../sim/types.js";
import { PALETTE } from "./palette.js";

export class Renderer {
  readonly app = new Application();
  private readonly world = new Container();
  private readonly gfx = new Graphics();
  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ background: PALETTE.floor, antialias: true, resizeTo: window });
    parent.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.world.addChild(this.gfx);
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }
  private resize(): void {
    const scale = Math.min(window.innerWidth / ARENA_WIDTH, window.innerHeight / ARENA_HEIGHT);
    this.world.scale.set(scale);
    this.world.x = (window.innerWidth - ARENA_WIDTH * scale) / 2;
    this.world.y = (window.innerHeight - ARENA_HEIGHT * scale) / 2;
  }
  render(state: WorldState): void {
    const g = this.gfx; g.clear();
    g.rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).fill(PALETTE.floor);
    g.setStrokeStyle({ width: 1, color: PALETTE.grid });
    for (let x = 0; x <= ARENA_WIDTH; x += 48) { g.moveTo(x, 0); g.lineTo(x, ARENA_HEIGHT); }
    for (let y = 0; y <= ARENA_HEIGHT; y += 48) { g.moveTo(0, y); g.lineTo(ARENA_WIDTH, y); }
    g.stroke();
    g.rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).stroke({ width: 4, color: PALETTE.wall });
    for (const p of state.players) {
      g.circle(p.x, p.y, 20).fill(PALETTE.player);
      g.circle(p.x, p.y, 8).fill(PALETTE.playerCore);
      g.moveTo(p.x, p.y); g.lineTo(p.x + p.aimX * 34, p.y + p.aimY * 34).stroke({ width: 3, color: PALETTE.player });
    }
    for (const e of state.enemies) g.circle(e.x, e.y, 16).fill(PALETTE.enemy);
  }
}
