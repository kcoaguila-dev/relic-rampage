import type { WorldState } from "../sim/types.js";
import { FATES } from "../data/fates.js";
import { ARENAS_PER_ACT, PORTAL_COSTS } from "../sim/progression.js";
import { FATE_IDS } from "../data/fates.js";
import { fateIconImg, playerKeyFor, spriteImg } from "../render/sprites.js";
import { fmtScore, peakMultiplierOf } from "./hud.js";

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
  /** Game-over screen buttons (mockup): retry from the act checkpoint, or a fresh run. */
  retryCheckpoint?: () => void;
  newRun?: () => void;
}

function runEndHtml(state: WorldState, actions: ModalActions): string {
  const p = state.players[0];
  const won = state.campaignWon;
  const sign = won ? `🏆 CLEARED` : `DEFEATED`;
  const fates = p && p.fates.length ? `<div style="margin-top:4px">${p.fates.map((f) => fateIconImg(f, 24)).join(" ")}</div>` : "";
  const retry = !won && actions.hasCheckpoint && actions.retryCheckpoint
    ? `<button data-action="retry" class="primary">↻ RETRY ACT ${state.actIndex}</button>` : "";
  const fresh = actions.newRun ? `<button data-action="newrun">▶ NEW RUN</button>` : "";
  const fallback = !retry && !fresh ? `<p>Refresh to start a new run.${actions.hasCheckpoint ? " Or use Continue (bottom-right) to resume from your last Act checkpoint." : ""}</p>` : "";
  const mins = Math.floor(state.tick / 3600); const secs = Math.floor((state.tick % 3600) / 60);
  return `<div class="card wide">` +
    `<div class="sign">${sign}<br/><span style="font-size:12px;letter-spacing:.18em">ACT ${state.actIndex} – ARENA ${state.arenaIndex + 1}/${ARENAS_PER_ACT}</span></div>` +
    `<h2>${won ? "🏆 RUN COMPLETE" : "RUN ENDED"}</h2>` +
    `<div class="runend"><div class="runend-portrait">${spriteImg(playerKeyFor(0), 96)}</div>` +
    `<div class="runend-stats">` +
    `<div><span class="lbl">SCORE:</span> ${fmtScore(state.shared.score)}</div>` +
    `<div><span class="lbl">PEAK MULT:</span> ${peakMultiplierOf(state)}x</div>` +
    `<div><span class="lbl">KILLS:</span> ${state.shared.totalKills}</div>` +
    fates +
    `<div style="font-size:11.5px;font-weight:500;opacity:.75">Survived ${mins}:${secs.toString().padStart(2, "0")} · Gems collected ${state.shared.totalGemsCollected}</div>` +
    `</div></div>` +
    (retry || fresh ? `<div class="runend-btns">${retry}${fresh}</div>` : fallback) +
    `</div>`;
}

/** Renders portal / fate-temple / victory overlays. Returns the phase rendered, so callers can skip redundant DOM writes. */
export function renderModal(el: HTMLElement, state: WorldState, actions: ModalActions): string {
  if (state.gameOver) {
    el.style.display = "flex";
    el.innerHTML = runEndHtml(state, actions);
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      const a = b.getAttribute("data-action");
      if (a === "retry") actions.retryCheckpoint?.();
      else if (a === "newrun") actions.newRun?.();
    }));
    return "gameover";
  }
  if (state.phase === "victory") {
    el.style.display = "flex";
    const p = state.players[0];
    const mins = Math.floor(state.tick / 3600); const secs = Math.floor((state.tick % 3600) / 60);
    const fateSlots = FATE_IDS.map((id) => p && p.fates.includes(id)
      ? fateIconImg(id, 24)
      : `<span style="opacity:.28;filter:grayscale(1)">${fateIconImg(id, 24)}</span>`).join(" ");
    el.innerHTML = `<div class="card wide"><div class="sign">ACT ${state.actIndex} CLEARED — VICTORY!</div>` +
      `<div class="runend"><div class="runend-portrait">${spriteImg(playerKeyFor(0), 96)}</div>` +
      `<div class="runend-stats">` +
      `<div><span class="lbl">FINAL SCORE:</span> ${fmtScore(state.shared.score)}</div>` +
      `<div><span class="lbl">TIME:</span> ${mins}:${secs.toString().padStart(2, "0")}</div>` +
      `<div><span class="lbl">FATES:</span> ${p ? p.fates.length : 0}/6 &nbsp;${fateSlots}</div>` +
      `<div style="font-size:11.5px;font-weight:500;opacity:.75">Kills ${state.shared.totalKills} · Gems collected ${state.shared.totalGemsCollected}</div>` +
      `</div></div>` +
      `<div class="runend-btns"><button data-action="endless" class="primary-cyan"><span class="fate-num">1</span> ♾ ENDLESS OVERDRIVE</button>` +
      `<button data-action="end"><span class="fate-num">2</span> 🏁 END RUN</button></div></div>`;
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      if (b.getAttribute("data-action") === "endless") actions.continueEndless();
      else actions.endRun();
    }));
    return "victory";
  }
  if (state.phase === "portal_choice") {
    el.style.display = "flex";
    const keys = state.shared.keys;
    const card = (choice: "next" | "fate" | "vault", art: string, name: string, sub: string, idx: number): string => {
      const cost = PORTAL_COSTS[choice];
      const afford = keys >= cost;
      const tag = cost === 0 ? "FREE" : `${cost} KEY${cost > 1 ? "S" : ""}`;
      return `<button class="portal-card${afford ? "" : " cant-afford"}" data-choice="${choice}">` +
        `<span class="cost-tag">${tag}</span>` +
        `<span class="portal-art">${art}</span>` +
        `<span class="fate-name">${name}</span>` +
        `<span class="fate-short">${sub}</span>` +
        (afford ? "" : `<span class="fate-long">🔑 you have ${keys} — not enough</span>`) +
        `<span class="fate-num">[${idx}]</span></button>`;
    };
    el.innerHTML = `<div class="card wide"><div class="sign">ARENA CLEARED — CHOOSE PORTAL</div><div class="fate-grid">` +
      card("next", "🌀", "NEXT ARENA", "ADVANCE WAVE", 1) +
      card("fate", "🔮", "FATE TEMPLE", "CLAIM 1 OF 3 FATES", 2) +
      card("vault", "💰", "BONUS VAULT", "HEAVY WEAPON + GEMS", 3) +
      `</div></div>`;
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => actions.choosePortal(b.getAttribute("data-choice") as "next")));
    return "portal_choice";
  }
  if (state.phase === "fate_temple") {
    el.style.display = "flex";
    const cards = state.fateOffers.map((f, i) => {
      const def = FATES[f];
      return `<button class="fate-card" data-fate="${f}">` +
        `<span class="fate-frame">${fateIconImg(f, 54)}</span>` +
        `<span class="fate-name">${def.name.replace("Fate of ", "").toUpperCase()}</span>` +
        `<span class="fate-short">${def.short}</span>` +
        `<span class="fate-long">${def.description}</span>` +
        `<span class="fate-num">${i + 1}</span></button>`;
    }).join("");
    el.innerHTML = `<div class="card wide"><div class="sign">FATE TEMPLE — CHOOSE ONE</div><div class="fate-grid">${cards}</div></div>`;
    el.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => actions.chooseFate(b.getAttribute("data-fate") ?? "")));
    return "fate_temple";
  }
  el.style.display = "none"; el.innerHTML = "";
  return state.phase;
}
