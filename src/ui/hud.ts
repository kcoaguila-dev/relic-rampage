import type { WorldState } from "../sim/types.js";
import { FATES } from "../data/fates.js";
export function renderHud(el: HTMLElement, state: WorldState, fps: number): void {
  const p = state.players[0]; if (!p) return;
  const boss = state.enemies.find((e) => e.kind === "boss" && e.hp > 0);
  const pips = "●".repeat(p.dashCharges) + "○".repeat(2 - p.dashCharges);
  const multBar = "█".repeat(Math.round(state.shared.multiplierProgress * 10)) + "░".repeat(10 - Math.round(state.shared.multiplierProgress * 10));
  const weapon = p.tempWeaponId ? `${p.tempWeaponId} [${"█".repeat(Math.round(p.tempWeaponBattery / 10))}${"░".repeat(10 - Math.round(p.tempWeaponBattery / 10))}]` : `rifle T${p.baseWeaponTier}`;
  el.innerHTML = `<b>RELIC RAMPAGE</b><br/>` +
    `HP ${Math.max(0, Math.ceil(p.hp))} · Dash ${pips} · Nukes ${p.nukes} (Q) · Weapon ${weapon}<br/>` +
    (state.players.length > 1 ? state.players.map((pl) => `<span>P${pl.id + 1} ${pl.downed ? "💀 DOWNED" : `HP ${Math.max(0, Math.ceil(pl.hp))}`} · dash ${"●".repeat(pl.dashCharges)}${"○".repeat(2 - pl.dashCharges)} · nukes ${pl.nukes}${pl.fates.length ? ` · ${pl.fates.join("/")}` : ""}</span>`).join("<br/>") + "<br/>" : "") +
    `Score ${state.shared.score} · Gems ${state.shared.gems} · Keys ${state.shared.keys} · <span style="color:#ffd60a">x${state.shared.multiplierTier} ${multBar}</span><br/>` +
    (p.fates.length ? `<span>Fates: ${p.fates.map((f) => `${FATES[f].icon} ${FATES[f].name}`).join(" · ")}</span><br/>` : "") +
    (boss ? `<span style="color:#ff2d55">BOSS</span> <span style="display:inline-block;width:220px;height:10px;background:#3a0d18;border:1px solid #ff2d55;vertical-align:middle"><span style="display:block;height:100%;width:${Math.max(0, Math.min(100, ((boss.hp + boss.shieldHp) / boss.maxHp) * 100)).toFixed(1)}%;background:#ff2d55"></span></span> ${Math.ceil(boss.hp + boss.shieldHp)}<br/>` : "") +
    `<span>Act ${state.actIndex}${state.actIndex >= 4 ? " · ENDLESS OVERDRIVE" : ""}${state.campaignWon ? " · 🏆 CAMPAIGN CLEARED" : ""} · Arena ${state.arenaIndex + 1}${state.arenaKind === "boss" ? " · BOSS" : ""} · wave left ${state.wavePlan.length - state.wavePlanIndex} · ${state.arenaTimeTicks > 5400 ? "⚠ ENRAGE" : ""}</span><br/>` +
    `<span>tick ${state.tick} · fps ${fps} · enemies ${state.enemies.length} · kills ${state.shared.totalKills}</span>`;
}
