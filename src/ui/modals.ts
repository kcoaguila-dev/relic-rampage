import type { WorldState } from "../sim/types.js";
import { FATES } from "../data/fates.js";

export interface ModalActions { choosePortal: (choice: "next" | "fate" | "vault") => void; chooseFate: (fate: string) => void; }

/** Renders portal / fate-temple overlays. Returns the phase rendered, so callers can skip redundant DOM writes. */
export function renderModal(el: HTMLElement, state: WorldState, actions: ModalActions): string {
  if (state.gameOver) {
    el.style.display = "flex";
    el.innerHTML = `<div class="card"><h2>RUN OVER</h2><p>Score ${state.shared.score} · Kills ${state.shared.totalKills} · Reached Act ${state.actIndex}, Arena ${state.arenaIndex + 1}</p><p>Refresh to start a new run — or use Continue to resume from your last Act checkpoint.</p></div>`;
    return "gameover";
  }
  if (state.phase === "portal_choice") {
    el.style.display = "flex";
    el.innerHTML = `<div class="card"><h2>Arena Cleared — Choose</h2>
      <button data-choice="next">➡ Next Arena</button>
      <button data-choice="fate">🔮 Fate Temple</button>
      <button data-choice="vault">💰 Bonus Vault (needs ${1} key luck — no key required in greybox)</button></div>`;
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => actions.choosePortal(b.getAttribute("data-choice") as "next")));
    return "portal_choice";
  }
  if (state.phase === "fate_temple") {
    el.style.display = "flex";
    const buttons = state.fateOffers.map((f) => `<button data-fate="${f}"><b>${FATES[f].name}</b><br/><small>${FATES[f].description}</small></button>`).join("");
    el.innerHTML = `<div class="card"><h2>Room of Fate</h2>${buttons}</div>`;
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => actions.chooseFate(b.getAttribute("data-fate") ?? "")));
    return "fate_temple";
  }
  el.style.display = "none"; el.innerHTML = "";
  return state.phase;
}
