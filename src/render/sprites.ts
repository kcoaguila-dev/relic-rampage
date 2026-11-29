import { Assets, type Texture } from "pixi.js";
import type { FateId } from "../sim/types.js";
import { SPRITE_DATA_URIS } from "./spriteData.js";

/** Load source for a sprite path: the embedded data URI when present (the
 *  push path is text-only and the single-file build has no sibling files),
 *  else the public/ file path. Regenerate both with tools/sprites/gen_sprites.py. */
export function spriteSource(path: string): string {
  const name = path.split("/").pop() ?? path;
  return SPRITE_DATA_URIS[name] ?? path;
}

/**
 * Sprite registry (Phase A of the visual-asset plan). Render-only: nothing
 * here is imported by src/sim/ or src/data/. Every load is fail-soft — a
 * missing PNG (offline / single-file build / empty assets dir) resolves to
 * `undefined` and the renderer keeps its Graphics vector fallback for that
 * entity. Boot never waits on sprites: loadSprites() is fire-and-forget.
 */
export type SpriteKey =
  | "player" | "player2" | "player3" | "player4" | "swarmer" | "runner" | "spitter" | "brute" | "totem" | "charger" | "hexer" | "splitter" | "mini"
  | "boss_act1" | "boss_act2" | "boss_act3"
  | "weapon_rifle" | "weapon_minigun" | "weapon_flamethrower" | "weapon_sawblade" | "weapon_railgun"
  | "gem" | "key" | "heart" | "nuke"
  | "tile_floor" | "tile_wall" | "tile_cover" | "urn_explosive" | "trap_plate" | "trap_active"
  | "bullet_player" | "muzzle_flash" | "brazier";

export const SPRITE_PATHS: Readonly<Record<SpriteKey, string>> = {
  player: "assets/sprites/player.png",
  player2: "assets/sprites/player2.png",
  player3: "assets/sprites/player3.png",
  player4: "assets/sprites/player4.png",
  swarmer: "assets/sprites/swarmer.png",
  runner: "assets/sprites/runner.png",
  spitter: "assets/sprites/spitter.png",
  brute: "assets/sprites/brute.png",
  totem: "assets/sprites/totem.png",
  charger: "assets/sprites/charger.png",
  hexer: "assets/sprites/hexer.png",
  splitter: "assets/sprites/splitter.png",
  mini: "assets/sprites/mini.png",
  boss_act1: "assets/sprites/boss_act1.png",
  boss_act2: "assets/sprites/boss_act2.png",
  boss_act3: "assets/sprites/boss_act3.png",
  weapon_rifle: "assets/sprites/weapon_rifle.png",
  weapon_minigun: "assets/sprites/weapon_minigun.png",
  weapon_flamethrower: "assets/sprites/weapon_flamethrower.png",
  weapon_sawblade: "assets/sprites/weapon_sawblade.png",
  weapon_railgun: "assets/sprites/weapon_railgun.png",
  gem: "assets/sprites/gem.png",
  key: "assets/sprites/key.png",
  heart: "assets/sprites/heart.png",
  nuke: "assets/sprites/nuke.png",
  tile_floor: "assets/sprites/tile_floor.png",
  tile_wall: "assets/sprites/tile_wall.png",
  tile_cover: "assets/sprites/tile_cover.png",
  urn_explosive: "assets/sprites/urn_explosive.png",
  trap_plate: "assets/sprites/trap_plate.png",
  trap_active: "assets/sprites/trap_active.png",
  bullet_player: "assets/sprites/bullet_player.png",
  muzzle_flash: "assets/sprites/muzzle_flash.png",
  brazier: "assets/sprites/brazier.png",
};

export const FATE_SPRITE_PATHS: Readonly<Record<FateId, string>> = {
  ricochet: "assets/sprites/fate_ricochet.png",
  phase: "assets/sprites/fate_phase.png",
  chain: "assets/sprites/fate_chain.png",
  greed: "assets/sprites/fate_greed.png",
  vanguard: "assets/sprites/fate_vanguard.png",
  detonation: "assets/sprites/fate_detonation.png",
};

