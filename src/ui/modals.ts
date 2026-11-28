import type { WorldState } from "../sim/types.js";
import { FATES } from "../data/fates.js";
import { fateIconImg, playerKeyFor, spriteImg } from "../render/sprites.js";

export function runSummaryHtml(state: WorldState): string {
  const mins = Math.floor(state.tick / 3600); const secs = Math.floor((state.tick % 3600) / 60);
  return `<p>Reached <b>Act ${state.actIndex}</b>, Arena ${state.arenaIndex + 1} · Survived ${mins}:${secs.toString().padStart(2, "0")}<br/>` +
    `Kills <b>${state.shared.totalKills}</b> · Gems <b>${state.shared.totalGemsCollected}</b> · Score <b>${state.shared.score}</b></p>`;
}

export interface ModalActions {
  choosePortal: (choice: "next" | "fate" | "vault") => void;
  chooseFate: (fate: string) => void;
  continueEndless: () => void;
  endRun: () => void;
  hasCheckpoint?: boolean;
}

/** Renders portal / fate-temple / victory overlays. Returns the phase rendered, so callers can skip redundant DOM writes. */
export function renderModal(el: HTMLElement, state: WorldState, actions: ModalActions): string {
  if (state.gameOver) {
    el.style.display = "flex";
    el.innerHTML = state.campaignWon
      ? `<div class="card"><div style="text-align:center">${spriteImg(playerKeyFor(0), 84)}</div><h2>🏆 RUN COMPLETE</h2>${runSummaryHtml(state)}<p>You cleared the campaign. Refresh to start a new run.${actions.hasCheckpoint ? " Or use Continue (bottom-right) to resume from your last Act checkpoint." : ""}</p></div>`
      : `<div class="card"><div style="text-align:center">${spriteImg(playerKeyFor(0), 84)}</div><h2>💀 RUN OVER</h2>${runSummaryHtml(state)}<p>Refresh to start a new run.${actions.hasCheckpoint ? " Or use Continue (bottom-right) to resume from your last Act checkpoint." : ""}</p></div>`;
    return "gameover";
  }
  if (state.phase === "victory") {
    el.style.display = "flex";
    el.innerHTML = `<div class="card"><div style="text-align:center">${spriteImg(playerKeyFor(0), 84)}</div><h2>🏆 CAMPAIGN COMPLETE!</h2>
      <p>You beat the Act 3 boss and cleared Hex & Hollowpoint.</p>${runSummaryHtml(state)}
      <button data-action="endless">♾ Enter Endless Overdrive (Act 4+)</button>
      <button data-action="end">🏁 End Run</button></div>`;
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      if (b.getAttribute("data-action") === "endless") actions.continueEndless();
      else actions.endRun();
    }));
    return "victory";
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
    const buttons = state.fateOffers.map((f) => `<button data-fate="${f}"><b>${fateIconImg(f, 28)} ${FATES[f].icon} ${FATES[f].name}</b><br/><small>${FATES[f].description}</small></button>`).join("");
    el.innerHTML = `<div class="card"><h2>Room of Fate</h2>${buttons}</div>`;
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => actions.chooseFate(b.getAttribute("data-fate") ?? "")));
    return "fate_temple";
  }
  el.style.display = "none"; el.innerHTML = "";
  return state.phase;
}
