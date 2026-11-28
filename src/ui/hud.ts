import type { WorldState } from "../sim/types.js";
export function renderHud(el: HTMLElement, state: WorldState, fps: number): void {
  const p = state.players[0]; if (!p) return;
  const pips = "●".repeat(p.dashCharges) + "○".repeat(2 - p.dashCharges);
  el.innerHTML = `<b>RELIC RAMPAGE</b> — Phase 1 greybox<br/>` +
    `HP ${Math.max(0, Math.ceil(p.hp))} · Dash ${pips} · Score ${state.shared.score} · x${state.shared.multiplierTier}<br/>` +
    `<span>tick ${state.tick} · fps ${fps} · enemies ${state.enemies.length} · WASD + mouse aim · Click fire · Shift/Space dash · Gamepad supported</span>`;
}
