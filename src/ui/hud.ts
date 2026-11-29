import type { PlayerState, WorldState } from "../sim/types.js";
import { FATES } from "../data/fates.js";
import { ARENAS_PER_ACT } from "../sim/progression.js";
import { fateIconImg, playerKeyFor, spriteImg } from "../render/sprites.js";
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

/** Peak multiplier tier per run, tracked render-side (the HUD renders every
 *  frame, so it sees every tier change). The sim state stays untouched —
 *  a WeakMap keyed by the world object resets naturally on a new run. */
const peakByWorld = new WeakMap<WorldState, number>();
export function peakMultiplierOf(state: WorldState): number {
  return peakByWorld.get(state) ?? state.shared.multiplierTier;
}

/** Score in the mockup format: zero-padded to 6 with thousands commas. */
export function fmtScore(n: number): string {
  const s = String(Math.max(0, Math.floor(n))).padStart(6, "0");
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

const PANEL = "background:var(--panel);border:2px solid var(--line);border-radius:16px;box-shadow:0 4px 0 rgba(0,0,0,.45);padding:8px 12px";
const BAR_OUTER = "display:inline-block;background:#2a0a1c;border:2px solid #0b0d14;border-radius:999px;vertical-align:middle;overflow:hidden";

/** Numeric HP + shield readout (upgrade plan Phase C: numeric HP and a
 *  shield bar, not discrete hearts). HP bar shifts green → amber → red as
 *  it drains; shields render as cyan segments (one per charge, count shown
 *  when they overflow the segment row). */
export function hpShieldHtml(p: PlayerState, barDivFn: (frac: number, w: number, h: number, grad: string) => string): string {
  const frac = Math.max(0, Math.min(1, p.hp / Math.max(1, p.maxHp)));
  const grad = frac > 0.5 ? "linear-gradient(90deg,#51cf66,#94d82d)" : frac > 0.25 ? "linear-gradient(90deg,#ffd60a,#ff9f1c)" : "linear-gradient(90deg,#ff5d5d,#ff2d55)";
  let out = `<span style="font-weight:800;font-size:14px">HP ${Math.max(0, Math.ceil(p.hp))}<span style="opacity:.55;font-weight:600">/${p.maxHp}</span></span> ${barDivFn(frac, 118, 10, grad)}`;
  if (p.shields > 0) {
    // Lives: the revive charges (Death-Defiance-style). Cyan hearts, so
    // they never read as the red heart pickups that heal.
    const segs = Math.min(p.shields, 6);
    out += `<div style="font-size:11px;color:#4dd8ff">LIVES ${"♥".repeat(segs)}${p.shields > segs ? ` ×${p.shields}` : ""}</div>`;
  }
  return out;
}

function diamonds(charges: number): string {
  const c = Math.max(0, Math.min(2, Math.round(charges)));
  return `<span style="color:#00e5ff">${"◆".repeat(c)}</span><span style="opacity:.35">${"◆".repeat(2 - c)}</span>`;
}

function barDiv(frac: number, width: number, height: number, gradient: string): string {
  const pct = Math.max(0, Math.min(100, frac * 100)).toFixed(1);
  return `<span style="${BAR_OUTER};width:${width}px;height:${height}px"><span style="display:block;height:100%;width:${pct}%;background:${gradient};border-radius:999px"></span></span>`;
}

/** In-game HUD in the mockup layout: portrait + hearts on the left, a hanging
 *  act sign in the centre, multiplier / score / loot on the right. */
export function renderHud(el: HTMLElement, state: WorldState, fps: number): void {
  const p = state.players[0]; if (!p) return;
  if (state.shared.multiplierTier > (peakByWorld.get(state) ?? 0)) peakByWorld.set(state, state.shared.multiplierTier);
  const boss = state.enemies.find((e) => e.kind === "boss" && e.hp > 0);
  const weaponLabel = p.tempWeaponId ? `${TEMP_WEAPONS[p.tempWeaponId]?.name ?? p.tempWeaponId}` : `Rifle T${p.baseWeaponTier}`;
  const batteryFrac = p.tempWeaponId ? p.tempWeaponBattery / ((TEMP_WEAPONS[p.tempWeaponId]?.batteryMax ?? 100) * (p.fates.includes("greed") ? 1.4 : 1)) : 1;

  const left = `<div style="${PANEL};display:flex;gap:10px;align-items:flex-start">` +
    `<div style="border:3px solid var(--gold);border-radius:12px;background:#141021;padding:3px;line-height:0;box-shadow:0 3px 0 rgba(0,0,0,.5)">${spriteImg(playerKeyFor(0), 46)}</div>` +
    `<div style="line-height:1.5">` +
    `<div>${hpShieldHtml(p, barDiv)}</div>` +
    `<div style="font-size:13px">${diamonds(p.dashCharges)} <span style="opacity:.85">${weaponLabel}</span> ${barDiv(batteryFrac, 92, 9, "linear-gradient(90deg,#ffd60a,#ff9f1c)")} <span>⚡×${p.nukes}</span></div>` +
    (state.players.length > 1 ? state.players.slice(1).map((pl) => `<div style="font-size:11px;opacity:.92">${spriteImg(playerKeyFor(pl.id), 16)} P${pl.id + 1} ${pl.downed ? "💀 DOWNED" : `HP ${Math.max(0, Math.ceil(pl.hp))}`} · ${diamonds(pl.dashCharges)} · ⚡×${pl.nukes}${pl.fates.length ? ` · ${pl.fates.map((f) => FATES[f].icon).join("")}` : ""}</div>`).join("") : "") +
    `<div style="font-size:10px;opacity:.55">tick ${state.tick} · fps ${fps} · enemies ${state.enemies.length} · kills ${state.shared.totalKills}</div>` +
    `</div></div>`;

  const centre = `<div style="${PANEL};text-align:center;padding:7px 18px">` +
    `<div style="font-weight:800;font-size:16px;color:var(--gold);letter-spacing:.12em">⚔ ACT ${state.actIndex} – ${state.arenaIndex + 1}/${ARENAS_PER_ACT} ⚔</div>` +
    `<div style="font-size:11px;opacity:.85">${state.actIndex >= 4 ? "♾ ENDLESS OVERDRIVE · " : ""}${state.campaignWon ? "🏆 CAMPAIGN CLEARED · " : ""}${state.arenaKind === "boss" ? "👹 BOSS ARENA" : `wave left ${state.wavePlan.length - state.wavePlanIndex}`}${state.arenaTimeTicks > 5400 ? " · ⚠ ENRAGE" : ""}</div></div>`;

  const right = `<div style="${PANEL};text-align:right;line-height:1.45">` +
    `<div><span style="font-size:26px;font-weight:800;color:var(--gold);text-shadow:0 2px 0 rgba(0,0,0,.6)">${state.shared.multiplierTier}x</span> ${barDiv(state.shared.multiplierProgress, 110, 11, "linear-gradient(90deg,#ffd60a,#ff5d8f)")}</div>` +
    `<div style="font-size:17px;font-weight:800;letter-spacing:.14em">${fmtScore(state.shared.score)}</div>` +
    `<div style="font-size:13px">${spriteImg("gem", 17)} ×${state.shared.gems}</div>` +
    (p.fates.length ? `<div>${p.fates.map((f) => `${fateIconImg(f, 19)}`).join(" ")}</div>` : "") +
    (boss ? `<div><span style="color:#ff5d8f;font-weight:800;font-size:12px">👹 BOSS</span> ${barDiv((boss.hp + boss.shieldHp) / boss.maxHp, 170, 11, "linear-gradient(90deg,#ff5d8f,#bf5af2)")} <span style="font-size:12px">${Math.ceil(boss.hp + boss.shieldHp)}</span></div>` : "") +
    `</div>`;

  el.innerHTML = left + centre + right;
}
