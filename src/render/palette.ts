export interface Palette { floor: number; grid: number; wall: number; cover: number; player: number; playerCore: number; enemy: number; spitter: number; elite: number; gem: number; multiplier: number; key: number; }

const DEFAULT_PALETTE: Palette = {
  floor: 0x13161f, grid: 0x1d2230, wall: 0x2b3245, cover: 0x4a5568,
  player: 0x00e5ff, playerCore: 0xffffff, enemy: 0xff3b30, spitter: 0xff9500, elite: 0xff2d55,
  gem: 0x30d158, multiplier: 0xffd60a, key: 0xbf5af2,
};
/** Okabe-Ito inspired: enemies vermillion/orange vs player sky-blue, gems bluish-green vs keys reddish-purple. */
const COLORBLIND_PALETTE: Palette = {
  floor: 0x13161f, grid: 0x1d2230, wall: 0x2b3245, cover: 0x4a5568,
  player: 0x56b4e9, playerCore: 0xffffff, enemy: 0xd55e00, spitter: 0xe69f00, elite: 0xcc79a7,
  gem: 0x009e73, multiplier: 0xf0e442, key: 0xcc79a7,
};
export const PALETTE: Palette = { ...DEFAULT_PALETTE };
export type PalettePreset = "default" | "colorblind";
export function applyPalette(preset: PalettePreset): void {
  Object.assign(PALETTE, preset === "colorblind" ? COLORBLIND_PALETTE : DEFAULT_PALETTE);
}
