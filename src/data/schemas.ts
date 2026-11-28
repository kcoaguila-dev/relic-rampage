import { z } from "zod";
export const RunSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  seed: z.number().int(),
  tick: z.number().int().min(0),
  nextEntityId: z.number().int().min(0),
  rngState: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  actIndex: z.number().int().min(1),
  arenaIndex: z.number().int().min(0),
  sharedEconomy: z.object({
    gems: z.number().min(0), score: z.number().min(0),
    multiplierTier: z.number().int().min(1).max(5), multiplierProgress: z.number().min(0).max(1),
    totalGemsCollected: z.number().min(0), totalKills: z.number().int().min(0),
    damageMul: z.number().positive(), speedMul: z.number().positive(),
    dashCdMul: z.number().positive(), magnetMul: z.number().positive(),
  }),
  players: z.array(z.object({
    id: z.number().int(), baseWeaponTier: z.number().int().min(1),
    fates: z.array(z.enum(["ricochet", "phase", "chain", "greed", "vanguard", "detonation"])),
    nukes: z.number().int().min(0), shields: z.number().int().min(0),
  })),
  campaignWon: z.boolean().optional(),
});

// ---- Static data table schemas (fail-closed at module load) ----
export const WeaponStatsSchema = z.object({
  id: z.string().min(1), name: z.string().min(1),
  damage: z.number().positive(), cooldownTicks: z.number().int().positive(),
  bulletSpeed: z.number().positive(), bulletLifeTicks: z.number().int().positive(),
  pierce: z.boolean(), spread: z.number().min(0), pellets: z.number().int().positive(),
});
export const TempWeaponStatsSchema = WeaponStatsSchema.extend({
  batteryMax: z.number().positive(), batteryPerShot: z.number().positive(),
});
export const WeaponTableSchema = z.record(z.string(), TempWeaponStatsSchema);
export const EnemyDefSchema = z.object({
  id: z.string().min(1), hp: z.number().positive(), speed: z.number().min(0),
  radius: z.number().positive(), contactDamage: z.number().min(0),
  cost: z.number().min(0), shieldHp: z.number().min(0),
});
export const EnemyTableSchema = z.record(z.string(), EnemyDefSchema);
export const FateDefSchema = z.object({
  id: z.enum(["ricochet", "phase", "chain", "greed", "vanguard", "detonation"]),
  name: z.string().min(1), icon: z.string().min(1), description: z.string().min(1), short: z.string().min(1),
});
export const FateTableSchema = z.record(z.string(), FateDefSchema);
