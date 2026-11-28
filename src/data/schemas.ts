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
    gems: z.number().min(0), keys: z.number().min(0), score: z.number().min(0),
    multiplierTier: z.number().int().min(1).max(5), multiplierProgress: z.number().min(0).max(1),
    totalGemsCollected: z.number().min(0), totalKills: z.number().int().min(0),
  }),
  players: z.array(z.object({
    id: z.number().int(), baseWeaponTier: z.number().int().min(1),
    fates: z.array(z.enum(["ricochet", "phase", "chain", "greed", "vanguard", "detonation"])),
    nukes: z.number().int().min(0), shields: z.number().int().min(0),
  })),
});
