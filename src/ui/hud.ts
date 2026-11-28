import type { WorldState } from "../sim/types.js";
import { FATES } from "../data/fates.js";
import { fateIconImg, spriteImg } from "../render/sprites.js";
import { TEMP_WEAPONS } from "../data/weapons.js";

/** 10-cell bar for any fraction — clamped, because String.repeat throws on a
 *  negative count and live values can exceed the bar's assumed range (the
 *  Fate of Greed raises temp-weapon battery to 140% of the HUD's old 0–100
 *  assumption, which crashed the game loop: repeat(-4)). */
export function bar10(frac: number): string {
  const n = Math.max(0, Math.min(10, Math.round(frac * 10)));
  return "█".repeat(n) + "░".repeat(10 - n);
}
export function dashPips(charges: number): string {
  const c = Math.max(0, Math.min(2, Math.round(charges)));
  return "●".repeat(c) + "○".repeat(2 - c);
}

export function renderHud(el: HTMLElement, state: WorldState, fps: number): void {
  const p = state.players[0]; if (!p) return;
  const boss = state.enemies.find((e) => e.kind === "boss" && e.hp > 0);
  const pips = dashPips(p.dashCharges);
  const multBar = bar10(state.shared.multiplierProgress);
  const weapon = p.tempWeaponId ? `${p.tempWeaponId} [${bar10(p.tempWeaponBattery / ((TEMP_WEAPONS[p.tempWeaponId]?.batteryMax ?? 100) * (p.fates.includes("greed") ? 1.4 : 1)))}]` : `rifle T${p.baseWeaponTier}`;
  el.innerHTML = `<span style="display:flex;align-items:center;gap:9px">${spriteImg("player", 36)}<span style="line-height:1.15"><b style="font-size:17px">💎 RELIC RAMPAGE</b><br/><span style="font-size:10px;opacity:.75;letter-spacing:.14em">✦ CHIBI RELIC HUNT ✦</span></span></span>` +
    `HP ${Math.max(0, Math.ceil(p.hp))} · Dash ${pips} · Nukes ${p.nukes} (Q) · Weapon ${weapon}<br/>` +
    (state.players.length > 1 ? state.players.map((pl) => `<span>P${pl.id + 1} ${pl.downed ? "💀 DOWNED" : `HP ${Math.max(0, Math.ceil(pl.hp))}`} · dash ${dashPips(pl.dashCharges)} · nukes ${pl.nukes}${pl.fates.length ? ` · ${pl.fates.join("/")}` : ""}</span>`).join("<br/>") + "<br/>" : "") +
    `Score ${state.shared.score} · Gems ${state.shared.gems} · Keys ${state.shared.keys} · <span style="color:#ffd60a">x${state.shared.multiplierTier} ${multBar}</span><br/>` +
    (p.fates.length ? `<span>Fates: ${p.fates.map((f) => `${fateIconImg(f)} ${FATES[f].icon} ${FATES[f].name}`).join(" · ")}</span><br/>` : "") +
    (boss ? `<span style="color:#ff5d8f;font-weight:800">👹 BOSS</span> <span style="display:inline-block;width:220px;height:12px;background:#2a0a1c;border:2px solid #0b0d14;outline:1px solid #ff5d8f;border-radius:999px;vertical-align:middle;overflow:hidden"><span style="display:block;height:100%;width:${Math.max(0, Math.min(100, ((boss.hp + boss.shieldHp) / boss.maxHp) * 100)).toFixed(1)}%;background:linear-gradient(90deg,#ff5d8f,#bf5af2);border-radius:999px"></span></span> ${Math.ceil(boss.hp + boss.shieldHp)}<br/>` : "") +
    `<span>Act ${state.actIndex}${state.actIndex >= 4 ? " · ENDLESS OVERDRIVE" : ""}${state.campaignWon ? " · 🏆 CAMPAIGN CLEARED" : ""} · Arena ${state.arenaIndex + 1}${state.arenaKind === "boss" ? " · BOSS" : ""} · wave left ${state.wavePlan.length - state.wavePlanIndex} · ${state.arenaTimeTicks > 5400 ? "⚠ ENRAGE" : ""}</span><br/>` +
    `<span>tick ${state.tick} · fps ${fps} · enemies ${state.enemies.length} · kills ${state.shared.totalKills}</span>`;
}
