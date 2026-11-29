import { Application, Container, Graphics, Sprite, Text, TilingSprite, type Texture } from "pixi.js";
import { ARENA_HEIGHT, ARENA_WIDTH, BOSS_ARENA_INDEX, PLAYER_RADIUS, PROJECTILE_RADIUS, TILE_SIZE, trapPhaseAt, type SimEvent, type WorldState } from "../sim/types.js";
import { GRID_COLS as GRID_W, GRID_ROWS as GRID_H } from "../sim/flowField.js";
import { hexerShieldTarget } from "../sim/combat.js";
import { PALETTE, isColorblindActive } from "./palette.js";
import { Camera } from "./camera.js";
import { getSpriteTexture, loadSprites, playerKeyFor, spriteKeyForEnemy, spriteKeyForPickup, type SpriteKey } from "./sprites.js";
import { DecalBuffer } from "./decals.js";

/** Per-act lighting themes (floor tint / wall / destructible cover colors).
 *  Act 1 is the shipped look; Acts 2-3 re-light the same tile art warm and
 *  cold. Endless acts cycle. Cover/wall match PALETTE's defaults in Act 1 —
 *  both palette presets share those two values, so theming them is safe. */
const ACT_THEMES: readonly { floor: number; wall: number; cover: number }[] = [
  { floor: 0x6b7494, wall: 0x2b3245, cover: 0x4a5568 },
  { floor: 0x9a7256, wall: 0x453026, cover: 0x73503a },
  { floor: 0x5d84a0, wall: 0x24333d, cover: 0x3d5f73 },
];

