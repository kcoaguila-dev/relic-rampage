import type { WorldState } from "../sim/types.js";
export function renderHud(el: HTMLElement, state: WorldState, fps: number): void {
  const p = state.players[0]; if (!p) return;
  const pips = "●".repeat(p.dashCharges) + "○".repeat(2 - p.dashCharges);
  const multBar = "█".repeat(Math.round(state.shared.multiplierProgress * 10)) + "░".repeat(10 - Math.round(state.shared.multiplierProgress * 10));
  const weapon = p.tempWeaponId ? `${p.tempWeaponId} [${"█".repeat(Math.round(p.tempWeaponBattery / 10))}${"░".repeat(10 - Math.round(p.tempWeaponBattery / 10))}]` : `rifle T${p.baseWeaponTier}`;
  el.innerHTML = `<b>RELIC RAMPAGE</b> — Phase 2<br/>` +
    `HP ${Math.max(0, Math.ceil(p.hp))} · Dash ${pips} · Nukes ${p.nukes} (Q) · Weapon ${weapon}<br/>` +
    `Score ${state.shared.score} · Gems ${state.shared.gems} · Keys ${state.shared.keys} · <span style="color:#ffd60a">x${state.shared.multiplierTier} ${multBar}</span><br/>` +
    `<span>Act ${state.actIndex} · Arena ${state.arenaIndex + 1} · wave left ${state.wavePlan.length - state.wavePlanIndex} · ${state.arenaTimeTicks > 5400 ? "⚠ ENRAGE" : ""}</span><br/>` +
    `<span>tick ${state.tick} · fps ${fps} · enemies ${state.enemies.length} · kills ${state.shared.totalKills}</span>`;
}
