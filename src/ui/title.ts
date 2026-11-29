import { spriteImg, type SpriteKey } from "../render/sprites.js";
import { FATES } from "../data/fates.js";
import type { FateId } from "../sim/types.js";
import { fmtTicks, loadRecords } from "./records.js";

/** The four heroines of Hex & Hollowpoint. Each hero starts the run with her
 *  signature Fate (passed into createWorld — a real mechanical identity, not
 *  just a portrait). The card's weapon name is flavour; the in-game weapon
 *  system is shared by all heroes. */
export interface HeroDef { key: SpriteKey; name: string; weapon: string; fate: FateId }
export const HEROES: HeroDef[] = [
  { key: "player", name: "SCOUT", weapon: "HUNTING RIFLE", fate: "greed" },
  { key: "player2", name: "SHADOW SCOUT", weapon: "SPY CROSSBOW", fate: "phase" },
  { key: "player3", name: "WITCH GUNNER", weapon: "ALCHEMIC PISTOL", fate: "chain" },
  { key: "player4", name: "TINKER", weapon: "SCRAP CANNON", fate: "vanguard" },
];

/** The persistent-records line under the title menu: what every new run is
 *  chasing. Empty until the first run ends. */
export function recordsLineHtml(): string {
  const r = loadRecords();
  if (r.totalRuns === 0) return "";
  const parts = [`🏆 CLEARS ${r.clears}`, `BEST ${r.bestScore.toLocaleString("en-US")}`];
  if (r.bestTicks > 0) parts.push(`FASTEST CLEAR ${fmtTicks(r.bestTicks)}`);
  if (r.endlessBestAct >= 4) parts.push(`♾ ENDLESS ACT ${r.endlessBestAct}`);
  parts.push(`RUNS ${r.totalRuns}`);
  return `<div style="text-align:center;font-size:12px;letter-spacing:.14em;color:var(--gold);opacity:.9;margin-top:10px">${parts.join(" · ")}</div>`;
}

/** Hero-select cards for the title screen. The selected card gets the cyan
 *  glow frame and a SELECTED tag, per Kazuo's mockup. Each card also shows
 *  the hero's starting Fate and its one-line mechanical hook (plan spec). */
export function heroCardsHtml(selected: number): string {
  const records = loadRecords();
  return HEROES.map((h, i) => {
    const sel = i === selected;
    const fate = FATES[h.fate];
    const clears = records.heroClears[h.key] ?? 0;
    return `<div class="hero-card${sel ? " selected" : ""}" data-hero="${i}" role="button" aria-label="${h.name}">` +
      (sel ? `<div class="hero-tag">SELECTED</div>` : "") +
      (clears > 0 ? `<div class="hero-tag" style="left:auto;right:8px;background:linear-gradient(180deg,#ffd60a,#ff9f1c);color:#231a04">👑 CLEARED${clears > 1 ? ` ×${clears}` : ""}</div>` : "") +
      `<div class="hero-name">${h.name}</div>` +
      `<div class="hero-img">${spriteImg(h.key, 104)}</div>` +
      `<div class="hero-weapon"><span class="hero-fate">✦</span> ${h.weapon}</div>` +
      `<div class="hero-startfate">STARTS WITH ${fate.name.toUpperCase()}</div>` +
      `<div class="hero-hook">${fate.short}</div>` +
      `</div>`;
  }).join("");
}
