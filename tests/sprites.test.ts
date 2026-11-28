import { describe, expect, it } from "vitest";
import {
  SPRITE_PATHS, FATE_SPRITE_PATHS, bossKeyForAct, fateIconImg, getSpriteTexture, playerKeyFor,
  setSpriteTextureForTest, spriteKeyForEnemy, spriteKeyForPickup, weaponKeyFor,
} from "../src/render/sprites.js";
import { DecalBuffer, MAX_DECALS } from "../src/render/decals.js";
import { Renderer } from "../src/render/renderer.js";
import { createWorld } from "../src/sim/step.js";
import type { Texture } from "pixi.js";

describe("sprite registry (Phase A)", () => {
  it("every registered path is a unique .png under assets/sprites/ (files on disk are gate-checked in CI build output)", () => {
    const paths = [...Object.values(SPRITE_PATHS), ...Object.values(FATE_SPRITE_PATHS)];
    for (const p of paths) {
      expect(p.startsWith("assets/sprites/")).toBe(true);
      expect(p.endsWith(".png")).toBe(true);
    }
    expect(new Set(paths).size).toBe(paths.length);
    // Registry keys match their file names, so a renamed file fails loudly here.
    for (const [key, path] of Object.entries(SPRITE_PATHS)) expect(path).toBe(`assets/sprites/${key}.png`);
    for (const [fate, path] of Object.entries(FATE_SPRITE_PATHS)) expect(path).toBe(`assets/sprites/fate_${fate}.png`);
  });
  it("each co-op seat gets its own heroine sprite, out-of-range falls back to P1", () => {
    expect(playerKeyFor(0)).toBe("player");
    expect(playerKeyFor(1)).toBe("player2");
    expect(playerKeyFor(2)).toBe("player3");
    expect(playerKeyFor(3)).toBe("player4");
    expect(playerKeyFor(9)).toBe("player");
    expect(new Set([0, 1, 2, 3].map(playerKeyFor)).size).toBe(4);
  });
  it("boss key cycles acts 1-3 and wraps for Endless acts", () => {
    expect(bossKeyForAct(1)).toBe("boss_act1");
    expect(bossKeyForAct(2)).toBe("boss_act2");
    expect(bossKeyForAct(3)).toBe("boss_act3");
    expect(bossKeyForAct(4)).toBe("boss_act1");
    expect(bossKeyForAct(6)).toBe("boss_act3");
  });
  it("enemy/pickup/weapon key mapping is fail-soft for unknown kinds", () => {
    expect(spriteKeyForEnemy("swarmer", 1)).toBe("swarmer");
    expect(spriteKeyForEnemy("boss", 2)).toBe("boss_act2");
    expect(spriteKeyForEnemy("mystery", 1)).toBeUndefined();
    expect(spriteKeyForPickup("gem")).toBe("gem");
    expect(spriteKeyForPickup("weapon")).toBeUndefined(); // weapon pickups keep vector box
    expect(weaponKeyFor(null)).toBe("weapon_rifle");
    expect(weaponKeyFor("railgun")).toBe("weapon_railgun");
    expect(weaponKeyFor("bogus")).toBe("weapon_rifle");
  });
  it("missing textures resolve to undefined (vector fallback), test injection round-trips", () => {
    expect(getSpriteTexture("player")).toBeUndefined();
    expect(getSpriteTexture(undefined)).toBeUndefined();
    const fake = { width: 48, height: 48 } as unknown as Texture;
    setSpriteTextureForTest("player", fake);
    expect(getSpriteTexture("player")).toBe(fake);
    setSpriteTextureForTest("player", undefined);
    expect(getSpriteTexture("player")).toBeUndefined();
  });
  it("fate icon img embeds the medallion as a data URI and keeps a self-hiding onerror fallback", () => {
    const html = fateIconImg("greed", 28);
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain("onerror");
    expect(html).toContain('width="28"');
  });
  it("every registry path has an embedded data URI (single-file build needs no sibling files)", async () => {
    const { spriteSource } = await import("../src/render/sprites.js");
    for (const p of [...Object.values(SPRITE_PATHS), ...Object.values(FATE_SPRITE_PATHS)]) {
      expect(spriteSource(p).startsWith("data:image/png;base64,"), p).toBe(true);
    }
    expect(spriteSource("assets/sprites/not_generated.png")).toBe("assets/sprites/not_generated.png");
  });
});

describe("floor decals (Phase B)", () => {
  it("buffer caps at MAX_DECALS, evicting the oldest first", () => {
    const b = new DecalBuffer();
    for (let i = 0; i < MAX_DECALS + 25; i++) b.push({ kind: "splat", x: i, y: 0, angle: 0, seed: i });
    expect(b.length).toBe(MAX_DECALS);
    expect(b.all[0]?.seed).toBe(25);
    b.clear();
    expect(b.length).toBe(0);
  });
  it("ENEMY_KILLED leaves a splat and NUKE_TRIGGERED a scorch at the player, via handleEvents", () => {
    const r = new Renderer();
    const s = createWorld(7, 1);
    const p = s.players[0]; if (!p) throw new Error("no player");
    r.handleEvents([{ type: "ENEMY_KILLED", enemyId: 42, x: 300, y: 200, elite: false }], 0, s);
    r.handleEvents([{ type: "NUKE_TRIGGERED", playerId: 0 }], 0, s);
    expect(r.decals.length).toBe(2);
    expect(r.decals.all[0]).toMatchObject({ kind: "splat", x: 300, y: 200 });
    expect(r.decals.all[1]).toMatchObject({ kind: "scorch", x: p.x, y: p.y });
  });
});