/** HTML <img> for a Fate medallion (HUD strip / Fate Temple modal). The
 *  onerror handler hides it, leaving the text-glyph fallback — that is what
 *  keeps the single-file build (sprites not inlined) icon-clean. */
export function fateIconImg(fate: FateId, size = 20): string {
  return `<img src="${spriteSource(FATE_SPRITE_PATHS[fate])}" alt="" width="${size}" height="${size}" style="image-rendering:pixelated;vertical-align:-4px" onerror="this.style.display='none'"/>`;
}

/** HTML <img> for any sprite (title lockup, pause card, modal headers). */
export function spriteImg(key: SpriteKey, size = 48): string {
  return `<img src="${spriteSource(SPRITE_PATHS[key])}" alt="" width="${size}" height="${size}" style="image-rendering:pixelated" onerror="this.style.display='none'"/>`;
}

/** Each co-op seat has its own heroine: P1 the red-bow adventurer, P2 the
 *  hooded goggles scout, P3 the witch, P4 the cat-ear headphones gunner
 *  (Kazuo's own character art — no generations spent). Out-of-range seats
 *  fall back to P1's sprite. */
const HERO_KEYS: SpriteKey[] = ["player", "player2", "player3", "player4"];
/** Which hero sits in which co-op seat. The title screen's hero select puts
 *  the chosen hero in seat 0; the rest follow in default order. Render-side
 *  only — the sim never sees hero identity. */
let heroOrder: number[] = [0, 1, 2, 3];
export function setHeroOrder(order: number[]): void {
  heroOrder = order.slice(0, 4);
}
export function playerKeyFor(playerId: number): SpriteKey {
  const hero = heroOrder[playerId] ?? playerId;
  return HERO_KEYS[hero] ?? "player";
}

/** Boss sprite cycles with the act: Act 1 Warden, 2 Matriarch, 3 Overlord,
 *  Endless (4+) repeats the cycle. actIndex is 1-based in the sim. */
export function bossKeyForAct(actIndex: number): SpriteKey {
  const i = ((Math.max(1, actIndex) - 1) % 3) + 1;
  return `boss_act${i}` as SpriteKey;
}

export function spriteKeyForEnemy(kind: string, actIndex: number): SpriteKey | undefined {
  if (kind === "boss") return bossKeyForAct(actIndex);
  if (kind === "swarmer" || kind === "runner" || kind === "spitter" || kind === "brute" || kind === "totem" || kind === "charger" || kind === "hexer" || kind === "splitter" || kind === "mini") return kind;
  return undefined;
}

export function weaponKeyFor(weaponId: string | null): SpriteKey {
  if (weaponId === "minigun" || weaponId === "flamethrower" || weaponId === "sawblade" || weaponId === "railgun") {
    return `weapon_${weaponId}` as SpriteKey;
  }
  return "weapon_rifle";
}

export function spriteKeyForPickup(kind: string): SpriteKey | undefined {
  if (kind === "gem" || kind === "key" || kind === "heart" || kind === "nuke") return kind;
  return undefined; // weapon pickups keep the vector box (they carry a weaponId label in greybox)
}

const textures = new Map<SpriteKey, Texture>();
let loadStarted = false;

/** Fire-and-forget preload. Each key loads independently; failures are
 *  swallowed per-key so one 404 never blocks the rest or the boot watchdog. */
export function loadSprites(): void {
  if (loadStarted) return;
  loadStarted = true;
  for (const [key, path] of Object.entries(SPRITE_PATHS) as Array<[SpriteKey, string]>) {
    void Assets.load<Texture>(spriteSource(path))
      .then((tex) => {
        tex.source.scaleMode = "nearest"; // razor-sharp pixel art at any zoom
        textures.set(key, tex);
      })
      .catch(() => { /* missing sprite -> vector fallback for this key */ });
  }
}

export function getSpriteTexture(key: SpriteKey | undefined): Texture | undefined {
  return key === undefined ? undefined : textures.get(key);
}

/** Test hook: inject/remove a texture without touching the network. */
export function setSpriteTextureForTest(key: SpriteKey, tex: Texture | undefined): void {
  if (tex) textures.set(key, tex); else textures.delete(key);
}
