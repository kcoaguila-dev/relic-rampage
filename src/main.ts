import { createWorld, hashWorld, stepWorld } from "./sim/step.js";
import { toSnapshot } from "./sim/snapshot.js";
import { emptyInputFrame, FIXED_DT, type InputFrame, type WorldState } from "./sim/types.js";
import { Renderer } from "./render/renderer.js";

const seed = 1337;
let state: WorldState = createWorld(seed, 1);
let paused = false;
const keys = new Set<string>();
let mouseX = 960, mouseY = 270;

window.addEventListener("keydown", (e) => keys.add(e.key.toLowerCase()));
window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener("mousemove", (e) => { mouseX = e.clientX; mouseY = e.clientY; });

function currentInput(): InputFrame {
  const frame = emptyInputFrame(state.tick, 1);
  const p = frame.players[0]; if (!p) return frame;
  p.moveX = (keys.has("d") ? 1 : 0) - (keys.has("a") ? 1 : 0);
  p.moveY = (keys.has("s") ? 1 : 0) - (keys.has("w") ? 1 : 0);
  const player = state.players[0];
  if (player) { p.aimX = mouseX - window.innerWidth / 2; p.aimY = mouseY - window.innerHeight / 2; void player; }
  p.fire = false; p.dash = keys.has("shift") || keys.has(" ");
  return frame;
}

interface GameDebug {
  getState: () => WorldState; step: (n?: number) => void; pause: () => void; resume: () => void;
  dumpSnapshot: () => ReturnType<typeof toSnapshot>;
  hash: () => string;
}
declare global { interface Window { __GAME_DEBUG__?: GameDebug } }

async function boot(): Promise<void> {
  const parent = document.getElementById("app"); if (!parent) throw new Error("#app missing");
  const renderer = new Renderer(); await renderer.init(parent);
  const stats = document.getElementById("debug-stats");
  window.__GAME_DEBUG__ = {
    getState: () => state,
    step: (n = 1) => { for (let i = 0; i < n; i++) stepWorld(state, currentInput()); },
    pause: () => { paused = true; }, resume: () => { paused = false; },
    dumpSnapshot: () => toSnapshot(state), hash: () => hashWorld(state),
  };
  let acc = 0, last = performance.now(), fps = 0, frames = 0, fpsTimer = 0;
  const loop = (now: number): void => {
    const elapsed = Math.min(0.25, (now - last) / 1000); last = now; acc += elapsed; frames++; fpsTimer += elapsed;
    if (fpsTimer >= 0.5) { fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
    if (!paused) { while (acc >= FIXED_DT) { stepWorld(state, currentInput()); acc -= FIXED_DT; } }
    renderer.render(state);
    if (stats) stats.textContent = `tick ${state.tick} · fps ${fps} · seed ${seed} · ${paused ? "PAUSED" : "running"}`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
void boot();
