# Hex & Hollowpoint

A fast, deterministic twin-stick arena shooter for the browser. Clear arenas, ride the
score multiplier, spend your gems in the between-arena Relic Shop, and survive the
act bosses. Built phase-by-phase from `PLAN.md`.

## Play

**▶ Play in your browser: https://kcoaguila-dev.github.io/relic-rampage/**
(auto-deployed from `main` on every push; add `?players=2` for local co-op)

- **Move** WASD / arrows · **Aim** mouse · **Fire** hold LMB · **Phase Dash** Shift/Space (2 charges, i-frames)
- **Nuke** Q (when stocked) · **Interact** E
- Gems raise your multiplier (max x5), auto-upgrade your rifle, and are the shop's
  currency; heavy weapons (battery-drained) and nukes drop on kill streaks. Getting
  hit drops the multiplier a tier.
- After each arena the **Relic Shop** opens: 4 slots of team upgrades and permanent
  Fates, Brotato-style rerolls and item locking, or a **Bonus Vault** ticket (guarded
  loot). Arena 8 of each act is a boss. Finishing Act 3 wins the campaign; Endless
  Overdrive follows with a rotating modifier per act.
- **Co-op:** open with `?players=2` (up to 4). P1 keyboard+mouse, P2-P4 gamepads.
  Downed teammates revive by standing in their ring for 3s. Economy is shared.
- **Saves:** checkpoints auto-save at every Act portal (Continue / Export / Import in the
  corner). Saves are checksummed and schema-validated — tampered files are rejected.
- **F3** debug overlay (hitboxes + flow field) · screen-shake slider + colorblind palette in the corner panel.

## Develop

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm run typecheck  # strict TS
npm test           # deterministic sim test suite (Vitest)
npm run build      # production build into dist/ (relative base: works anywhere)
```

## Architecture

- `src/sim/` + `src/data/` — pure deterministic simulation. No DOM, no Pixi, no
  `Math.random`/`Date.now`; all randomness flows through a seeded PRNG in `WorldState`,
  every tick consumes a pure `InputFrame`, and invariants fail closed after every tick.
  Same seed + same inputs ⇒ byte-identical state hash (tested, including save/reload replay).
- `src/render/`, `src/input/`, `src/audio/`, `src/ui/` — presentation only; the sim emits
  `SimEvent[]` and the layers subscribe. `window.__GAME_DEBUG__` exposes the headless harness.

## Deploy

- **GitHub Pages:** the included workflow builds and deploys on every push to `main`
  (enable Pages → "GitHub Actions" in repo settings once).
- **itch.io:** `npm run build`, zip `dist/`, upload as an HTML5 game.
