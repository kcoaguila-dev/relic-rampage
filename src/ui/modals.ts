import type { WorldState } from "../sim/types.js";
import { FATES, synergyNameFor } from "../data/fates.js";
import { ARENAS_PER_ACT } from "../sim/progression.js";
import { fateTargetPlayer, rerollCost, VAULT_PRICE } from "../sim/shop.js";
import { getLastRunEnd, loadRecords } from "./records.js";
import { FATE_IDS } from "../data/fates.js";
import { fateIconImg, playerKeyFor, spriteImg } from "../render/sprites.js";
import { fmtScore } from "./hud.js";

export function runSummaryHtml(state: WorldState): string {
  const mins = Math.floor(state.tick / 3600); const secs = Math.floor((state.tick % 3600) / 60);
  return `<p>Reached <b>Act ${state.actIndex}</b>, Arena ${state.arenaIndex + 1} · Survived ${mins}:${secs.toString().padStart(2, "0")}<br/>` +
    `Kills <b>${state.shared.totalKills}</b> · Gems <b>${state.shared.totalGemsCollected}</b> · Score <b>${state.shared.score}</b></p>`;
}

export interface ModalActions {
  shopBuy: (index: number) => void;
  shopReroll: () => void;
  shopLock: (index: number) => void;
  shopLeave: (dest: "next" | "vault") => void;
  continueEndless: () => void;
  endRun: () => void;
  hasCheckpoint?: boolean;
  /** Game-over screen buttons (mockup): retry from THIS run's act
   *  checkpoint, or a fresh run. retryActIndex is that checkpoint's act —
   *  the button exists only when it is set, and is labeled by it (never
   *  by the act the player died in, and never a stranger run's save). */
  retryCheckpoint?: () => void;
  retryActIndex?: number | undefined;
  newRun?: () => void;
}

