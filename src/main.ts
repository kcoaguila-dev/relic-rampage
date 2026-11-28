import { createWorld, hashWorld, stepWorld } from "./sim/step.js";
import { toSnapshot } from "./sim/snapshot.js";
import { grantTempWeapon, spawnEnemy } from "./sim/combat.js";
import { triggerLootVacuum } from "./sim/economy.js";
import { chooseFate, choosePortal, loadArena } from "./sim/progression.js";
import { grantFate } from "./sim/fates.js";
import { Rng } from "./sim/rng.js";
import { renderModal } from "./ui/modals.js";
import type { FateId } from "./sim/types.js";
import { FIXED_DT, type SimEvent, type WorldState } from "./sim/types.js";
import { Renderer } from "./render/renderer.js";
import { InputManager } from "./input/inputManager.js";
import { Synth } from "./audio/synth.js";
import { renderHud } from "./ui/hud.js";

const seed = 1337;
let state: WorldState = createWorld(seed, 1);
let paused = false;
const input = new InputManager();
const synth = new Synth();

interface GameDebug {
  getState: () => WorldState; step: (n?: number) => SimEvent[]; pause: () => void; resume: () => void;
  dumpSnapshot: () => ReturnType<typeof toSnapshot>; hash: () => string;
  spawnEnemy: (kind: string, x: number, y: number) => void;
  grantWeapon: (weaponId: string) => boolean;
  triggerVacuum: () => void;
  choosePortal: (choice: "next" | "fate" | "vault") => boolean;
  chooseFate: (fate: string) => boolean;
  grantFate: (fate: string) => boolean;
  loadArena: (act: number, arena: number) => void;
}
declare global { interface Window { __GAME_DEBUG__?: GameDebug } }

async function boot(): Promise<void> {
  const parent = document.getElementById("app"); if (!parent) throw new Error("#app missing");
  const hud = document.getElementById("hud");
  const modal = document.getElementById("modal");
  let lastModalPhase = "";
  const renderer = new Renderer(); await renderer.init(parent);
  input.attach();
  window.__GAME_DEBUG__ = {
    getState: () => state,
    step: (n = 1) => { const all: SimEvent[] = []; for (let i = 0; i < n; i++) all.push(...stepWorld(state, input.poll(state, (x, y) => renderer.screenToWorld(x, y)))); return all; },
    pause: () => { paused = true; }, resume: () => { paused = false; },
    dumpSnapshot: () => toSnapshot(state), hash: () => hashWorld(state),
    spawnEnemy: (kind, x, y) => { spawnEnemy(state, kind || "swarmer", x, y); },
    grantWeapon: (weaponId) => grantTempWeapon(state, 0, weaponId, []),
    triggerVacuum: () => { triggerLootVacuum(state); },
    choosePortal: (choice) => { const rng = Rng.fromState(state.rngState); const ok = choosePortal(state, choice, rng, []); state.rngState = rng.state; return ok; },
    chooseFate: (fate) => { const rng = Rng.fromState(state.rngState); const ok = chooseFate(state, 0, fate as FateId, rng, []); state.rngState = rng.state; return ok; },
    grantFate: (fate) => grantFate(state, 0, fate as FateId, []),
    loadArena: (act, arena) => { state.actIndex = act; state.arenaIndex = arena; state.enemies = []; state.phase = "combat"; const rng = Rng.fromState(state.rngState); loadArena(state, rng, []); state.rngState = rng.state; },
  };
  let acc = 0, last = performance.now(), fps = 0, frames = 0, fpsTimer = 0;
  const loop = (now: number): void => {
    const elapsed = Math.min(0.25, (now - last) / 1000); last = now; frames++; fpsTimer += elapsed;
    if (fpsTimer >= 0.5) { fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
    if (!paused && !renderer.camera.isHitstopped(now)) {
      acc += elapsed;
      while (acc >= FIXED_DT) {
        const events = stepWorld(state, input.poll(state, (x, y) => renderer.screenToWorld(x, y)));
        renderer.handleEvents(events, now);
        // Rifle fire SFX is event-adjacent: poll fire state via projectile spawn is internal; use a light tick sound only on hits/kills/dash.
        synth.handle(events, state.shared.multiplierTier);
        acc -= FIXED_DT;
        if (renderer.camera.isHitstopped(now)) { acc = 0; break; }
      }
    }
    renderer.render(state, elapsed);
    if (hud) renderHud(hud, state, fps);
    if (modal && (state.phase !== lastModalPhase || state.gameOver)) {
      lastModalPhase = renderModal(modal, state, {
        choosePortal: (c) => { window.__GAME_DEBUG__?.choosePortal(c); lastModalPhase = ""; },
        chooseFate: (f) => { window.__GAME_DEBUG__?.chooseFate(f); lastModalPhase = ""; },
      });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
void boot();
