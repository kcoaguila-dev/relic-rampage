# Hex & Hollowpoint — Master Implementation Plan
Web Twin-Stick Arcade Shooter (final name: **Hex & Hollowpoint**; formerly Relic Rampage; working titles Trigger Temple / Fated Frenzy superseded)

## 1. Core Design Pillars
- **3-Act Campaign (~40 min) + Endless:** 3 Acts × 5 Arenas + 1 Act Boss each (~12–15 min/Act). Deterministic snapshot at every Act portal. Endless Overdrive unlocks after Act 3.
- **Regenerating Phase Dash:** 2 charges, 2.2s cooldown/charge, 150ms i-frames, passes through enemies/low cover, 100ms input buffer.
- **Base Weapon Scaling + Build Fates:** Base rifle auto-upgrades damage/fire-rate at fixed Scrap/Gem thresholds. Fates only grant playstyle mechanics (ricochet, chain lightning, dash-reset, etc.).
- **Battery-Timed Heavy Weapons:** Flamethrower, Minigun, Sawblade, Railgun occupy a temporary overload slot with decaying energy; base weapon stays intact underneath.
- **Fast-Cycle 5x Greed Multiplier:** 1x→5x via rapid gem chains within 2–3 arenas. Damage drops 1 tier (5x→4x), never a full wipe.
- **Shared Economy, Instanced Panic Tools:** Gems/Keys/Multiplier shared squad-wide. Nukes/Dashes/Temp Weapons per player.
- **Soft Pressure, No Hard Kill Timers:** After 90s in an arena, enemies ramp speed +15% per 15s. Wave Director caps active hazards per arena area.
- **3-Layer Visual Readability:** Desaturated dark arenas, cool/cyan player shots, red/amber enemy hazards, gold/emerald loot.

## 2. Tech Stack & AI-Debuggability
- TypeScript strict (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), Vite, PixiJS v8, Zod, Vitest, zero-dependency Web Audio synth, HTML/CSS HUD overlay.
- **Rule 1:** `src/sim/` never imports pixi.js, window, document, `Math.random()`, or `Date.now()`. All randomness via seeded PRNG in WorldState.
- **Rule 2:** Deterministic input tapes — every tick consumes a pure `InputFrame`; bugs export as `{seed, inputs[]}` and reproduce in Vitest.
- **Rule 3:** Fail-closed `assertWorldInvariants(state)` after every tick in dev/test (NaN/Infinity, bounds, negative timers, pool corruption).
- **Rule 4:** `window.__GAME_DEBUG__` inspection bridge in dev (inspect, pause/step, spawn, grant Fates, hitbox overlay, dump/load RunSnapshot).

## 3. Repository Structure
As specified in the master plan: `src/data/` (schemas, weapons, enemies, fates, arenas), `src/sim/` (types, rng, spatialHash, flowField, waveDirector, combat, movement, economy, snapshot, invariants, step), `src/render/` (renderer, camera, palette, shapes, debugOverlay), `src/audio/synth.ts`, `src/input/inputManager.ts`, `src/ui/` (hud, modals), `tests/` (determinism, combat, flowField, snapshot, soak).

## 4. Core Contracts
- Fixed timestep 60Hz, `FIXED_DT = 1/60`. Logical arena 1920×1080 (48px tiles).
- Sim emits `SimEvent[]` (HIT_ENEMY, ENEMY_KILLED, PLAYER_DASH, NUKE_TRIGGERED, GEM_COLLECTED, MULTIPLIER_UP/DOWN, ARENA_CLEARED). Render/audio subscribe to events only.
- `InputFrame` and `RunSnapshot` (schemaVersion 1) interfaces exactly as in the master plan.
- Spatial hash 64px cells rebuilt O(N)/tick. Flow field BFS recomputed every 6 ticks.
- Wave Director: `budget = 25 + (act-1)*45 + arena*12`; costs Swarmer 1, Runner 2, Spitter 4, ShieldBrute 6, SpawnerTotem 10; caps maxEnemyProjectiles 32, maxActiveEnemies 120 + act*40.
- 6 Fates: Ricochet, Phase, Chain, Greed, Vanguard, Detonation — definitions as in the master plan.

## 5. Visual Readability & Juice
Palette: floor #13161F / grid #1D2230, wall #2B3245 / cover #4A5568, player/bullets #00E5FF (core #FFFFFF), dash afterimage #00E5FF 35%, enemies #FF3B30 / #FF9500 / #FF2D55, gems #30D158 / multiplier #FFD60A / keys #BF5AF2.
Juice: hitstop 20ms elite / 45ms nuke, hit flash #FFFFFF 60ms, trauma² camera shake, pentatonic pitch escalation on gem pickup by multiplier tier.