interface Ghost { x: number; y: number; ttl: number; pid: number; }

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
  /** Persistent floor decals (render-only aftermath, capped, per-arena). */
  readonly decals = new DecalBuffer();
  private readonly world = new Container();
  private readonly gfx = new Graphics();
  private readonly spriteLayer = new Container();
  private readonly fx = new Graphics(); // top layer (above sprites): Pixi arc() on the shared path drew a stray line from (0,0)
  private readonly ghosts: Ghost[] = [];
  private readonly pools = new Map<SpriteKey, Sprite[]>();
  private readonly cursors = new Map<SpriteKey, number>();
  private readonly seenProjectiles = new Set<number>();
  /** Player hit-flash (Phase B): render-side HP tracking — when a player's
   *  HP drops between frames, flash a white overlay for ~4 frames. The sim
   *  has no player hitFlash field and doesn't need one for a cosmetic. */
  private readonly playerPrevHp = new Map<number, number>();
  private readonly playerFlash = new Map<number, number>();
  /** Facing flip per player (bug fix 2): the hero PNGs have their firearm
   *  baked in, facing LEFT, so +1 = native (aiming left), -1 = mirrored
   *  (aiming right). Hysteresis on the aim cosine keeps near-vertical aim
   *  from flickering the sprite. */
  private readonly playerFlip = new Map<number, number>();
  /** Spawn-gate telegraph markers from SPAWN_TELEGRAPH events (tick-based). */
  private telegraphs: Array<{ x: number; y: number; until: number }> = [];
  // ---- Juice (VS-style popcorn feedback, all render-side) ----
  private readonly textLayer = new Container();
  private readonly floaters: Array<{ t: Text; ttl: number; max: number; vy: number }> = [];
  private readonly particles: Array<{ x: number; y: number; vx: number; vy: number; ttl: number; max: number; color: number; size: number }> = [];
  private streak = 0;
  private lastKillAt = -1e9;

  private spawnFloater(x: number, y: number, str: string, size: number, color: number, ttl = 0.65): void {
    let f = this.floaters.find((o) => o.ttl <= 0);
    if (!f) {
      if (this.floaters.length >= 44) return;
      const t = new Text({ text: "", style: { fontFamily: '"M PLUS Rounded 1c", sans-serif', fontSize: 25, fontWeight: "800", fill: 0xffffff, stroke: { color: 0x0b0d14, width: 4 } } });
      t.anchor.set(0.5);
      this.textLayer.addChild(t);
      f = { t, ttl: 0, max: ttl, vy: -66 };
      this.floaters.push(f);
    }
    f.t.text = str;
    f.t.style.fontSize = size;
    f.t.style.fill = color;
    f.t.position.set(x, y);
    f.t.alpha = 1;
    f.t.visible = true;
    f.ttl = ttl; f.max = ttl; f.vy = -66;
  }

  /** Seeded floor storytelling (cracked flagstones + rubble), generated
   *  once per (seed, act, arena) and cached — deterministic, render-only,
   *  placed inside the playable inset, clear of obstacles/traps/pads and
   *  the centre spawn. */
  private decorKey = "";
  private decor: { x: number; y: number; kind: number; rot: number; s: number }[] = [];
  private buildDecor(state: WorldState): void {
    const key = `${state.seed}:${state.actIndex}:${state.arenaIndex}`;
    if (key === this.decorKey) return;
    this.decorKey = key;
    let h = (state.seed ^ Math.imul(state.actIndex, 0x9e3779b9) ^ Math.imul(state.arenaIndex + 1, 0x85ebca6b)) >>> 0;
    const rnd = (): number => { h = (h + 0x6d2b79f5) >>> 0; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const inset = state.arenaIndex === BOSS_ARENA_INDEX ? 48 : 144;
    const items: typeof this.decor = [];
    let attempts = 0;
    while (items.length < 30 && attempts < 240) {
      attempts++;
      let x: number, y: number;
      if (rnd() < 0.45) {
        // Hug a wall or corner of the playable bounds.
        const edge = Math.floor(rnd() * 4);
        const along = rnd();
        const off = 54 + rnd() * 130;
        if (edge === 0) { x = inset + 40 + along * (ARENA_WIDTH - 2 * inset - 80); y = inset + off; }
        else if (edge === 1) { x = inset + 40 + along * (ARENA_WIDTH - 2 * inset - 80); y = ARENA_HEIGHT - inset - off; }
        else if (edge === 2) { x = inset + off; y = inset + 40 + along * (ARENA_HEIGHT - 2 * inset - 80); }
        else { x = ARENA_WIDTH - inset - off; y = inset + 40 + along * (ARENA_HEIGHT - 2 * inset - 80); }
      } else {
        x = inset + 40 + rnd() * (ARENA_WIDTH - 2 * inset - 80);
        y = inset + 40 + rnd() * (ARENA_HEIGHT - 2 * inset - 80);
      }
      if (Math.hypot(x - ARENA_WIDTH / 2, y - ARENA_HEIGHT / 2) < 110) continue;
      if (state.obstacles.some((o) => x > o.x - 14 && x < o.x + o.w + 14 && y > o.y - 14 && y < o.y + o.h + 14)) continue;
      if (state.traps.some((t) => x > t.x - 10 && x < t.x + t.w + 10 && y > t.y - 10 && y < t.y + t.h + 10)) continue;
      if (state.runePads.some((p) => Math.hypot(x - p.x, y - p.y) < p.radius + 16)) continue;
      items.push({ x, y, kind: rnd() < 0.55 ? 0 : 1, rot: rnd() * Math.PI, s: 0.7 + rnd() * 0.6 });
    }
    this.decor = items;
  }

  private spawnKillParticles(x: number, y: number, color: number): void {
    for (let i = 0; i < 8 && this.particles.length < 260; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 190;
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, ttl: 0.42, max: 0.42, color, size: 3 + Math.random() * 4 });
    }
  }
  private floorTile: TilingSprite | null = null;
  private lastArenaKey = "";
  scale = 1; offsetX = 0; offsetY = 0;
  /** Mouse aim reticle in world coordinates (twin-stick), set by main each
   *  frame; null hides it. The OS cursor is hidden over the canvas, so this
   *  crosshair IS the cursor during play — the twin-stick genre norm. */
  aimReticle: { x: number; y: number } | null = null;
  /** Transient chain-lightning bolts from CHAIN_ARC events (~8 ticks). */
  private arcs: { x1: number; y1: number; x2: number; y2: number; ttl: number; max: number }[] = [];
  /** Muzzle flashes (render-only): pushed on a rifle-class projectile's
   *  first sight, drawn for 3 ticks at the barrel tip. */
  private flashes: { x: number; y: number; angle: number; untilTick: number }[] = [];
  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({ background: PALETTE.floor, antialias: true, resizeTo: window });
    parent.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.world.addChild(this.gfx); this.world.addChild(this.spriteLayer); this.world.addChild(this.fx); this.world.addChild(this.textLayer);
    loadSprites(); // fire-and-forget: boot never waits, missing PNGs fall back to vector shapes
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }
  private resize(): void {
    this.scale = Math.min(window.innerWidth / ARENA_WIDTH, window.innerHeight / ARENA_HEIGHT);
    this.offsetX = (window.innerWidth - ARENA_WIDTH * this.scale) / 2;
    this.offsetY = (window.innerHeight - ARENA_HEIGHT * this.scale) / 2;
  }
  /** Pooled sprite acquisition: one Sprite per (key, frame-slot). Sprites not
   *  re-acquired this frame are hidden by endSprites(). */
  private acquire(key: SpriteKey, tex: Texture): Sprite {
    const idx = this.cursors.get(key) ?? 0;
    this.cursors.set(key, idx + 1);
    let pool = this.pools.get(key);
    if (!pool) { pool = []; this.pools.set(key, pool); }
    let s = pool[idx];
    if (!s) {
      s = new Sprite(tex);
      s.anchor.set(0.5);
      pool[idx] = s;
      this.spriteLayer.addChild(s);
    }
    s.texture = tex;
    s.visible = true;
    s.alpha = 1; s.tint = 0xffffff; s.rotation = 0;
    return s;
  }
  private beginSprites(): void { this.cursors.clear(); }
  private endSprites(): void {
    for (const [key, pool] of this.pools) {
      const used = this.cursors.get(key) ?? 0;
      for (let i = used; i < pool.length; i++) { const s = pool[i]; if (s) s.visible = false; }
    }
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
  handleEvents(events: readonly SimEvent[], now: number, state?: WorldState): void {
    for (const e of events) {
      if (e.type === "ENEMY_KILLED") {
        this.camera.addTrauma(0.25); this.camera.hitstop(20, now);
        this.decals.push({ kind: "splat", x: e.x, y: e.y, angle: 0, seed: e.enemyId });
        const dead = state?.enemies.find((en) => en.id === e.enemyId);
        const colors: Record<string, number> = { swarmer: PALETTE.enemy, runner: PALETTE.runner, spitter: PALETTE.spitter, brute: PALETTE.elite, totem: PALETTE.totem, boss: PALETTE.elite, splitter: 0xbf5af2, mini: PALETTE.enemy, charger: 0xff9f1c, hexer: 0x90e0ef };
        this.spawnKillParticles(e.x, e.y, colors[dead?.kind ?? ""] ?? 0xff3b30);
        if (e.elite) {
          this.spawnKillParticles(e.x, e.y, 0xffd60a);
          this.spawnFloater(e.x, e.y - 34, "ELITE DOWN — GEMS!", 26, 0xffd60a, 1.0);
        }
        // Kill streaks: kills chained within 2.5s escalate the callout.
        if (now - this.lastKillAt > 2500) this.streak = 0;
        this.lastKillAt = now;
        this.streak++;
        const callout: Record<number, string> = { 5: "STREAK ×5!", 10: "RAMPAGE ×10!", 20: "MASSACRE ×20!", 35: "UNSTOPPABLE ×35!", 50: "GODLIKE ×50!" };
        const label = callout[this.streak];
        const p0 = state?.players[0];
        if (label && p0) this.spawnFloater(p0.x, p0.y - 64, label, 34, 0xffd60a, 1.1);
      }
      if (e.type === "HIT_ENEMY" && state) {
        const en = state.enemies.find((o) => o.id === e.enemyId);
        if (en) this.spawnFloater(en.x + (Math.random() * 22 - 11), en.y - en.radius - 8, String(Math.round(e.damage)), 21, 0xffffff, 0.55);
      }
      if (e.type === "CHAIN_ARC") this.arcs.push({ x1: e.fromX, y1: e.fromY, x2: e.toX, y2: e.toY, ttl: 0.13, max: 0.13 });
      if (e.type === "CRATE_SMASHED") { this.spawnKillParticles(e.x, e.y, 0x9a6a3f); this.spawnKillParticles(e.x, e.y, 0x6f4a2c); }
      if (e.type === "PLAYER_HURT") this.camera.addTrauma(0.45);
      if (e.type === "BOSS_ENRAGE") { this.camera.addTrauma(0.7); this.camera.hitstop(30, now); }
      if (e.type === "PLAYER_DASH") this.camera.addTrauma(0.12);
      if (e.type === "NUKE_TRIGGERED") {
        this.camera.addTrauma(1); this.camera.hitstop(45, now);
        const p = state?.players[e.playerId];
        if (p) this.decals.push({ kind: "scorch", x: p.x, y: p.y, angle: 0, seed: 977 });
      }
      if (e.type === "BARREL_EXPLODED") {
        this.camera.addTrauma(0.5); this.camera.hitstop(25, now);
        this.decals.push({ kind: "scorch", x: e.x, y: e.y, angle: 0, seed: 613 });
      }
      if (e.type === "SPAWN_TELEGRAPH" && state) {
        this.telegraphs.push({ x: e.x, y: e.y, until: state.tick + 30 });
      }
    }
  }
  private drawDecals(g: Graphics): void {
    for (const d of this.decals.all) {
      if (d.kind === "casing") {
        const c = Math.cos(d.angle), s = Math.sin(d.angle);
        g.poly([d.x - 3 * c, d.y - 3 * s, d.x + 3 * c, d.y + 3 * s, d.x + 3 * c - s, d.y + 3 * s + c, d.x - 3 * c - s, d.y - 3 * s + c])
          .fill({ color: PALETTE.multiplier, alpha: 0.75 });
      } else if (d.kind === "splat") {
        // Kill splats are FLOOR STAINS, not signals: dark muted maroon
        // in small irregular pixel clusters (seeded chunks), never the
        // bright smooth red discs that read as enemy bullets.
        let h = (d.seed * 2654435761) >>> 0;
        const rnd = (): number => { h = (h + 0x6d2b79f5) >>> 0; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
        for (let k = 0; k < 7; k++) {
          const ox = (rnd() - 0.5) * 20, oy = (rnd() - 0.5) * 16, sz = 2 + rnd() * 4;
          g.rect(d.x + ox - sz / 2, d.y + oy - sz / 2, sz, sz).fill({ color: 0x4a1622, alpha: 0.25 + rnd() * 0.07 });
        }
      } else {
        // Scorch craters: near-black irregular clusters, kept faint.
        let h = (d.seed * 2246822519) >>> 0;
        const rnd = (): number => { h = (h + 0x6d2b79f5) >>> 0; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
        for (let k = 0; k < 6; k++) {
          const ox = (rnd() - 0.5) * 44, oy = (rnd() - 0.5) * 36, r = 7 + rnd() * 12;
          g.circle(d.x + ox, d.y + oy, r).fill({ color: 0x10131c, alpha: 0.26 + rnd() * 0.06 });
        }
      }
    }
  }
  private viewScale = 0; private viewX = 0; private viewY = 0;
  render(state: WorldState, dtSeconds: number): void {
    this.camera.update(dtSeconds);
    // Decals live for one arena: a new act/arena starts with a clean floor.
    const arenaKey = `${state.actIndex}:${state.arenaIndex}`;
    if (this.lastArenaKey !== "" && this.lastArenaKey !== arenaKey) this.decals.clear();
    this.lastArenaKey = arenaKey;
    // Dynamic bounding-box camera: fit all players (+padding), clamped to the arena view.
    // Engages for co-op always, and for ANY player count in a portrait viewport —
    // whole-arena fit on a portrait phone shrinks the 16:9 arena to an unplayable
    // strip, so portrait gets a follow camera showing ~880 world px across instead.
    let targetScale = this.scale, targetX = this.offsetX, targetY = this.offsetY;
    const portrait = window.innerWidth < window.innerHeight;
    if (state.players.length > 1 || portrait) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of state.players) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
      const bw = portrait ? Math.max(880, maxX - minX + 360) : Math.max(320, maxX - minX + 520);
      const bh = portrait ? Math.max(620, maxY - minY + 360) : Math.max(240, maxY - minY + 400);
      // fitScale (this.scale) fits the WHOLE arena: it is the zoom FLOOR, so the camera
      // never zooms out past the arena bounds. Close-together players may zoom IN to 1.25x.
      const fitScale = this.scale;
      const bboxFit = Math.min(window.innerWidth / bw, window.innerHeight / bh);
      targetScale = portrait
        ? Math.min(Math.max(bboxFit, fitScale), Math.min(1.1, window.innerHeight / 560))
        : Math.min(fitScale * 1.25, Math.max(fitScale, bboxFit));
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      targetX = window.innerWidth / 2 - cx * targetScale;
      targetY = window.innerHeight / 2 - cy * targetScale;
      targetX = Math.min(Math.max(targetX, window.innerWidth - ARENA_WIDTH * targetScale), 0 + Math.max(0, (window.innerWidth - ARENA_WIDTH * targetScale) / 2));
      targetY = Math.min(Math.max(targetY, window.innerHeight - ARENA_HEIGHT * targetScale), Math.max(0, (window.innerHeight - ARENA_HEIGHT * targetScale) / 2));
      if (!portrait && targetScale >= this.scale - 0.001) { targetScale = this.scale; targetX = this.offsetX; targetY = this.offsetY; }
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
    this.beginSprites();
    // Per-act visual theme: same tiles, re-lit per act — Act 1 violet crypt,
    // Act 2 ember, Act 3 frost, Endless cycles — so a run does not look like
    // one room repeated 24 times. Render-only (tints), sim untouched.
    const theme = ACT_THEMES[(Math.max(1, state.actIndex) - 1) % ACT_THEMES.length] ?? ACT_THEMES[0]!;
    // Floor: tiled sprite when loaded, else the flat vector floor + grid.
    const floorTex = getSpriteTexture("tile_floor");
    if (floorTex) {
      if (!this.floorTile) {
        this.floorTile = new TilingSprite({ texture: floorTex, width: ARENA_WIDTH, height: ARENA_HEIGHT });
        // Calm floor (bug fix 3): 2x tiles, heavily dimmed and cooled over
        // the #13161F canvas background, so speckles never fight enemies,
        // decals or bullets for attention.
        this.floorTile.tileScale.set(2, 2);
        this.floorTile.alpha = 0.28;
        this.world.addChildAt(this.floorTile, 0);
      }
      this.floorTile.tint = theme.floor;
      this.floorTile.visible = true;
    } else {
      if (this.floorTile) this.floorTile.visible = false;
      g.rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).fill(PALETTE.floor);
      g.setStrokeStyle({ width: 1, color: PALETTE.grid });
      for (let x = 0; x <= ARENA_WIDTH; x += 48) { g.moveTo(x, 0); g.lineTo(x, ARENA_HEIGHT); }
      for (let y = 0; y <= ARENA_HEIGHT; y += 48) { g.moveTo(0, y); g.lineTo(ARENA_WIDTH, y); }
      g.stroke();
    }
    // Floor storytelling: seeded cracked flagstones and rubble (cached
    // per arena by buildDecor) — visual only, never blocks or collides.
    this.buildDecor(state);
    for (const d of this.decor) {
      if (d.kind === 0) {
        const r = 15 * d.s;
        g.rect(d.x - r, d.y - r, r * 2, r * 2).stroke({ width: 1, color: 0x0d0f16, alpha: 0.35 });
        const c = Math.cos(d.rot), sn = Math.sin(d.rot);
        g.moveTo(d.x - c * r, d.y - sn * r).lineTo(d.x + c * r * 0.4, d.y + sn * r * 0.4).stroke({ width: 1, color: 0x0d0f16, alpha: 0.5 });
        g.moveTo(d.x - sn * r * 0.7, d.y + c * r * 0.7).lineTo(d.x + sn * r * 0.5, d.y - c * r * 0.5).stroke({ width: 1, color: 0x0d0f16, alpha: 0.45 });
      } else {
        g.circle(d.x, d.y, 5 * d.s).fill({ color: 0x3a4157, alpha: 0.55 });
        g.circle(d.x + 7 * d.s, d.y + 3 * d.s, 3.6 * d.s).fill({ color: 0x2b3245, alpha: 0.55 });
        g.circle(d.x - 6 * d.s, d.y + 4 * d.s, 3 * d.s).fill({ color: 0x454e6b, alpha: 0.5 });
      }
    }
    // Temple perimeter framing (render-only dressing): a stone-and-brass
    // trim at the arena edge, and an act-specific center floor mosaic.
    g.rect(0, 0, ARENA_WIDTH, 10).fill({ color: 0x232838, alpha: 0.9 });
    g.rect(0, ARENA_HEIGHT - 10, ARENA_WIDTH, 10).fill({ color: 0x232838, alpha: 0.9 });
    g.rect(0, 0, 10, ARENA_HEIGHT).fill({ color: 0x232838, alpha: 0.9 });
    g.rect(ARENA_WIDTH - 10, 0, 10, ARENA_HEIGHT).fill({ color: 0x232838, alpha: 0.9 });
    g.rect(10, 10, ARENA_WIDTH - 20, ARENA_HEIGHT - 20).stroke({ width: 2, color: 0xc9a227, alpha: 0.45 });
    // Corner brazier positions: centred on the perimeter wall corners
    // (top wall is always the 144px HUD-safe band; the bottom band
    // centre follows the ring's 24px-shy close — see perimeterObstacles).
    // The glow + sprite pass runs after the obstacle pass below, so the
    // light spills over the wall face instead of being painted under it.
    const sideInset = state.arenaIndex === BOSS_ARENA_INDEX ? 48 : 144;
    const wallBottomY = ARENA_HEIGHT - sideInset - 24 + sideInset / 2;
    const brazierCorners: ReadonlyArray<readonly [number, number]> = [
      [sideInset / 2, 72], [ARENA_WIDTH - sideInset / 2, 72],
      [sideInset / 2, wallBottomY], [ARENA_WIDTH - sideInset / 2, wallBottomY],
    ];
    // Center floor mosaic, one per act (Endless cycles the three):
    // Act 1 Temple Brass, Act 2 Venom Grates, Act 3 Obsidian Sigils.
    const rcx = ARENA_WIDTH / 2, rcy = ARENA_HEIGHT / 2;
    const mosaicAct = ((state.actIndex - 1) % 3) + 1;
    if (mosaicAct === 1) {
      g.circle(rcx, rcy, 185).stroke({ width: 2, color: 0xc9a227, alpha: 0.22 });
      g.circle(rcx, rcy, 150).stroke({ width: 1, color: 0xc9a227, alpha: 0.15 });
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + Math.PI / 8;
        g.moveTo(rcx + Math.cos(a) * 150, rcy + Math.sin(a) * 150).lineTo(rcx + Math.cos(a) * 185, rcy + Math.sin(a) * 185).stroke({ width: 2, color: 0xc9a227, alpha: 0.22 });
      }
    } else if (mosaicAct === 2) {
      const vc = 0x84cc16;
      g.rect(rcx - 150, rcy - 150, 300, 300).stroke({ width: 2, color: vc, alpha: 0.22 });
      g.rect(rcx - 105, rcy - 105, 210, 210).stroke({ width: 1, color: vc, alpha: 0.15 });
      for (let i = -3; i <= 3; i++) {
        if (i === 0) continue;
        g.moveTo(rcx + i * 36, rcy - 105).lineTo(rcx + i * 36, rcy + 105).stroke({ width: 2, color: vc, alpha: 0.13 });
      }
      g.circle(rcx, rcy, 26).stroke({ width: 2, color: vc, alpha: 0.22 });
    } else {
      const oc = 0x8b5cf6;
      g.poly([rcx, rcy - 170, rcx + 170, rcy, rcx, rcy + 170, rcx - 170, rcy]).stroke({ width: 2, color: oc, alpha: 0.22 });
      g.poly([rcx, rcy - 112, rcx + 112, rcy, rcx, rcy + 112, rcx - 112, rcy]).stroke({ width: 1, color: oc, alpha: 0.15 });
      g.poly([rcx, rcy - 78, rcx + 70, rcy + 46, rcx - 70, rcy + 46]).stroke({ width: 2, color: oc, alpha: 0.22 });
      for (const [vx, vy] of [[rcx, rcy - 170], [rcx + 170, rcy], [rcx, rcy + 170], [rcx - 170, rcy]] as const) g.circle(vx, vy, 7).stroke({ width: 2, color: oc, alpha: 0.22 });
    }
    // Obstacles: single-tile pieces (<=64px) wear their sprite as one
    // lone prop — pillar, crate, urn — over a soft shadow. Anything
    // larger is architecture: one continuous stone-and-brass temple
    // wall (dark top face, stone trim, ink border, brick seams, brass
    // corner rivets), never a row of repeated props on a strip.
    const wallTex = getSpriteTexture("tile_wall");
    const coverTex = getSpriteTexture("tile_cover");
    const urnTex = getSpriteTexture("urn_explosive");
    const drawTempleWall = (o: { x: number; y: number; w: number; h: number }, alpha: number): void => {
      g.rect(o.x + 2, o.y + 3, o.w, o.h).fill({ color: 0x000000, alpha: 0.35 });
      g.rect(o.x, o.y, o.w, o.h).fill({ color: 0x1d2230, alpha });
      g.rect(o.x, o.y, o.w, 4).fill({ color: 0x2b3245, alpha: alpha * 0.9 });
      g.rect(o.x + 4, o.y + 4, Math.max(0, o.w - 8), Math.max(0, o.h - 8)).stroke({ width: 2, color: 0x2b3245, alpha });
      g.setStrokeStyle({ width: 1, color: 0x0b0d14, alpha: 0.4 * alpha });
      for (let sx = o.x + 48; sx < o.x + o.w - 8; sx += 48) { g.moveTo(sx, o.y + 5); g.lineTo(sx, o.y + o.h - 5); }
      if (o.h > 64) { g.moveTo(o.x + 5, o.y + o.h / 2); g.lineTo(o.x + o.w - 5, o.y + o.h / 2); }
      g.stroke();
      g.rect(o.x, o.y, o.w, o.h).stroke({ width: 2, color: 0x0b0d14, alpha: 0.95 });
      for (const [rx, ry] of [[o.x + 7, o.y + 7], [o.x + o.w - 7, o.y + 7], [o.x + 7, o.y + o.h - 7], [o.x + o.w - 7, o.y + o.h - 7]] as const) {
        g.circle(rx, ry, 2).fill({ color: 0xc9a227, alpha: 0.9 * alpha });
      }
    };
    for (const o of state.obstacles) {
      const alpha = o.destructible ? 0.45 + 0.55 * (o.hp / Math.max(1, o.maxHp)) : 1;
      if (o.w <= 64 && o.h <= 64) {
        const key: SpriteKey = o.explosive ? "urn_explosive" : o.destructible ? "tile_cover" : "tile_wall";
        const tex = o.explosive ? urnTex : o.destructible ? coverTex : wallTex;
        g.rect(o.x + 2, o.y + 3, o.w, o.h).fill({ color: 0x000000, alpha: 0.35 });
        if (tex) {
          const s = this.acquire(key, tex);
          s.position.set(o.x + o.w / 2, o.y + o.h / 2); s.width = o.w; s.height = o.h; s.alpha = alpha;
        } else {
          g.rect(o.x, o.y, o.w, o.h).fill({ color: o.destructible ? theme.cover : theme.wall, alpha });
          g.rect(o.x, o.y, o.w, o.h).stroke({ width: 2, color: 0x0b0d14, alpha: 0.9 });
          g.rect(o.x + 2, o.y + 2, Math.max(0, o.w - 4), 3).fill({ color: 0xffffff, alpha: 0.10 });
        }
      } else {
        drawTempleWall(o, alpha);
      }
      // Explosive urns advertise themselves: a pulsing amber glow, so the
      // player can plan shots around the coming AoE.
      if (o.explosive) {
        const pulse = 0.65 + 0.35 * Math.sin(state.tick / 6);
        this.fx.circle(o.x + o.w / 2, o.y + o.h / 2, 16).fill({ color: 0xff9500, alpha: 0.16 * pulse });
        this.fx.circle(o.x + o.w / 2, o.y + o.h / 2, 7).fill({ color: 0xff9500, alpha: pulse });
        this.fx.circle(o.x + o.w / 2, o.y + o.h / 2, 12).stroke({ width: 2, color: 0xff9500, alpha: 0.55 * pulse });
      }
    }
    // Corner braziers: a flickering warm glow (alpha 0.16–0.22) spilling
    // over the wall face, with the brazier pedestal sprite on top. The
    // vector bowl/flame fallback stays for a missing texture.
    const brazierTex = getSpriteTexture("brazier");
    for (const [bx, by] of brazierCorners) {
      const flick = 0.84 + 0.16 * Math.sin(state.tick / 6 + bx * 0.7 + by * 1.3);
      g.circle(bx, by, 36).fill({ color: 0xff9f1c, alpha: 0.19 * flick + 0.03 });
      g.circle(bx, by, 20).fill({ color: 0xffb703, alpha: 0.13 * flick + 0.02 });
      if (brazierTex) {
        const s = this.acquire("brazier", brazierTex);
        s.position.set(bx, by);
        s.anchor.set(0.5, 0.5);
        s.width = 56; s.height = 56;
      } else {
        g.circle(bx, by + 3, 9).fill({ color: 0x14161f, alpha: 1 });
        g.rect(bx - 10, by + 1, 20, 3).fill({ color: 0x232838, alpha: 1 });
        g.circle(bx, by - 4 - 2 * flick, 4.6).fill({ color: 0xff7b1c, alpha: 0.9 });
        g.circle(bx, by - 6 - 3 * flick, 2.8).fill({ color: 0xffd60a, alpha: 0.95 });
      }
    }
    // Floor traps: ONE plate sprite scaled to the trap's full footprint
    // over a dark base (tiling it per cell made four mini grates out of
    // one trap). idle/warn wear trap_plate (warn adds a pulsing amber
    // rim); active swaps to the flame-lit trap_active art with only a
    // subtle crimson rim glow — the art carries the fire now.
    // Untextured -> the old vector plate/telegraph look.
    const trapTex = getSpriteTexture("trap_plate");
    const trapActiveTex = getSpriteTexture("trap_active");
    for (const trap of state.traps) {
      const phase = trapPhaseAt(trap, state.tick);
      g.rect(trap.x, trap.y, trap.w, trap.h).fill({ color: 0x1a1e2c, alpha: 0.85 });
      g.rect(trap.x, trap.y, trap.w, trap.h).stroke({ width: 2, color: 0x39415c, alpha: 0.8 });
      const active = phase === "active";
      const tex = active ? (trapActiveTex ?? trapTex) : trapTex;
      if (tex) {
        const s = this.acquire(active && trapActiveTex ? "trap_active" : "trap_plate", tex);
        s.position.set(trap.x + trap.w / 2, trap.y + trap.h / 2); s.width = trap.w; s.height = trap.h;
        if (phase === "warn") { s.tint = 0xffb340; s.alpha = 0.72 + 0.28 * Math.sin(state.tick / 2.5); }
        else if (active && !trapActiveTex) s.tint = 0xff7a4d;
      }
      if (phase === "idle") {
        if (!tex) g.circle(trap.x + trap.w / 2, trap.y + trap.h / 2, 5).fill({ color: 0x39415c, alpha: 0.9 });
      } else if (phase === "warn") {
        const pulse = 0.22 + 0.18 * Math.sin(state.tick / 2.5);
        this.fx.rect(trap.x, trap.y, trap.w, trap.h).fill({ color: 0xff9500, alpha: pulse * 0.6 });
        this.fx.rect(trap.x, trap.y, trap.w, trap.h).stroke({ width: 3, color: 0xff9500, alpha: 0.85 });
      } else {
        this.fx.rect(trap.x, trap.y, trap.w, trap.h).fill({ color: 0xff3b30, alpha: 0.14 });
        this.fx.rect(trap.x, trap.y, trap.w, trap.h).stroke({ width: 3, color: 0xff3b30, alpha: 0.55 });
      }
    }
    // Consecrated rune pads: a cyan-gold magic circle (alpha 0.22 idle)
    // that brightens to a pulsing 0.45 and spins its runes faster while
    // a player stands inside — the sim grants +25% fire rate and +35%
    // dash recharge there (see onRunePad).
    for (const pad of state.runePads) {
      const occupied = state.players.some((p) => !p.downed && Math.hypot(p.x - pad.x, p.y - pad.y) <= pad.radius);
      const spin = state.tick * (occupied ? 0.06 : 0.02);
      const pulse = occupied ? 0.85 + 0.15 * Math.sin(state.tick / 4) : 1;
      const ringA = (occupied ? 0.45 : 0.22) * pulse;
      g.circle(pad.x, pad.y, pad.radius).fill({ color: 0x67e8f9, alpha: ringA * 0.30 });
      g.circle(pad.x, pad.y, pad.radius).stroke({ width: 2, color: 0x67e8f9, alpha: ringA });
      g.circle(pad.x, pad.y, pad.radius * 0.72).stroke({ width: 1, color: 0xffd60a, alpha: ringA * 0.8 });
      for (let k = 0; k < 6; k++) {
        const a = spin + (k * Math.PI) / 3;
        g.circle(pad.x + Math.cos(a) * pad.radius * 0.86, pad.y + Math.sin(a) * pad.radius * 0.86, 3).fill({ color: 0xffd60a, alpha: ringA + 0.08 });
      }
      if (occupied) this.fx.circle(pad.x, pad.y, pad.radius * 1.05).stroke({ width: 2, color: 0x67e8f9, alpha: 0.35 * pulse });
    }
    // Attack wind-up telegraphs (charger dash, spitter shot, hexer cast):
    // a dashed crimson aim line + a "!" marker for the whole 24t wind-up —
    // the read has to happen before the attack lands, and the line names
    // the target (for the hexer: the ally she is about to shield, picked
    // with the sim's own targeting rule). Plus the boss enrage aura.
    const dashTo = (x1: number, y1: number, x2: number, y2: number, alpha: number): void => {
      const len = Math.hypot(x2 - x1, y2 - y1); if (len < 8) return;
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      for (let d = 0; d < len; d += 24) {
        const e2 = Math.min(len, d + 14);
        g.moveTo(x1 + ux * d, y1 + uy * d).lineTo(x1 + ux * e2, y1 + uy * e2).stroke({ width: 2, color: 0xff2244, alpha });
      }
    };
    const bang = (x: number, y: number, alpha: number): void => {
      g.rect(x - 2.5, y - 15, 5, 13).fill({ color: 0xff2244, alpha });
      g.circle(x, y + 3, 3).fill({ color: 0xff2244, alpha });
    };
    for (const e of state.enemies) {
      if (e.kind === "boss" && e.hp > 0 && e.enrageAnnounced) {
        const pulse = 0.3 + 0.18 * Math.sin(state.tick / 3);
        g.circle(e.x, e.y, e.radius + 16 + 4 * Math.sin(state.tick / 3)).stroke({ width: 4, color: 0xff2244, alpha: pulse + 0.25 });
        g.circle(e.x, e.y, e.radius + 26 + 6 * Math.sin(state.tick / 3 + 1)).stroke({ width: 2, color: 0xff2244, alpha: pulse * 0.7 });
      }
      if (e.windupTicks <= 0 || e.hp <= 0) continue;
      if (e.kind !== "charger" && e.kind !== "spitter" && e.kind !== "hexer") continue;
      const alpha = 0.55 + 0.35 * Math.sin(state.tick / 2);
      bang(e.x, e.y - e.radius - 14, Math.min(1, alpha + 0.2));
      if (e.kind === "hexer") {
        const ally = hexerShieldTarget(state, e);
        if (ally) dashTo(e.x, e.y, ally.x, ally.y, alpha);
        continue;
      }
      let tp = state.players[0]; let td = Number.POSITIVE_INFINITY;
      for (const p of state.players) { if (p.downed) continue; const d = Math.hypot(p.x - e.x, p.y - e.y); if (d < td) { td = d; tp = p; } }
      if (!tp) continue;
      if (e.kind === "charger") {
        const len = td || 1; const ux = (tp.x - e.x) / len, uy = (tp.y - e.y) / len;
        dashTo(e.x, e.y, e.x + ux * 560, e.y + uy * 560, alpha);
      } else dashTo(e.x, e.y, tp.x, tp.y, alpha);
    }
    // Spawn-gate telegraphs: amber rings counting down to the burst.
    this.telegraphs = this.telegraphs.filter((t) => state.tick < t.until);
    for (const t of this.telegraphs) {
      const remain = Math.max(0, t.until - state.tick);
      const r = 16 + remain * 0.9;
      const pulse = 0.55 + 0.45 * Math.sin(state.tick / 2);
      g.circle(t.x, t.y, r).stroke({ width: 3, color: 0xff9500, alpha: pulse });
      g.circle(t.x, t.y, 5).fill({ color: 0xff9500, alpha: pulse });
    }
    g.rect(0, 0, ARENA_WIDTH, ARENA_HEIGHT).stroke({ width: 4, color: PALETTE.wall });
    this.drawDecals(g);
    // Shell casings: there is no PLAYER_SHOOT SimEvent, so casings are derived
    // render-side from the first frame a friendly projectile is seen (near
    // its owner's muzzle). Cosmetic only; the sim is untouched.
    if (this.seenProjectiles.size > 4096) this.seenProjectiles.clear();
    for (const pr of state.projectiles) {
      if (!pr.friendly || this.seenProjectiles.has(pr.id)) continue;
      this.seenProjectiles.add(pr.id);
      const spd = Math.hypot(pr.vx, pr.vy) || 1;
      this.decals.push({ kind: "casing", x: pr.x - (pr.vx / spd) * 26 + (pr.vy / spd) * 8, y: pr.y - (pr.vy / spd) * 26 - (pr.vx / spd) * 8, angle: Math.atan2(pr.vy, pr.vx), seed: pr.id });
      // Muzzle flash: rifle-class rounds (not railgun/sawblade/flame —
      // same ballistic classification as the VFX loop) flash the barrel
      // tip for 3 ticks. Projectiles spawn at the tip (owner + aim*26),
      // so the first-seen position pulled back a touch IS the muzzle.
      const isHeavyRound = spd >= 1500 || (pr.pierce && pr.damage >= 20) || (pr.pierce && spd <= 700);
      if (!isHeavyRound) {
        this.flashes.push({ x: pr.x - (pr.vx / spd) * 8, y: pr.y - (pr.vy / spd) * 8, angle: Math.atan2(pr.vy, pr.vx), untilTick: state.tick + 3 });
      }
      // Minigun signature: crisp brass muzzle sparks on each new round
      // (1050 speed, no pierce — the base rifle is 950, the railgun pierces).
      if (!pr.pierce && spd >= 1000 && spd <= 1100) {
        for (let s = 0; s < 2 && this.particles.length < 260; s++) {
          const a = Math.atan2(pr.vy, pr.vx) + (Math.random() - 0.5) * 0.9;
          const s2 = 120 + Math.random() * 130;
          this.particles.push({ x: pr.x, y: pr.y, vx: Math.cos(a) * s2, vy: Math.sin(a) * s2, ttl: 0.16, max: 0.16, color: s === 0 ? 0xffd60a : 0xff9f1c, size: 2 + Math.random() * 1.6 });
        }
      }
    }
    // Dash ghost trail (render-side history)
    for (const p of state.players) if (p.iframeTicks > 0 && p.dashTicks > 0) this.ghosts.push({ x: p.x, y: p.y, ttl: 0.25, pid: p.id });
    // Juice updates: floating damage/streak text rises and fades; kill
    // particles drift, decelerate and fade on the fx layer.
    for (const f of this.floaters) {
      if (f.ttl <= 0) { f.t.visible = false; continue; }
      f.ttl -= dtSeconds;
      f.t.position.y += f.vy * dtSeconds;
      f.vy *= 0.92;
      const k = Math.max(0, f.ttl / f.max);
      f.t.alpha = Math.min(1, k * 2.2);
      const pop = 1 + 0.35 * Math.max(0, (f.ttl - (f.max - 0.09)) / 0.09);
      f.t.scale.set(pop);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i]; if (!pt) continue;
      pt.ttl -= dtSeconds;
      if (pt.ttl <= 0) { this.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dtSeconds; pt.y += pt.vy * dtSeconds;
      pt.vx *= 0.88; pt.vy = pt.vy * 0.88 + 130 * dtSeconds;
      this.fx.circle(pt.x, pt.y, pt.size * (pt.ttl / pt.max)).fill({ color: pt.color, alpha: Math.min(1, (pt.ttl / pt.max) * 1.6) });
    }
    if (this.debugOverlay) this.drawDebug(state);
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const gh = this.ghosts[i]; if (!gh) continue; gh.ttl -= dtSeconds;
      if (gh.ttl <= 0) { this.ghosts.splice(i, 1); continue; }
      const a = 0.35 * (gh.ttl / 0.25);
      const ghTex = getSpriteTexture(playerKeyFor(gh.pid));
      if (ghTex) {
        const s = this.acquire(playerKeyFor(gh.pid), ghTex);
        s.position.set(gh.x, gh.y); s.width = 72; s.height = 72; s.alpha = a; s.tint = PALETTE.player;
        s.scale.x = Math.abs(s.scale.x) * (this.playerFlip.get(gh.pid) ?? 1);
      } else {
        g.circle(gh.x, gh.y, 20).fill({ color: PALETTE.player, alpha: a });
      }
    }
    for (const pk of state.pickups) {
      const pkTex = getSpriteTexture(spriteKeyForPickup(pk.kind));
      if (pkTex) {
        const key = spriteKeyForPickup(pk.kind) as SpriteKey;
        const s = this.acquire(key, pkTex);
        const bob = Math.sin(state.tick / 9 + pk.id * 1.3) * 2.5;
        const pulse = 1 + 0.08 * Math.sin(state.tick / 7 + pk.id);
        s.position.set(pk.x, pk.y + bob); s.width = 28 * pulse; s.height = 28 * pulse;
        continue;
      }
      if (pk.kind === "gem") g.circle(pk.x, pk.y, 7).fill(PALETTE.gem);
      else if (pk.kind === "heart") { g.circle(pk.x, pk.y, 9).fill(PALETTE.heart); g.rect(pk.x - 2, pk.y - 6, 4, 12).fill(0xffffff); g.rect(pk.x - 6, pk.y - 2, 12, 4).fill(0xffffff); }
      else if (pk.kind === "nuke") g.circle(pk.x, pk.y, 10).fill(PALETTE.key).stroke({ width: 2, color: 0xffffff });
      else g.rect(pk.x - 10, pk.y - 10, 20, 20).fill(PALETTE.multiplier).stroke({ width: 2, color: 0xffffff });
    }
    const kindColor: Record<string, number> = { swarmer: PALETTE.enemy, runner: PALETTE.runner, spitter: PALETTE.spitter, brute: PALETTE.elite, totem: PALETTE.totem, boss: PALETTE.elite, splitter: 0xbf5af2, mini: PALETTE.enemy, charger: 0xff9f1c, hexer: 0x90e0ef };
    for (const e of state.enemies) {
      const flash = e.hitFlashTicks > 0;
      const eTex = getSpriteTexture(spriteKeyForEnemy(e.kind, state.actIndex));
      if (eTex) {
        const key = spriteKeyForEnemy(e.kind, state.actIndex) as SpriteKey;
        const s = this.acquire(key, eTex);
        const wobble = 1 + 0.045 * Math.sin(state.tick / 5 + e.id * 1.7);
        const pulse = e.kind === "totem" ? 1 + 0.06 * Math.sin(state.tick / 8) : wobble;
        const size = e.radius * 2 * 1.3 * pulse;
        s.position.set(e.x, e.y); s.width = size; s.height = size;
        s.rotation = e.kind === "totem" ? 0 : (Math.hypot(e.vx, e.vy) > 1 ? Math.atan2(e.vy, e.vx) : s.rotation);
        // Hit flash on a textured sprite: white overlay on the top layer
        // (tinting a sprite to 0xFFFFFF is its identity, so it can't flash).
        if (flash) this.fx.circle(e.x, e.y, e.radius).fill({ color: 0xffffff, alpha: 0.55 });
        if (isColorblindActive()) this.fx.circle(e.x, e.y, e.radius + 3).stroke({ width: 3, color: kindColor[e.kind] ?? PALETTE.enemy });
      } else {
        g.circle(e.x, e.y, e.radius).fill(flash ? 0xffffff : (kindColor[e.kind] ?? PALETTE.enemy));
      }
      if (e.elite) this.fx.circle(e.x, e.y, e.radius + 8).stroke({ width: 3, color: 0xffd60a, alpha: 0.85 });
      if (e.shieldHp > 0) this.fx.circle(e.x, e.y, e.radius + 5).stroke({ width: 3, color: PALETTE.shield });
      if (e.markedTicks > 0) this.fx.circle(e.x, e.y, e.radius + 9).stroke({ width: 2, color: PALETTE.multiplier });
      // Phantom Blast mark (Phase + Detonation): pulsing violet ring with
      // orbiting cyan rune dots — this enemy is primed to explode.
      if (e.phantomMarkTicks > 0) {
        const pulse = 1 + 0.1 * Math.sin(state.tick / 5 + e.id * 1.3);
        const rr = (e.radius + 7) * pulse;
        this.fx.circle(e.x, e.y, rr).stroke({ width: 2, color: 0xa78bfa, alpha: 0.9 });
        const rot = state.tick / 24 + e.id;
        for (let k = 0; k < 4; k++) {
          const a = rot + (k * Math.PI) / 2;
          this.fx.circle(e.x + Math.cos(a) * rr, e.y + Math.sin(a) * rr, 2.2).fill({ color: 0x67e8f9, alpha: 0.95 });
        }
      }
      if (e.hp < e.maxHp) this.fx.rect(e.x - e.radius, e.y - e.radius - 10, e.radius * 2 * Math.max(0, e.hp / e.maxHp), 4).fill(PALETTE.enemy);
    }
    // Signature heavy-weapon VFX: projectiles carry no weapon tag, so the
    // renderer classifies them cosmetically from their ballistics — the
    // four heavies are unmistakable (railgun 1700 speed; sawblade pierce +
    // 34 dmg; flamethrower pierce + 520 speed; minigun 1050, no pierce).
    const bulletTex = getSpriteTexture("bullet_player");
    for (const pr of state.projectiles) {
      if (pr.lifeTicks <= 0) continue;
      if (!pr.friendly) { g.circle(pr.x, pr.y, 6).fill(PALETTE.spitter); continue; }
      const spd = Math.hypot(pr.vx, pr.vy);
      const heavy = spd >= 1500 ? "railgun"
        : pr.pierce && pr.damage >= 20 ? "sawblade"
        : pr.pierce && spd <= 700 ? "flamethrower"
        : !pr.pierce && spd >= 1000 && spd <= 1100 ? "minigun" : null;
      if (heavy === "railgun") {
        // Piercing cyan-white beam trail behind the slug.
        this.fx.moveTo(pr.x - pr.vx * 0.03, pr.y - pr.vy * 0.03).lineTo(pr.x, pr.y).stroke({ width: 5, color: 0x22d3ee, alpha: 0.45 });
        this.fx.moveTo(pr.x - pr.vx * 0.03, pr.y - pr.vy * 0.03).lineTo(pr.x, pr.y).stroke({ width: 2, color: 0xffffff, alpha: 0.9 });
        g.circle(pr.x, pr.y, 4).fill(0xecfeff);
      } else if (heavy === "sawblade") {
        // Rotating notched steel disc.
        const rot = state.tick * 0.32 + pr.id * 1.7;
        g.circle(pr.x, pr.y, 11).fill(0x9aa7b8);
        g.circle(pr.x, pr.y, 11).stroke({ width: 2, color: 0x4b5563 });
        for (let k = 0; k < 8; k++) {
          const a = rot + (k * Math.PI) / 4;
          g.circle(pr.x + Math.cos(a) * 9.5, pr.y + Math.sin(a) * 9.5, 2.1).fill(0x374151);
        }
        g.circle(pr.x, pr.y, 3.4).fill(0xe5e7eb);
      } else if (heavy === "flamethrower") {
        // Expanding amber flame puff, fading over its 20-tick life.
        const age = Math.min(20, Math.max(0, 20 - pr.lifeTicks));
        g.circle(pr.x, pr.y, 6 + age * 0.85).fill({ color: age < 8 ? 0xffb703 : 0xfb8500, alpha: 0.16 + 0.4 * (pr.lifeTicks / 20) });
      } else if (bulletTex) {
        // Standard rounds (rifle / minigun) wear the bullet_player
        // sprite: nose-weighted anchor (0.65, 0.5) so the body trails
        // the tip, rotated along the velocity.
        const s = this.acquire("bullet_player", bulletTex);
        s.position.set(pr.x, pr.y);
        s.anchor.set(0.65, 0.5);
        s.rotation = Math.atan2(pr.vy, pr.vx);
        s.width = 32; s.height = 32 * (bulletTex.height / bulletTex.width);
      } else {
        g.circle(pr.x, pr.y, 5).fill(PALETTE.player);
        g.circle(pr.x, pr.y, 2).fill(PALETTE.playerCore);
      }
    }
    // Muzzle flashes: 3-tick star bursts at the barrel tips (spawned in
    // the first-sight loop above).
    const flashTex = getSpriteTexture("muzzle_flash");
    if (flashTex) {
      this.flashes = this.flashes.filter((f) => state.tick <= f.untilTick);
      for (const f of this.flashes) {
        const s = this.acquire("muzzle_flash", flashTex);
        s.position.set(f.x, f.y);
        s.anchor.set(0.5, 0.5);
        s.rotation = f.angle;
        s.width = 24; s.height = 24; s.alpha = 0.95;
      }
    } else this.flashes.length = 0;
    const playerColors = [PALETTE.player, PALETTE.gem, PALETTE.multiplier, PALETTE.key];
    for (const p of state.players) {
      const prevHp = this.playerPrevHp.get(p.id);
      if (prevHp !== undefined && p.hp < prevHp) this.playerFlash.set(p.id, 4);
      this.playerPrevHp.set(p.id, p.hp);
      const color = playerColors[p.id % playerColors.length] ?? PALETTE.player;
      // Each co-op seat has its own heroine sprite — no identity tint needed
      // anymore (that was for when all four shared one sprite).
      const playerTex = getSpriteTexture(playerKeyFor(p.id));
      if (p.downed) {
        if (playerTex) {
          const s = this.acquire(playerKeyFor(p.id), playerTex);
          s.position.set(p.x, p.y); s.width = 72; s.height = 72; s.alpha = 0.7; s.tint = PALETTE.downed;
          s.scale.x = Math.abs(s.scale.x) * (this.playerFlip.get(p.id) ?? 1);
        } else {
          g.circle(p.x, p.y, PLAYER_RADIUS).fill({ color: PALETTE.downed, alpha: 0.7 });
        }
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
      const aimLen = Math.hypot(p.aimX, p.aimY);
      if (playerTex) {
        // The hero PNGs carry their firearm baked in (facing left), so there
        // is NO detached weapon sprite in this branch — that was the
        // double-gun bug. She stays upright with a gentle bob and flips
        // horizontally to face the aim: mirrored when aiming right.
        const s = this.acquire(playerKeyFor(p.id), playerTex);
        const bob = Math.sin(state.tick / 7 + p.id * 2.1) * 1.6;
        s.position.set(p.x, p.y + bob); s.width = 72; s.height = 72; s.rotation = 0;
        s.tint = 0xffffff;
        const cos = aimLen > 0.001 ? p.aimX / aimLen : 0;
        let flip = this.playerFlip.get(p.id) ?? 1;
        if (cos > 0.2) flip = -1; else if (cos < -0.2) flip = 1;
        this.playerFlip.set(p.id, flip);
        s.scale.x = Math.abs(s.scale.x) * flip;
      } else {
        g.circle(p.x, p.y, 20).fill(color);
        g.circle(p.x, p.y, 8).fill(PALETTE.playerCore);
        // Gun barrel as a filled quad (path-free): the moveTo/lineTo version could
        // still emit a (0,0)-origin segment on the death frame in Pixi v8, even with
        // the aim normalized — a polygon shape instruction cannot.
        const bp = barrelEndpoint(p.x, p.y, p.aimX, p.aimY);
        const ux = (bp[0] - p.x) / 34, uy = (bp[1] - p.y) / 34; // unit aim (barrel is 34 long)
        const px = -uy * 1.5, py = ux * 1.5; // perpendicular half-width
        if (ux !== 0 || uy !== 0) this.fx.poly([p.x + px, p.y + py, bp[0] + px, bp[1] + py, bp[0] - px, bp[1] - py, p.x - px, p.y - py]).fill(color);
      }
      if (p.hp < p.maxHp) this.fx.rect(p.x - 20, p.y - 32, 40 * Math.max(0, p.hp / p.maxHp), 4).fill(color);
      const flashLeft = this.playerFlash.get(p.id) ?? 0;
      if (flashLeft > 0) {
        this.fx.circle(p.x, p.y, 26).fill({ color: 0xffffff, alpha: 0.45 * (flashLeft / 4) });
        this.playerFlash.set(p.id, flashLeft - 1);
      }
    }
    // Chain lightning arcs: jagged cyan-white bolts, re-jittered every frame
    // so they crackle, fading over ~8 ticks. moveTo first (the Pixi path
    // rule) so no stray segment connects to a previous shape.
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i]; if (!a) continue;
      a.ttl -= dtSeconds;
      if (a.ttl <= 0) { this.arcs.splice(i, 1); continue; }
      const alpha = Math.min(1, (a.ttl / a.max) * 1.8);
      const dx = a.x2 - a.x1, dy = a.y2 - a.y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const pts: [number, number][] = [[a.x1, a.y1]];
      for (let sgm = 1; sgm <= 3; sgm++) {
        const t = sgm / 4;
        const off = (Math.random() * 2 - 1) * len * 0.09;
        pts.push([a.x1 + dx * t + nx * off, a.y1 + dy * t + ny * off]);
      }
      pts.push([a.x2, a.y2]);
      for (const [w, col] of [[3.5, 0x22d3ee], [1.5, 0xffffff]] as const) {
        const p0 = pts[0] ?? [a.x1, a.y1];
        this.fx.moveTo(p0[0], p0[1]);
        for (let sgm = 1; sgm < pts.length; sgm++) { const p = pts[sgm]; if (p) this.fx.lineTo(p[0], p[1]); }
        this.fx.stroke({ width: w, color: col, alpha: col === 0xffffff ? alpha : alpha * 0.55 });
      }
    }
    // Aim reticle: drawn last, on the top layer. Sizes are divided by the
    // view scale so the crosshair is a constant size on screen at any zoom.
    if (this.aimReticle) {
      const s = this.viewScale || this.scale || 1;
      const { x, y } = this.aimReticle;
      const r = 10 / s, gap = 4 / s, len = 6 / s, w = 2 / s;
      this.fx.circle(x, y, r).stroke({ width: w, color: 0x0b0d14, alpha: 0.85 });
      this.fx.circle(x, y, r).stroke({ width: w * 0.55, color: 0xffd60a, alpha: 0.95 });
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        this.fx.moveTo(x + dx * (r + gap), y + dy * (r + gap)).lineTo(x + dx * (r + gap + len), y + dy * (r + gap + len)).stroke({ width: w, color: 0xffd60a, alpha: 0.95 });
      }
      this.fx.circle(x, y, 1.6 / s).fill({ color: 0xffd60a, alpha: 0.95 });
    }
    this.endSprites();
  }
}
