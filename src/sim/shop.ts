import { type PlayerState, type ShopItem, type SimEvent, type WorldState } from "./types.js";
import { FATE_IDS } from "../data/fates.js";
import { grantFate } from "./fates.js";
import { globalStage } from "./waveDirector.js";
import { advanceArena } from "./progression.js";
import { dropPickup } from "./economy.js";
import { spawnEnemy } from "./combat.js";
import { ARENA_HEIGHT, ARENA_WIDTH } from "./types.js";
import type { Rng } from "./rng.js";

/**
 * The between-arena SHOP — modelled on Brotato (the genre's best shop):
 * 4 slots after every arena, one shared currency (gems — Brotato's
 * materials double as XP and money; ours also drive base weapon tiers),
 * escalating rerolls that reset each visit, LOCKED items that keep their
 * price and survive rerolls and visits, wave-inflated prices, and tier
 * gating (Fates — our build-defining items — only stock from stage 3).
 * It replaced the Fate Temple + key economy: one currency, decisions
 * every arena instead of a key hunt.
 */
export const SHOP_SLOTS = 4;
export const VAULT_PRICE = 40;
export const FATE_BASE_PRICE = 90;

interface ItemDef { itemId: string; base: number; weight: number; }
const POOL: readonly ItemDef[] = [
  { itemId: "damage", base: 45, weight: 20 },
  { itemId: "maxhp", base: 40, weight: 16 },
  { itemId: "speed", base: 35, weight: 14 },
  { itemId: "dash", base: 35, weight: 14 },
  { itemId: "magnet", base: 25, weight: 12 },
  { itemId: "heal", base: 20, weight: 12 },
  { itemId: "shield", base: 45, weight: 7 }, // an Extra Life: the premium defensive buy
  { itemId: "nuke", base: 30, weight: 10 },
];

/** Brotato-style inflation: everything costs ~15% more per stage. */
export function shopPrice(base: number, stage: number): number {
  return Math.round(base * (1 + stage * 0.15));
}

/** Reroll ladder: base grows with the stage, each reroll in the same visit
 *  adds the increment, and the ladder resets at the next shop. */
export function rerollCost(state: WorldState): number {
  if (state.shopStock.length > 0 && state.shopStock.every((i) => i.sold)) return 0; // bought out: free reroll (Brotato rule)
  const stage = globalStage(state.actIndex, state.arenaIndex);
  return 6 + stage * 2 + state.shopRerolls * (3 + Math.floor(stage / 2));
}

/** A bought fate goes to the hero with the fewest fates (lowest id wins ties). */
export function fateTargetPlayer(state: WorldState): PlayerState | null {
  let best: PlayerState | null = null;
  for (const p of state.players) {
    if (!best || p.fates.length < best.fates.length) best = p;
  }
  return best;
}

function rollSlots(state: WorldState, rng: Rng, count: number, taken: Set<string>): ShopItem[] {
  const stage = globalStage(state.actIndex, state.arenaIndex);
  const out: ShopItem[] = [];
  // Fate slot: the premium tier. One per stock, only fates the target hero
  // doesn't own yet, gated to stage 3+ like Brotato's tier unlocks.
  const target = fateTargetPlayer(state);
  const unowned = target ? FATE_IDS.filter((f) => !target.fates.includes(f)) : [];
  if (count > 0 && stage >= 3 && unowned.length > 0 && !taken.has("fate") && rng.nextInt(100) < 55) {
    const fate = unowned[rng.nextInt(unowned.length)];
    if (fate) {
      out.push({ itemId: "fate", price: shopPrice(FATE_BASE_PRICE, stage), fateId: fate, sold: false, locked: false });
      taken.add("fate");
    }
  }
  while (out.length < count) {
    const avail = POOL.filter((d) => !taken.has(d.itemId));
    if (avail.length === 0) break;
    const total = avail.reduce((s, d) => s + d.weight, 0);
    let roll = rng.nextInt(total);
    let picked = avail[avail.length - 1] as ItemDef;
    for (const d of avail) { if (roll < d.weight) { picked = d; break; } roll -= d.weight; }
    out.push({ itemId: picked.itemId, price: shopPrice(picked.base, stage), sold: false, locked: false });
    taken.add(picked.itemId);
  }
  return out;
}

/** Open the shop between arenas: locked unsold items carry over at their
 *  locked price; every other slot re-rolls. */