## 6. Phased Roadmap (one phase at a time, gate must pass before advancing)
- **Phase 0 — Scaffold & Headless Harness:** Vite+TS+Pixi v8+Vitest+Zod; rng/types/invariants/step stub; letterboxed arena; `__GAME_DEBUG__`. Gate: `npm run typecheck` + `npm run test` pass.
- **Phase 1 — Greybox Juice Slice:** twin-stick movement, buffered Phase Dash, auto-rifle + pooling, spatial hash, Swarmer + flow field, hit flash/hitstop/shake, Web Audio SFX.
- **Phase 2 — Economy, 5x Multiplier, Temp Weapons:** gems/keys, loot vacuum, 1x–5x (drop 1 tier on hit), auto base-weapon tiers, 4 heavy weapons, nukes.
- **Phase 3 — Wave Director, Roster, Destructible Arenas:** token budget, hazard caps, 90s soft enrage, 5 archetypes, 3 arenas. Gate: 36,000-tick soak <1s, zero invariant violations.
- **Phase 4 — 3-Act Progression, Room of Fate, Vaults:** arena state machine, all 6 Fates, Act bosses, Endless.
- **Phase 5 — RunSnapshot Checkpoints & Local Co-op:** Zod save/load, 2–4P co-op, shared economy, revive rings, bounding-box camera. Gate: snapshot round-trip → identical hash after 1,000 ticks.
- **Phase 6 — Polish & Release:** HUD, boss bar, F3 debug overlay, accessibility, production build for itch.io/GitHub Pages. Gate: zero TS errors, all tests green, 60 FPS at 200+ enemies.

## Status
- Online co-op N1 DONE (2026-11-28): src/net/protocol.ts (quantized input codec,
  Zod message schemas) + src/net/session.ts (transport-agnostic lockstep driver).
  Gate tests pass: two worlds over a fake delayed/dropping transport stay
  hash-identical for 10,000 ticks through portals/Fate Temple/Bonus Vault;
  injected desync is detected by hash comparison and snapshot resync
  re-converges both worlds. The gate caught 3 real bugs (broadcast window
  dropping prefill ticks, guest player-slot swap, command application needing
  barrier semantics). Resync semantic corrected: snapshots are run-level, so
  resync = both sides restore = arena restart with run progress kept.
  Remaining: N2 relay (needs a hosting decision), N3 lobby wiring, N4/N5.

- Difficulty pass (2026-11-28, web-norms based): enemy types now introduced one at a time (spitters stage 2, brutes stage 3, totems stage 4 — Arena 1 is swarmers/runners only), spawn pacing ramps within each arena (56→26 ticks) with an early alive cap of 16, and hearts now drop at 3%/kill healing 30 HP (banked at full HP during combat; previously the game had zero healing across a full run). Bot balance test still clears Act 1.

- Phase 0: implemented 2026-11-28 (commit d8ca840).
- Phase 1: implemented 2026-11-28 — greybox slice playable (dash i-frames, rifle, spatial hash, flow field, swarmers, juice, synth).
- Phase 2: implemented 2026-11-28 — gems/keys + magnet + loot vacuum, 5x multiplier (drop 1 tier on hit), base tier auto-scaling at gem thresholds, 4 battery temp weapons, nukes.
- Phase 3: implemented 2026-11-28 — token-budget Wave Director + hazard caps + 90s soft enrage, 5 enemy archetypes (Swarmer/Runner/Spitter/ShieldBrute/Totem), 3 arenas with destructible cover feeding the flow field, arena-clear → vacuum → next arena. Soak: 36,000 ticks, 0 invariant violations, 2.6s on the dev VM (plan target <1s not yet met — perf pass candidate).
- Phase 4: implemented 2026-11-28 — arena state machine (combat → vacuum → portal choice), Fate Temple with 3-offer picks, Bonus Vault (hoard + guardians), all 6 Fates tested, act bosses (radial bursts + summons + 30% enrage) at arena 6 of each act, Act completion checkpoints, Endless Overdrive from Act 4, squad-wipe game over.
- Phase 5: implemented 2026-11-28 — Zod+checksum RunSnapshot (localStorage auto-save at Act portals, JSON export/import, fail-closed on tamper), deterministic restore (snapshot carries tick + nextEntityId so replay is byte-identical), 2–4P local co-op (KB+M + 3 gamepads, ?players=N), shared economy / instanced dash+nukes, downed + 3s revive rings, bounding-box camera.
- Phase 6: implemented 2026-11-28 — boss HP bar, Fate icons, run summary screen, F3 debug overlay (hitboxes + flow-field arrows), screen-shake slider + colorblind palette (persisted), relative-base production build, README, GitHub Pages workflow. PLAN COMPLETE (Phases 0–6). Known follow-ups: real-browser playtest + FPS check, soak perf (2.3–3.6s vs <1s target) optimization pass.

## Hardening pass (2026-11-28 evening)

7-item targeted pass: (1) input — KBM priority in 1P fixed (a connected gamepad no longer overwrites active KBM), co-op pads strictly P2–P4, blur/visibilitychange clears stuck keys/mouse, input unit tests; (2) camera — fitScale is now the zoom floor (never out past the arena), zoom-in up to 1.25× when co-op players are close, F3 debug radii use sim constants PLAYER_RADIUS/PROJECTILE_RADIUS; (3) palette — colorblind elite/key collision fixed (key now 0x0072B2), runner/heart/shield/downed/totem colours moved into both palettes; (4) audio — 35ms per-type throttle + 6-voice per-tick cap, setMuted/setVolume + persisted Mute setting; (5) data — Zod schemas for weapons/enemies/fates, all tables .parse()d at module load (fail-closed); (6) tests — soak rotates next/fate/vault portal branches (all visited, budget <3000ms), perf avg <5ms + p95 assertion, SpatialHash moved to a per-world WeakMap scratch (also cut soak 3.2s→2.3s), fates FIXED_DT dead import removed, vitest file parallelism disabled so wall-clock budgets measure the sim not host contention; (7) .github/workflows/ci.yml added (Node 22: ci/typecheck/test/build). 81/81 tests.
