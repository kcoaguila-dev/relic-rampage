import type { RunSnapshot, WorldState } from "./types.js";
import { RunSnapshotSchema } from "../data/schemas.js";

export function toSnapshot(state: WorldState): RunSnapshot {
  return {
    schemaVersion: 1, seed: state.seed, tick: state.tick, nextEntityId: state.nextEntityId, rngState: [...state.rngState],
    actIndex: state.actIndex, arenaIndex: state.arenaIndex,
    sharedEconomy: { ...state.shared },
    players: state.players.map((p) => ({ id: p.id, baseWeaponTier: p.baseWeaponTier, fates: [...p.fates], nukes: p.nukes, shields: p.shields })),
    campaignWon: state.campaignWon,
  };
}

/** Checkpoint taken at an Act portal: points at the START of the next act, with the RNG state
 *  as it was BEFORE that act's wave plan was built — restoring replays the plan build exactly. */
export function checkpointSnapshot(state: WorldState, nextActIndex: number, rngState: [number, number, number, number]): RunSnapshot {
  const snap = toSnapshot(state);
  snap.actIndex = nextActIndex; snap.arenaIndex = 0; snap.rngState = [...rngState];
  snap.tick = state.tick + 1; // completeAct runs mid-step; the next act starts on the following tick
  return snap;
}

function canonical(snap: RunSnapshot): string {
  return JSON.stringify({
    schemaVersion: snap.schemaVersion, seed: snap.seed, tick: snap.tick, nextEntityId: snap.nextEntityId, rngState: snap.rngState,
    actIndex: snap.actIndex, arenaIndex: snap.arenaIndex,
    sharedEconomy: {
      gems: snap.sharedEconomy.gems, score: snap.sharedEconomy.score,
      multiplierTier: snap.sharedEconomy.multiplierTier, multiplierProgress: snap.sharedEconomy.multiplierProgress,
      totalGemsCollected: snap.sharedEconomy.totalGemsCollected, totalKills: snap.sharedEconomy.totalKills,
      damageMul: snap.sharedEconomy.damageMul, speedMul: snap.sharedEconomy.speedMul,
      dashCdMul: snap.sharedEconomy.dashCdMul, magnetMul: snap.sharedEconomy.magnetMul,
    },
    players: snap.players.map((p) => ({ id: p.id, baseWeaponTier: p.baseWeaponTier, fates: p.fates, nukes: p.nukes, shields: p.shields })),
  });
}

export function snapshotChecksum(snap: RunSnapshot): string {
  const s = canonical(snap);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 + c, 0x85ebca6b); }
  return `${(h1 >>> 0).toString(16)}.${(h2 >>> 0).toString(16)}`;
}

export interface SnapshotEnvelope { snapshot: RunSnapshot; checksum: string; }

export function serializeSnapshot(snap: RunSnapshot): string {
  const envelope: SnapshotEnvelope = { snapshot: snap, checksum: snapshotChecksum(snap) };
  return JSON.stringify(envelope, null, 2);
}

/** Fail-closed: throws on malformed JSON, schema violations, version mismatch, or checksum tampering. */
export function deserializeSnapshot(json: string): RunSnapshot {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { throw new Error("Snapshot is not valid JSON"); }
  if (typeof parsed !== "object" || parsed === null) throw new Error("Snapshot envelope missing");
  const env = parsed as Partial<SnapshotEnvelope>;
  if (!env.snapshot || typeof env.checksum !== "string") throw new Error("Snapshot envelope missing snapshot/checksum");
  const result = RunSnapshotSchema.safeParse(env.snapshot);
  if (!result.success) throw new Error(`Snapshot failed schema validation: ${result.error.issues.map((i) => i.message).join("; ")}`);
  const snap = result.data as RunSnapshot;
  if (snapshotChecksum(snap) !== env.checksum) throw new Error("Snapshot checksum mismatch (tampered or corrupted)");
  return snap;
}
