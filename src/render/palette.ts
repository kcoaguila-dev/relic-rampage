export interface Palette { floor: number; grid: number; wall: number; cover: number; player: number; playerCore: number; enemy: number; runner: number; spitter: number; elite: number; totem: number; gem: number; multiplier: number; key: number; heart: number; shield: number; downed: number; }

const DEFAULT_PALETTE: Palette = {
  floor: 0x13161f, grid: 0x1d2230, wall: 0x2b3245, cover: 0x4a5568,
  player: 0x00e5ff, playerCore: 0xffffff, enemy: 0xff3b30, runner: 0xff6b60, spitter: 0xff9500, elite: 0xff2d55, totem: 0xc2185b,
  gem: 0x30d158, multiplier: 0xffd60a, key: 0xbf5af2, heart: 0xff5d73, shield: 0x8ecbff, downed: 0x666666,
};
/** Okabe-Ito inspired: enemies vermillion/orange vs player sky-blue, gems bluish-green vs keys reddish-purple. */
const COLORBLIND_PALETTE: Palette = {
  floor: 0x13161f, grid: 0x1d2230, wall: 0x2b3245, cover: 0x4a5568,
  player: 0x56b4e9, playerCore: 0xffffff, enemy: 0xd55e00, runner: 0xe69f00, spitter: 0x9467bd, elite: 0xcc79a7, totem: 0xf0e442,
  gem: 0x009e73, multiplier: 0xffffff, key: 0x0072b2, heart: 0xff5d73, shield: 0x8ecbff, downed: 0x666666,
};
export const PALETTE: Palette = { ...DEFAULT_PALETTE };
export type PalettePreset = "default" | "colorblind";
let activePreset: PalettePreset = "default";
export function applyPalette(preset: PalettePreset): void {
  activePreset = preset;
  Object.assign(PALETTE, preset === "colorblind" ? COLORBLIND_PALETTE : DEFAULT_PALETTE);
}
/** Which preset is live — the sprite renderer uses it to add high-contrast
 *  rings around enemy sprites (tints alone can't recolor baked PNG art). */
export function isColorblindActive(): boolean { return activePreset === "colorblind"; }
