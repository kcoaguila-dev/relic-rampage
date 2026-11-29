import { EnemyTableSchema } from "./schemas.js";
export interface EnemyDef {
  id: string; hp: number; speed: number; radius: number; contactDamage: number; cost: number; shieldHp: number;
}
export const ENEMIES: Readonly<Record<string, EnemyDef>> = EnemyTableSchema.parse({
  // (validated at module load — malformed tuning data fails closed)
  swarmer: { id: "swarmer", hp: 30, speed: 145, radius: 16, contactDamage: 13, cost: 1, shieldHp: 0 },
  runner: { id: "runner", hp: 16, speed: 265, radius: 13, contactDamage: 10, cost: 2, shieldHp: 0 },
  spitter: { id: "spitter", hp: 40, speed: 105, radius: 16, contactDamage: 8, cost: 4, shieldHp: 0 },
  brute: { id: "brute", hp: 240, speed: 78, radius: 26, contactDamage: 23, cost: 6, shieldHp: 60 },
  totem: { id: "totem", hp: 130, speed: 0, radius: 22, contactDamage: 0, cost: 10, shieldHp: 0 },
  splitter: { id: "splitter", hp: 46, speed: 118, radius: 19, contactDamage: 10, cost: 3, shieldHp: 0 },
  charger: { id: "charger", hp: 55, speed: 122, radius: 16, contactDamage: 18, cost: 4, shieldHp: 0 },
  hexer: { id: "hexer", hp: 70, speed: 96, radius: 17, contactDamage: 8, cost: 6, shieldHp: 0 },
  mini: { id: "mini", hp: 10, speed: 238, radius: 10, contactDamage: 7, cost: 0, shieldHp: 0 },
  boss: { id: "boss", hp: 2200, speed: 70, radius: 44, contactDamage: 31, cost: 0, shieldHp: 200 },
});
export const ENEMY_IDS = Object.keys(ENEMIES);
