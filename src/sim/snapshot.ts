import type { RunSnapshot, WorldState } from "./types.js";
export function toSnapshot(state: WorldState): RunSnapshot {
  return {
    schemaVersion: 1, seed: state.seed, rngState: [...state.rngState],
    actIndex: state.actIndex, arenaIndex: state.arenaIndex,
    sharedEconomy: { ...state.shared },
    players: state.players.map((p) => ({ id: p.id, baseWeaponTier: p.baseWeaponTier, fates: [...p.fates], nukes: p.nukes, shields: p.shields })),
  };
}