function runEndHtml(state: WorldState, actions: ModalActions): string {
  const p = state.players[0];
  const won = state.campaignWon;
  const sign = won ? `🏆 CLEARED` : `DEFEATED`;
  const fates = p && p.fates.length ? `<div style="margin-top:4px">${p.fates.map((f) => fateIconImg(f, 24)).join(" ")}</div>` : "";
  const retry = !won && actions.retryCheckpoint && actions.retryActIndex !== undefined
    ? `<button data-action="retry" class="primary">↻ RETRY ACT ${actions.retryActIndex}</button>` : "";
  const fresh = actions.newRun ? `<button data-action="newrun">▶ NEW RUN</button>` : "";
  const fallback = !retry && !fresh ? `<p>Refresh to start a new run.${actions.hasCheckpoint ? " Or use Continue (bottom-right) to resume from your last Act checkpoint." : ""}</p>` : "";
  const mins = Math.floor(state.tick / 3600); const secs = Math.floor((state.tick % 3600) / 60);
  return `<div class="card wide">` +
    `<div class="sign">${sign}<br/><span style="font-size:12px;letter-spacing:.18em">ACT ${state.actIndex} – ARENA ${state.arenaIndex + 1}/${ARENAS_PER_ACT}</span></div>` +
    `<h2>${won ? "🏆 RUN COMPLETE" : "RUN ENDED"}</h2>` +
    `<div class="runend"><div class="runend-portrait">${spriteImg(playerKeyFor(0), 96)}</div>` +
    `<div class="runend-stats">` +
    `<div><span class="lbl">SCORE:</span> ${fmtScore(state.shared.score)}${getLastRunEnd()?.isBestScore ? ` <span style="color:var(--gold)\">★ NEW BEST</span>` : ``}</div>` +
    `<div><span class="lbl">BEST:</span> ${fmtScore(loadRecords().bestScore)} · 🏆 CLEARS: ${loadRecords().clears}</div>` +
    `` +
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
  if (state.phase === "shop") {
    el.style.display = "flex";
    const gems = state.shared.gems;
    const itemArt = (item: WorldState["shopStock"][number]): { art: string; name: string; short: string; long: string } => {
      if (item.itemId === "fate" && item.fateId) {
        const def = FATES[item.fateId];
        return { art: fateIconImg(item.fateId, 54), name: def.name.toUpperCase(), short: def.short, long: def.description };
      }
      switch (item.itemId) {
        case "damage": return { art: "⚔️", name: "DAMAGE +10%", short: "ALL WEAPONS", long: "Every hero's weapon damage +10%. Stacks with each purchase." };
        case "maxhp": return { art: "❤️", name: "+25 MAX HP", short: "WHOLE PARTY", long: "Every hero gains +25 max HP and heals 25." };
        case "speed": return { art: "👟", name: "SWIFT +8%", short: "MOVE SPEED", long: "Every hero moves 8% faster. Stacks." };
        case "dash": return { art: "💨", name: "PHASE COIL", short: "DASH −15% CD", long: "Dash charges recharge 15% faster. Stacks." };
        case "magnet": return { art: "🧲", name: "GEM MAGNET", short: "+40% RADIUS", long: "Pickup magnet radius +40%. Stacks." };
        case "heal": return { art: "✚", name: "FIELD DRESSING", short: "HEAL 50 HP", long: "Restore 50 HP to every hero, right now." };
        case "shield": return { art: "♥", name: "EXTRA LIFE", short: "+1 LIFE", long: "Every hero gains a Life: cheat death once, reviving at 50% HP. Max 3." };
        case "nuke": return { art: "☢️", name: "NUKE", short: "+1 NUKE", long: "Every hero gains a screen-clearing nuke [Q]." };
        default: return { art: "❔", name: item.itemId.toUpperCase(), short: "", long: "" };
      }
    };
    // Duo synergy badge: a fate offer that completes a pair for the hero who
    // would receive it (the shop's fate target) gets a SYNERGY READY tag.
    const fateTarget = fateTargetPlayer(state);
    const cards = state.shopStock.map((item, i) => {
      const a = itemArt(item);
      const afford = gems >= item.price;
      if (item.sold) {
        return `<div class="portal-card shop-card sold"><span class="cost-tag">SOLD</span><span class="portal-art">${a.art}</span><span class="fate-name">${a.name}</span><span class="fate-short">${a.short}</span></div>`;
      }
      const synergy = item.itemId === "fate" && item.fateId && fateTarget ? synergyNameFor(item.fateId, fateTarget.fates) : null;
      return `<div class="portal-card shop-card${afford ? "" : " cant-afford"}">` +
        `<span class="cost-tag">${afford ? "" : "✗ "}💎 ${item.price}</span>` +
        `<button class="shop-lock" data-lock="${i}" title="Lock: keep this item (and price) for the next shop">${item.locked ? "🔒" : "🔓"}</button>` +
        `<button class="shop-buy" data-buy="${i}"${afford ? "" : " disabled"}><span class="portal-art">${a.art}</span><span class="fate-name">${a.name}</span><span class="fate-short">${a.short}</span><span class="fate-long">${a.long}</span>${synergy ? `<span class="synergy-tag">⚡ SYNERGY READY — ${synergy}</span>` : ""}<span class="fate-num">[${i + 1}]</span></button></div>`;
    }).join("");
    const rc = rerollCost(state);
    const vaultAfford = gems >= VAULT_PRICE;
    el.innerHTML = `<div class="card wide"><div class="sign">🛒 RELIC SHOP — 💎 ${gems} GEMS</div><div class="fate-grid">${cards}</div>` +
      `<div class="runend-btns shop-footer">` +
      `<button data-reroll ${gems < rc ? "disabled" : ""}>🎲 REROLL — 💎 ${rc}</button>` +
      `<button data-leave="vault" ${vaultAfford ? "" : "disabled"}>💰 BONUS VAULT — 💎 ${VAULT_PRICE}</button>` +
      `<button data-leave="next" class="primary">NEXT ARENA ▸</button>` +
      `</div><p class="kbd-hint" style="text-align:center;font-size:11.5px;opacity:.7;margin:6px 0 0">Keys [1-4] buy · [R] reroll · [Enter] next arena · 🔒 locked items keep their price into the next shop</p></div>`;
    el.querySelectorAll("[data-buy]").forEach((b) => b.addEventListener("click", () => actions.shopBuy(Number(b.getAttribute("data-buy")))));
    el.querySelectorAll("[data-lock]").forEach((b) => b.addEventListener("click", () => actions.shopLock(Number(b.getAttribute("data-lock")))));
    el.querySelectorAll("[data-reroll]").forEach((b) => b.addEventListener("click", () => actions.shopReroll()));
    el.querySelectorAll("[data-leave]").forEach((b) => b.addEventListener("click", () => actions.shopLeave(b.getAttribute("data-leave") as "next" | "vault")));
    return "shop";
  }
  el.style.display = "none"; el.innerHTML = "";
  return state.phase;
}
