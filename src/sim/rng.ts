// Seeded deterministic PRNG (SFC32). Sim never uses unseeded randomness.
export type RngState = [number, number, number, number];

export function createRngState(seed: number): RngState {
  // SplitMix-style seeding into 4 uint32 words.
  let s = seed >>> 0;
  const next = (): number => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
  return [next(), next(), next(), next()];
}

export class Rng {
  state: RngState;
  constructor(seed: number) { this.state = createRngState(seed); }
  static fromState(state: RngState): Rng { const r = new Rng(0); r.state = [...state]; return r; }
  nextFloat(): number {
    const [a, b, c, d] = this.state;
    const t = (((a + b) | 0) + d) | 0;
    const nd = (d + 1) | 0;
    const na = b ^ (b >>> 9);
    const nb = (c + ((c << 3) | 0)) | 0;
    const nc = (((c << 21) | (c >>> 11)) + t) | 0;
    this.state = [na >>> 0, nb >>> 0, nc >>> 0, nd >>> 0];
    return (t >>> 0) / 4294967296;
  }
  nextInt(maxExclusive: number): number { return Math.floor(this.nextFloat() * maxExclusive); }
  range(min: number, max: number): number { return min + this.nextFloat() * (max - min); }
}