export function enterShop(state: WorldState, rng: Rng): void {
  const kept = state.shopStock.filter((i) => i.locked && !i.sold);
  const taken = new Set(kept.map((i) => i.itemId));
  state.shopStock = [...kept, ...rollSlots(state, rng, SHOP_SLOTS - kept.length, taken)];
  state.shopRerolls = 0;
  state.phase = "shop";
}

export function rerollShop(state: WorldState, rng: Rng): boolean {
  if (state.phase !== "shop") return false;
  const cost = rerollCost(state);
  if (state.shared.gems < cost) return false;
  state.shared.gems -= cost;
  state.shopRerolls++;
  const kept = state.shopStock.filter((i) => i.locked && !i.sold);
  const taken = new Set(kept.map((i) => i.itemId));
  state.shopStock = [...kept, ...rollSlots(state, rng, SHOP_SLOTS - kept.length, taken)];
  return true;
}

export function toggleShopLock(state: WorldState, index: number): boolean {
  if (state.phase !== "shop") return false;
  const item = state.shopStock[index];
  if (!item || item.sold) return false;
  item.locked = !item.locked;
  return true;
}

const round4 = (n: number): number => Math.round(n * 10000) / 10000;

export function buyShopItem(state: WorldState, index: number, events: SimEvent[]): boolean {
  if (state.phase !== "shop") return false;
  const item = state.shopStock[index];
  if (!item || item.sold || state.shared.gems < item.price) return false;
  // Validate effects that can fail BEFORE charging.
  if (item.itemId === "shield" && state.players.every((p) => p.shields >= 3)) return false; // Lives capped at 3
  let fateTarget: PlayerState | null = null;
  if (item.itemId === "fate") {
    fateTarget = fateTargetPlayer(state);
    if (!item.fateId || !fateTarget || fateTarget.fates.includes(item.fateId)) return false;
  }
  state.shared.gems -= item.price;
  item.sold = true;
  const s = state.shared;
  switch (item.itemId) {
    case "fate": if (fateTarget && item.fateId) grantFate(state, fateTarget.id, item.fateId, events); break;
    case "damage": s.damageMul = round4(s.damageMul * 1.10); break;
    case "speed": s.speedMul = round4(s.speedMul * 1.08); break;
    case "dash": s.dashCdMul = Math.max(0.4, round4(s.dashCdMul * 0.85)); break;
    case "magnet": s.magnetMul = round4(s.magnetMul * 1.4); break;
    case "maxhp": for (const p of state.players) { p.maxHp += 25; p.hp = Math.min(p.maxHp, p.hp + 25); } break;
    case "heal": for (const p of state.players) { p.hp = Math.min(p.maxHp, p.hp + 50); } break;
    case "nuke": for (const p of state.players) { p.nukes += 1; } break;
    case "shield": for (const p of state.players) { if (p.shields < 3) p.shields += 1; } break; // +1 Life per hero
    default: break;
  }
  events.push({ type: "SHOP_PURCHASE", itemId: item.itemId });
  return true;
}

/** Leave the shop: "next" advances to the next arena; "vault" pays the gem
 *  price for the Bonus Vault loot room (exit = clear it, then advance). */
export function leaveShop(state: WorldState, dest: "next" | "vault", rng: Rng, events: SimEvent[]): boolean {
  if (state.phase !== "shop") return false;
  if (dest === "next") { advanceArena(state, rng, events); return true; }
  if (state.shared.gems < VAULT_PRICE) return false;
  state.shared.gems -= VAULT_PRICE;
  state.phase = "bonus_vault";
  events.push({ type: "VAULT_ENTERED" });
  for (let i = 0; i < 12; i++) dropPickup(state, "gem", ARENA_WIDTH / 2 + rng.range(-260, 260), ARENA_HEIGHT / 2 + rng.range(-160, 160), 2);
  const ids = ["minigun", "flamethrower", "sawblade", "railgun"];
  dropPickup(state, "weapon", ARENA_WIDTH / 2 + 180, ARENA_HEIGHT / 2, 0, ids[rng.nextInt(ids.length)] ?? "minigun");
  dropPickup(state, "nuke", ARENA_WIDTH / 2 - 180, ARENA_HEIGHT / 2, 1);
  spawnEnemy(state, "runner", 200, 200); spawnEnemy(state, "runner", ARENA_WIDTH - 200, 200);
  spawnEnemy(state, "runner", 200, ARENA_HEIGHT - 200); spawnEnemy(state, "runner", ARENA_WIDTH - 200, ARENA_HEIGHT - 200);
  return true;
}
