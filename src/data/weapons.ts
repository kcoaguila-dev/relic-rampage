// Weapon tables. Pure data; validated at module load via src/data/schemas.ts (fail-closed).
import { WeaponStatsSchema, WeaponTableSchema } from "./schemas.js";
export interface WeaponStats {
  id: string; name: string; damage: number; cooldownTicks: number; bulletSpeed: number;
  bulletLifeTicks: number; pierce: boolean; spread: number; pellets: number;
}
/** Base rifle stats scale with tier (auto-upgrade, never a Fate). */
export function baseWeaponStats(tier: number): WeaponStats {
  const t = Math.max(1, tier);
  return {
    id: "rifle", name: "Auto Rifle",
    damage: 10 + (t - 1) * 3,
    cooldownTicks: Math.max(3, 7 - Math.floor((t - 1) * 0.8)),
    bulletSpeed: 950, bulletLifeTicks: 70, pierce: false, spread: 0, pellets: 1,
  };
}
export const TEMP_WEAPONS: Readonly<Record<string, WeaponStats & { batteryMax: number; batteryPerShot: number }>> = WeaponTableSchema.parse({
  minigun: { id: "minigun", name: "Minigun", damage: 6, cooldownTicks: 2, bulletSpeed: 1050, bulletLifeTicks: 60, pierce: false, spread: 0.06, pellets: 1, batteryMax: 100, batteryPerShot: 0.9 },
  flamethrower: { id: "flamethrower", name: "Flamethrower", damage: 4, cooldownTicks: 3, bulletSpeed: 520, bulletLifeTicks: 20, pierce: true, spread: 0.22, pellets: 2, batteryMax: 100, batteryPerShot: 1.4 },
  sawblade: { id: "sawblade", name: "Sawblade Launcher", damage: 34, cooldownTicks: 20, bulletSpeed: 620, bulletLifeTicks: 110, pierce: true, spread: 0, pellets: 1, batteryMax: 100, batteryPerShot: 9 },
  railgun: { id: "railgun", name: "Railgun", damage: 85, cooldownTicks: 42, bulletSpeed: 1700, bulletLifeTicks: 80, pierce: true, spread: 0, pellets: 1, batteryMax: 100, batteryPerShot: 13 },
});
// Fail-closed: every rifle tier the progression can produce must be valid.
for (let tier = 1; tier <= 8; tier++) WeaponStatsSchema.parse(baseWeaponStats(tier));
export const TEMP_WEAPON_IDS = Object.keys(TEMP_WEAPONS);
/** Cumulative total-gems thresholds for base tiers 1..8. */
export const GEM_TIER_THRESHOLDS: readonly number[] = [0, 25, 75, 150, 250, 400, 600, 850];
export function baseTierForGems(totalGems: number): number {
  let tier = 1;
  for (let i = 0; i < GEM_TIER_THRESHOLDS.length; i++) { if (totalGems >= (GEM_TIER_THRESHOLDS[i] ?? 0)) tier = i + 1; }
  return tier;
}
