import { spriteImg, type SpriteKey } from "../render/sprites.js";

/** The four heroines of Hex & Hollowpoint. Card flavour (class + signature
 *  weapon) is presentation only — in-game every hero uses the same weapon
 *  system; the pick decides who you *are*, and co-op seats follow in order. */
export interface HeroDef { key: SpriteKey; name: string; weapon: string }
export const HEROES: HeroDef[] = [
  { key: "player", name: "SCOUT", weapon: "HUNTING RIFLE" },
  { key: "player2", name: "SHADOW SCOUT", weapon: "SPY CROSSBOW" },
  { key: "player3", name: "WITCH GUNNER", weapon: "ALCHEMIC PISTOL" },
  { key: "player4", name: "TINKER", weapon: "SCRAP CANNON" },
];

/** Hero-select cards for the title screen. The selected card gets the cyan
 *  glow frame and a SELECTED tag, per Kazuo's mockup. */
export function heroCardsHtml(selected: number): string {
  return HEROES.map((h, i) => {
    const sel = i === selected;
    return `<div class="hero-card${sel ? " selected" : ""}" data-hero="${i}" role="button" aria-label="${h.name}">` +
      (sel ? `<div class="hero-tag">SELECTED</div>` : "") +
      `<div class="hero-name">${h.name}</div>` +
      `<div class="hero-img">${spriteImg(h.key, 104)}</div>` +
      `<div class="hero-weapon"><span class="hero-fate">✦</span> ${h.weapon}</div>` +
      `</div>`;
  }).join("");
}
