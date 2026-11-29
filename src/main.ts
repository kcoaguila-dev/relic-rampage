import { createWorld, hashWorld, stepWorld } from "./sim/step.js";
import { toSnapshot } from "./sim/snapshot.js";
import { grantTempWeapon, spawnEnemy } from "./sim/combat.js";
import { triggerLootVacuum } from "./sim/economy.js";
import { BOSS_ARENA_INDEX, completeAct, continueEndless, endRun, layoutIndexFor, loadArena } from "./sim/progression.js";
import { buyShopItem, leaveShop, rerollShop, toggleShopLock } from "./sim/shop.js";
import { endlessModifierFor } from "./sim/waveDirector.js";
import { noteEndlessAct, noteRunEnd } from "./ui/records.js";
import { arenaFlavorFor, arenaName, FLAVOR_LABELS } from "./data/arenas.js";
import { grantFate } from "./sim/fates.js";
import { Rng } from "./sim/rng.js";
import { renderModal } from "./ui/modals.js";
import { restoreFromSnapshot } from "./sim/progression.js";
import { clearCheckpoint, exportCheckpoint, importCheckpointFile, loadCheckpoint, saveCheckpoint } from "./ui/saveGame.js";
import { applyPalette } from "./render/palette.js";
import type { FateId } from "./sim/types.js";
import { FIXED_DT, type SimEvent, type WorldState } from "./sim/types.js";
import { Renderer } from "./render/renderer.js";
import { InputManager } from "./input/inputManager.js";
import { OnlineController } from "./net/online.js";
import { isOnlineLaunch, onlineParamsFromSearch } from "./net/config.js";
import { newRoomCode } from "./net/signaling.js";
import { Synth } from "./audio/synth.js";
import { Bgm, bgmModeFor } from "./audio/bgm.js";
import { renderHud } from "./ui/hud.js";
import { HEROES, heroCardsHtml, recordsLineHtml } from "./ui/title.js";
import { SPRITE_PATHS, playerKeyFor, setHeroOrder, spriteSource } from "./render/sprites.js";

const seed = 1337;
const playerCount = Math.min(4, Math.max(1, Number(new URLSearchParams(window.location.search).get("players") ?? "1") || 1));
let state: WorldState = createWorld(seed, playerCount, HEROES.slice(0, playerCount).map((h) => h.fate));
let paused = false;
const input = new InputManager();
const synth = new Synth();
const bgm = new Bgm(synth);
// BGM starts on the first user gesture (browser autoplay policy); start()
// is idempotent, and the sequencer itself stays silent while muted/paused.
window.addEventListener("pointerdown", () => bgm.start());
window.addEventListener("keydown", () => bgm.start());

interface GameDebug {
  getState: () => WorldState; step: (n?: number) => SimEvent[]; pause: () => void; resume: () => void;
  dumpSnapshot: () => ReturnType<typeof toSnapshot>; hash: () => string;
  spawnEnemy: (kind: string, x: number, y: number) => void;
  grantWeapon: (weaponId: string) => boolean;
  triggerVacuum: () => void;
  shopBuy: (index: number) => boolean;
  shopReroll: () => boolean;
  shopLock: (index: number) => boolean;
  shopLeave: (dest: "next" | "vault") => boolean;
  forceCompleteAct: () => void;
  continueEndless: () => boolean;
  grantFate: (fate: string) => boolean;
  loadArena: (act: number, arena: number) => void;
  restoreCheckpoint: () => boolean;
  enableTouchMode: () => void;
  playerCount: number;
}
declare global { interface Window { __GAME_DEBUG__?: GameDebug } }

function bootStage(stage: string): void { (window as unknown as { __BOOT_STAGE__?: string }).__BOOT_STAGE__ = stage; }
bootStage("module");
async function boot(): Promise<void> {
  bootStage("boot");
  const parent = document.getElementById("app"); if (!parent) throw new Error("#app missing");
  const hud = document.getElementById("hud");
  const renderer = new Renderer(); bootStage("renderer-init"); await renderer.init(parent); bootStage("renderer-ready");
  const modal = document.getElementById("modal");
  let lastModalPhase = "";
  let recordedState: WorldState | null = null;
  let endlessActTracked = 3;
  // Settings: screen-shake slider + colorblind palette, persisted; F3 toggles the debug overlay
  const settingsKey = "relic-rampage.settings.v1";
  const settings = (() => { try { return JSON.parse(localStorage.getItem(settingsKey) ?? "{}") as { shake?: number; colorblind?: boolean; muted?: boolean; assist?: boolean }; } catch { return {}; } })();
  const shakeInput = document.getElementById("set-shake") as HTMLInputElement | null;
  const cbInput = document.getElementById("set-colorblind") as HTMLInputElement | null;
  const assistInput = document.getElementById("set-assist") as HTMLInputElement | null;
  // Mute lives on the HUD pill only (the pause card no longer duplicates
  // it as a checkbox); this boolean is the single source of truth.
  let mutedSetting = settings.muted ?? false;
  // Auto-Aim assist: undefined = automatic (InputManager falls back to the
  // device default — on for touch, off for twin-stick desktop/gamepad).
  let assistSetting: boolean | undefined = settings.assist;
  const applySettings = (): void => {
    const shake = Math.min(100, Math.max(0, Number(shakeInput?.value ?? settings.shake ?? 100)));
    renderer.camera.shakeScale = shake / 100;
    applyPalette(cbInput?.checked ?? settings.colorblind ? "colorblind" : "default");
    synth.setMuted(mutedSetting);
    try { localStorage.setItem(settingsKey, JSON.stringify({ shake, colorblind: cbInput?.checked ?? false, muted: mutedSetting, assist: assistSetting })); } catch { /* noop */ }
  };
  if (shakeInput) shakeInput.value = String(settings.shake ?? 100);
  if (cbInput) cbInput.checked = settings.colorblind ?? false;
  if (typeof settings.assist === "boolean") input.assistOverride = settings.assist;
  if (assistInput) assistInput.checked = settings.assist ?? (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
  shakeInput?.addEventListener("input", applySettings);
  cbInput?.addEventListener("change", applySettings);
  assistInput?.addEventListener("change", () => { assistSetting = assistInput.checked; input.assistOverride = assistInput.checked; applySettings(); });
  applySettings();
  window.addEventListener("keydown", (e) => { if (e.key === "F3") { e.preventDefault(); renderer.debugOverlay = !renderer.debugOverlay; } });
  // Pause overlay (Esc / P): freezes the loop and shows the chibi pause card.
  // While the title screen is open the pause card stays hidden (titleOpen is
  // declared here, driven by the title wiring further down).
  let titleOpen = true;
  document.body.classList.add("title-open"); // hides the game chrome behind the title (CSS)
  const pauseEl = document.getElementById("pause");
  const pauseHero = document.getElementById("pause-hero") as HTMLImageElement | null;
  const setPaused = (v: boolean): void => {
    paused = v;
    if (pauseEl) pauseEl.style.display = v && !titleOpen ? "flex" : "none";
    if (v && pauseHero) pauseHero.src = spriteSource(SPRITE_PATHS[playerKeyFor(0)]);
  };
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === "Escape" || e.code === "KeyP") { e.preventDefault(); setPaused(!paused); }
  });
  document.getElementById("btn-resume")?.addEventListener("click", () => setPaused(false));
  // Compact syspill under the top-right HUD panel (bug fix 4): Pause + Mute
  // stay reachable during play; the full settings moved into the pause card.
  document.getElementById("btn-pause-pill")?.addEventListener("click", () => setPaused(true));
  const mutePill = document.getElementById("btn-mute-pill");
  const syncMutePill = (): void => { if (mutePill) mutePill.textContent = mutedSetting ? "🔇" : "🔊"; };
  mutePill?.addEventListener("click", () => { mutedSetting = !mutedSetting; applySettings(); syncMutePill(); });
  syncMutePill();
  // Combat chrome cleanup (bug fix 4): the Online Co-op box (bottom-left)
  // and the Checkpoint/Save bar (bottom-right) hide during active combat
  // and come back for portal/temple/victory phases — and stay up in the
  // online lobby, where the room controls are the whole point.
  const onlineBarEl = document.getElementById("onlinebar");
  const saveBarEl = document.getElementById("savebar");
  let lastChromeHidden: boolean | null = null;
  // Juice (iteration A): hurt vignette + arena intro banner elements/state.
  const vignetteEl = document.getElementById("vignette");
  const bannerEl = document.getElementById("banner");
  const bannerMain = document.getElementById("banner-main");
  const bannerSub = document.getElementById("banner-sub");
  let hurtFlash = 0;
  let lastArenaKey = "";
  let bannerShownAt = -1;
  // Save bar wiring
  const btnContinue = document.getElementById("btn-continue") as HTMLButtonElement | null;
  const btnExport = document.getElementById("btn-export") as HTMLButtonElement | null;
  const fileImport = document.getElementById("file-import") as HTMLInputElement | null;
  const existing = loadCheckpoint();
  if (btnContinue && existing) { btnContinue.style.display = "block"; btnContinue.textContent = `▶ Continue Act ${existing.actIndex} checkpoint`; }
  btnContinue?.addEventListener("click", () => { if (window.__GAME_DEBUG__?.restoreCheckpoint()) btnContinue.style.display = "none"; });
  btnExport?.addEventListener("click", () => { const snap = state.lastSnapshot ?? loadCheckpoint(); if (snap) exportCheckpoint(snap); });
  fileImport?.addEventListener("change", () => {
    const file = fileImport.files?.[0]; if (!file) return;
    void importCheckpointFile(file).then((snap) => { saveCheckpoint(snap); state = restoreFromSnapshot(snap); }).catch(() => { window.alert("That save file is invalid or tampered — it was rejected."); });
  });

  input.attach();
  // Online co-op (N3): lobby bar + controller. When no controller exists the
  // game is exactly the local game it always was.
  const onlineParams = onlineParamsFromSearch(window.location.search);
  let online: OnlineController | null = null;
  const onlineStatus = document.getElementById("online-status");
  const btnStartOnline = document.getElementById("btn-start-online") as HTMLButtonElement | null;
  const shareDiv = document.getElementById("online-share");
  const relayInput = document.getElementById("input-relay") as HTMLInputElement | null;
  const codeInput = document.getElementById("input-room-code") as HTMLInputElement | null;
  if (relayInput) relayInput.value = onlineParams.relay ?? (() => { try { return localStorage.getItem("relic-rampage.relay") ?? ""; } catch { return ""; } })();
  if (codeInput && onlineParams.room) codeInput.value = onlineParams.room;
  const setOnlineStatus = (text: string): void => { if (onlineStatus) onlineStatus.textContent = text; };
  const connectOnline = (code: string, relay: string): void => {
    online?.leave();
    try { localStorage.setItem("relic-rampage.relay", relay); } catch { /* noop */ }
    online = new OnlineController(relay, code, {
      onPhase: (_phase, detail) => {
        setOnlineStatus(detail);
        if (btnStartOnline) btnStartOnline.style.display = online && online.isHost && !online.session ? "inline-block" : "none";
      },
    });
    if (shareDiv) {
      shareDiv.style.display = "block";
      shareDiv.textContent = `Share: ${window.location.origin}${window.location.pathname}?room=${code}&relay=${encodeURIComponent(relay)}`;
    }
    const savebar = document.getElementById("savebar");
    if (savebar) savebar.style.display = "none";
  };
  document.getElementById("btn-create-room")?.addEventListener("click", () => {
    const relay = relayInput?.value.trim() ?? "";
    if (!relay) { setOnlineStatus("paste your relay URL first (relay/README.md)"); return; }
    connectOnline(newRoomCode(), relay);
  });
  document.getElementById("btn-join-room")?.addEventListener("click", () => {
    const relay = relayInput?.value.trim() ?? "";
    const code = (codeInput?.value ?? "").trim().toUpperCase();
    if (!relay) { setOnlineStatus("paste your relay URL first (relay/README.md)"); return; }
    if (!/^[A-Z0-9]{4,8}$/.test(code)) { setOnlineStatus("enter the room code from your partner"); return; }
    connectOnline(code, relay);
  });
  btnStartOnline?.addEventListener("click", () => { online?.start(); });
  if (isOnlineLaunch(onlineParams) && onlineParams.room && onlineParams.relay) connectOnline(onlineParams.room, onlineParams.relay);
  // Title screen / hero select: the world waits behind it (paused). Picking a
  // hero reseats the co-op order (pick first, the rest in default order);
  // Solo / Co-op start a fresh world at that player count; Online hands over
  // to the lobby bar exactly as the pre-title boot did.
  const titleEl = document.getElementById("title");
  const cardsEl = document.getElementById("title-cards");
  let selectedHero = 0;
  let coopCount = 2;
  setPaused(true);
  const renderCards = (): void => {
    if (cardsEl) cardsEl.innerHTML = heroCardsHtml(selectedHero);
    const recEl = document.getElementById("title-records");
    if (recEl) recEl.innerHTML = recordsLineHtml();
  };
  renderCards();
  cardsEl?.addEventListener("click", (e) => {
    const card = (e.target as HTMLElement).closest("[data-hero]");
    if (card) { selectedHero = Number(card.getAttribute("data-hero")); renderCards(); }
  });
  const heroOrderIdx = (): number[] => [selectedHero, ...HEROES.map((_, i) => i).filter((i) => i !== selectedHero)];
  const applyHeroPick = (): void => { setHeroOrder(heroOrderIdx()); };
  /** Starting Fates for a run of `count` players, in seat order (the picked
   *  hero leads, the rest follow in default order — same order as the
   *  sprites). Shared by Solo/Co-op starts and the game-over NEW RUN. */
  const startingFatesFor = (count: number) => heroOrderIdx().slice(0, count).map((i) => HEROES[i]?.fate);
  const closeTitle = (): void => { titleOpen = false; document.body.classList.remove("title-open"); if (titleEl) titleEl.style.display = "none"; };
  const startRun = (count: number): void => {
    if (online) { online.leave(); online = null; const sb = document.getElementById("savebar"); if (sb) sb.style.display = ""; }
    applyHeroPick();
    state = createWorld(seed, count, startingFatesFor(count));
    closeTitle();
    setPaused(false);
  };
  document.getElementById("btn-solo")?.addEventListener("click", () => startRun(1));
  document.getElementById("btn-coop")?.addEventListener("click", () => startRun(coopCount));
  document.getElementById("coop-count")?.addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement).closest("[data-count]");
    if (!chip) return;
    coopCount = Number(chip.getAttribute("data-count"));
    document.querySelectorAll("#coop-count .chip").forEach((c) => c.classList.toggle("selected", c === chip));
  });
  document.getElementById("btn-online-title")?.addEventListener("click", () => { applyHeroPick(); closeTitle(); setPaused(false); });
  const btnContinueTitle = document.getElementById("btn-continue-title") as HTMLButtonElement | null;
  if (btnContinueTitle && existing) { btnContinueTitle.style.display = "block"; btnContinueTitle.textContent = `▶ CONTINUE — ACT ${existing.actIndex} CHECKPOINT`; }
  btnContinueTitle?.addEventListener("click", () => {
    const snap = loadCheckpoint(); if (!snap) return;
    applyHeroPick();
    state = restoreFromSnapshot(snap);
    closeTitle();
    setPaused(false);
  });
  // Pause-card run actions: Restart re-runs startRun with the current
  // party size (fresh world, same hero order); Quit returns to the title
  // (leaving any online session first, mirroring startRun).
  document.getElementById("btn-restart")?.addEventListener("click", () => startRun(state.players.length));
  document.getElementById("btn-quit-title")?.addEventListener("click", () => {
    if (online) { online.leave(); online = null; const sb = document.getElementById("savebar"); if (sb) sb.style.display = ""; }
    titleOpen = true;
    document.body.classList.add("title-open");
    if (titleEl) titleEl.style.display = "flex";
    renderCards();
    setPaused(false);
  });
  const pauseControls = document.getElementById("pause-controls");
  document.getElementById("btn-controls")?.addEventListener("click", () => { if (pauseControls) pauseControls.style.display = pauseControls.style.display === "none" ? "block" : "none"; });
  window.addEventListener("keydown", (e) => {
    if (!titleOpen) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === "KeyA" || e.key === "ArrowLeft") { selectedHero = (selectedHero + HEROES.length - 1) % HEROES.length; renderCards(); }
    else if (e.code === "KeyD" || e.key === "ArrowRight") { selectedHero = (selectedHero + 1) % HEROES.length; renderCards(); }
    else if (e.code === "Space" || e.key === "Enter") { e.preventDefault(); startRun(1); }
  });
  // Phone controls wiring: show the touch layer on first touch, wire DASH/NUKE buttons.
  const touchUi = document.getElementById("touch-ui");
  const stickBase = document.getElementById("stick-base");
  const stickKnob = document.getElementById("stick-knob");
  const wireBtn = (id: string, fn: () => void): void => {
    const b = document.getElementById(id);
    b?.addEventListener("pointerdown", (e) => { e.preventDefault(); fn(); });
  };
  wireBtn("btn-dash", () => input.queueDash());
  wireBtn("btn-nuke", () => input.queueNuke());
  // Landscape is THE phone form factor for this game (Kazuo's call: coerce,
  // don't suggest). On a touch device in portrait, a full-screen rotate
  // gate blocks play — no portrait fallback — and engaging it mid-run
  // pauses the sim first, so nobody dies staring at the gate. Rotating to
  // landscape dismisses the gate; the pause card stays up for a deliberate
  // Resume tap. Desktop (fine pointer, or wide windows) never sees it.
  const rotateEl = document.getElementById("rotate-hint");
  let rotateGateActive = false;
  const syncRotate = (): void => {
    if (!rotateEl) return;
    const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const touch = input.touchMode || coarse;
    document.body.classList.toggle("touch-device", touch);
    const want = touch && window.innerWidth < window.innerHeight && window.innerWidth < 700;
    const disp = want ? "flex" : "none";
    if (rotateEl.style.display !== disp) rotateEl.style.display = disp;
    if (want && !rotateGateActive) {
      rotateGateActive = true;
      if (!titleOpen && !paused && (state.phase === "combat" || state.phase === "loot_vacuum")) setPaused(true);
    }
    if (!want) rotateGateActive = false;
  };
  window.addEventListener("resize", syncRotate);
  const syncTouchUi = (): void => {
    if (!touchUi) return;
    const want = input.touchMode ? "block" : "none";
    if (touchUi.style.display !== want) touchUi.style.display = want;
    if (stickBase && stickKnob) {
      if (input.stickOrigin && input.stickCurrent) {
        stickBase.style.display = "block";
        stickBase.style.left = `${input.stickOrigin.x}px`; stickBase.style.top = `${input.stickOrigin.y}px`;
        const dx = Math.max(-52, Math.min(52, input.stickCurrent.x - input.stickOrigin.x));
        const dy = Math.max(-52, Math.min(52, input.stickCurrent.y - input.stickOrigin.y));
        stickKnob.style.left = `${58 + dx}px`; stickKnob.style.top = `${58 + dy}px`;
      } else stickBase.style.display = "none";
    }
  };
  window.__GAME_DEBUG__ = {
    getState: () => state,
    step: (n = 1) => { const all: SimEvent[] = []; for (let i = 0; i < n; i++) all.push(...stepWorld(state, input.poll(state, (x, y) => renderer.screenToWorld(x, y)))); return all; },
    pause: () => { setPaused(true); }, resume: () => { setPaused(false); },
    dumpSnapshot: () => toSnapshot(state), hash: () => hashWorld(state),
    spawnEnemy: (kind, x, y) => { spawnEnemy(state, kind || "swarmer", x, y); },
    grantWeapon: (weaponId) => grantTempWeapon(state, 0, weaponId, []),
    triggerVacuum: () => { triggerLootVacuum(state); },
    shopBuy: (index) => { const ev: SimEvent[] = []; const ok = buyShopItem(state, index, ev); return ok; },
    shopReroll: () => { const rng = Rng.fromState(state.rngState); const ok = rerollShop(state, rng); state.rngState = rng.state; return ok; },
    shopLock: (index) => toggleShopLock(state, index),
    shopLeave: (dest) => { const rng = Rng.fromState(state.rngState); const ok = leaveShop(state, dest, rng, []); state.rngState = rng.state; return ok; },
    forceCompleteAct: () => { const rng = Rng.fromState(state.rngState); completeAct(state, rng, []); state.rngState = rng.state; },
    continueEndless: () => { const rng = Rng.fromState(state.rngState); const ok = continueEndless(state, rng, []); state.rngState = rng.state; return ok; },
    grantFate: (fate) => grantFate(state, 0, fate as FateId, []),
    loadArena: (act, arena) => { state.actIndex = act; state.arenaIndex = arena; state.enemies = []; state.phase = "combat"; const rng = Rng.fromState(state.rngState); loadArena(state, rng, []); state.rngState = rng.state; },
    restoreCheckpoint: () => { const snap = loadCheckpoint(); if (!snap) return false; state = restoreFromSnapshot(snap); return true; },
    enableTouchMode: () => { input.touchMode = true; },
    playerCount,
  };
  // Keyboard shortcuts for the modal cards: shop [1-4] buy, [R] reroll,
  // [Enter] next arena; victory [1] endless / [2] end run.
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const shopCmd = (value: string): void => { if (online?.session) online.choose({ cmd: "shop", value }); lastModalPhase = ""; };
    if (state.phase === "shop") {
      if (["Digit1", "Digit2", "Digit3", "Digit4"].includes(e.code)) {
        const n = Number(e.code.slice(-1)) - 1;
        if (online?.session) shopCmd(`buy:${n}`); else window.__GAME_DEBUG__?.shopBuy(n);
        lastModalPhase = "";
      } else if (e.code === "KeyR") {
        if (online?.session) shopCmd("reroll"); else window.__GAME_DEBUG__?.shopReroll();
        lastModalPhase = "";
      } else if (e.code === "Enter") {
        if (online?.session) shopCmd("leave:next"); else window.__GAME_DEBUG__?.shopLeave("next");
        lastModalPhase = "";
      }
      return;
    }
    if (!["Digit1", "Digit2"].includes(e.code)) return;
    const n = Number(e.code.slice(-1)) - 1;
    if (state.phase === "victory" && !state.gameOver) {
      if (n === 0) { if (!online?.session) window.__GAME_DEBUG__?.continueEndless(); lastModalPhase = ""; }
      else if (n === 1) { if (!online?.session) endRun(state); lastModalPhase = ""; }
    }
  });
  let acc = 0, last = performance.now(), fps = 0, frames = 0, fpsTimer = 0;
  const loop = (now: number): void => {
    const elapsed = Math.min(0.25, (now - last) / 1000); last = now; frames++; fpsTimer += elapsed;
    if (fpsTimer >= 0.5) { fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
    if (!paused && !renderer.camera.isHitstopped(now)) {
      acc += elapsed;
      while (acc >= FIXED_DT) {
        synth.beginTick(); // one voice budget per simulation step, shared by shoot()/handle()
        // Shield counts before this step, so the FLAWLESS_CLEAR banner can
        // tell a real Aegis gain from an already-capped team.
        const shieldsBefore = state.players.map((p) => p.shields);
        let events: SimEvent[];
        if (online?.session) {
          // Online: the lockstep session owns the world; feed it player 1's
          // input and render whatever it steps (0+ ticks after a stall).
          state = online.session.state;
          const frame = input.poll(state, (x, y) => renderer.screenToWorld(x, y));
          const p0 = frame.players[0];
          events = p0 ? online.tick(p0) : [];
          state = online.session.state; // a resync may have replaced the world mid-tick
        } else if (online) {
          events = []; // in the lobby — the placeholder world stays frozen
        } else {
          events = stepWorld(state, input.poll(state, (x, y) => renderer.screenToWorld(x, y)));
        }
        renderer.handleEvents(events, now, state);
        if (events.some((e) => e.type === "PLAYER_HURT")) hurtFlash = 1;
        // Rifle fire SFX is event-adjacent: poll fire state via projectile spawn is internal; use a light tick sound only on hits/kills/dash.
        synth.handle(events, state.shared.multiplierTier);
        // Flawless clear: gold banner (the synth plays the chime). Reuses the
        // arena banner elements; the next arena intro resets the color.
        // Shown in online co-op too — the lockstep events reach every peer.
        // If every hero was already at the Aegis cap (3), no charge was
        // gained, so the sub-line says MAX instead of +1.
        if (events.some((e) => e.type === "FLAWLESS_CLEAR") && bannerEl && bannerMain && bannerSub) {
          bannerMain.textContent = "✦ FLAWLESS CLEAR ✦";
          bannerMain.style.color = "#ffd60a";
          const shieldGained = state.players.some((p, i) => p.shields > (shieldsBefore[i] ?? 0));
          bannerSub.textContent = shieldGained ? "+10 💎 · +1 🛡 AEGIS CHARGE" : "+10 💎 · MAX 🛡️";
          bannerEl.style.opacity = "1";
          bannerShownAt = now;
        }
        bgm.handleEvents(events); // duck the music on nukes / player hurt
        if (!online && events.some((e) => e.type === "CHECKPOINT_SAVED") && state.lastSnapshot) saveCheckpoint(state.lastSnapshot);
        acc -= FIXED_DT;
        if (renderer.camera.isHitstopped(now)) { acc = 0; break; }
      }
    }
    // Twin-stick mouse reticle: the cursor's world position while actually
    // playing (hidden on touch, at the title, while paused, on game over,
    // and behind the shop/victory modals, where the DOM cursor returns).
    renderer.aimReticle = !titleOpen && !paused && !input.touchMode && !state.gameOver
      && (state.phase === "combat" || state.phase === "loot_vacuum" || state.phase === "bonus_vault")
      ? (() => { const [wx, wy] = renderer.screenToWorld(input.mouseX, input.mouseY); return { x: wx, y: wy }; })()
      : null;
    renderer.render(state, elapsed);
    // Hurt vignette: a red flash on damage + a breathing pulse under 30 HP.
    hurtFlash = Math.max(0, hurtFlash - elapsed * 2.4);
    if (vignetteEl) {
      const p0 = state.players[0];
      const lowHp = p0 && !p0.downed && p0.hp > 0 && p0.hp <= 30 && state.phase === "combat" ? 0.30 + 0.14 * Math.sin(now / 240) : 0;
      vignetteEl.style.opacity = String(Math.min(0.85, Math.max(hurtFlash * 0.6, lowHp)));
    }
    // Arena intro banner: layout name on every fresh arena (combat entry).
    const arenaKey = `${state.actIndex}:${state.arenaIndex}:${state.phase === "combat"}`;
    if (arenaKey !== lastArenaKey) {
      const entering = state.phase === "combat" && !titleOpen && lastArenaKey !== "";
      lastArenaKey = arenaKey;
      if (entering && bannerEl && bannerMain && bannerSub) {
        const boss = state.arenaIndex === BOSS_ARENA_INDEX;
        const mod = endlessModifierFor(state.actIndex);
        bannerMain.style.color = "";
        bannerMain.textContent = boss ? "⚠ FINAL ARENA ⚠" : `ACT ${state.actIndex} — ARENA ${state.arenaIndex + 1}`;
        const flavor = arenaFlavorFor(state.seed, state.actIndex, state.arenaIndex);
        bannerSub.textContent = boss ? "THE WARDEN AWAKENS" : mod ? `♾ ENDLESS — ${mod.name}` : arenaName(layoutIndexFor(state.actIndex, state.arenaIndex)).toUpperCase() + (flavor ? ` · ${FLAVOR_LABELS[flavor]}` : "");
        bannerEl.style.opacity = "1";
        bannerShownAt = now;
      }
    }
    if (bannerEl && bannerShownAt > 0 && now - bannerShownAt > 1900) { bannerEl.style.opacity = "0"; bannerShownAt = -1; }
    syncTouchUi();
    syncRotate();
    const hideChrome = state.phase === "combat" && !titleOpen && !(online && !online.session);
    if (hideChrome !== lastChromeHidden) {
      lastChromeHidden = hideChrome;
      for (const el of [onlineBarEl, saveBarEl]) if (el) el.style.display = hideChrome ? "none" : "flex";
    }
    bgm.update(
      bgmModeFor({ phase: state.phase, titleOpen, bossAlive: state.enemies.some((e) => e.kind === "boss" && e.hp > 0) }),
      state.shared.multiplierTier,
      paused || titleOpen || document.hidden,
    );
    if (hud) renderHud(hud, state, fps);
    // Records (replay hooks): note each run's end exactly once per world,
    // and track Endless depth as it advances past the victory screen.
    if (recordedState !== state && (state.phase === "victory" || state.gameOver)) {
      recordedState = state;
      noteRunEnd({ score: state.shared.score, ticks: state.tick, won: state.campaignWon, heroKey: playerKeyFor(0), actIndex: state.actIndex });
    }
    if (state.campaignWon && state.actIndex > endlessActTracked) { endlessActTracked = state.actIndex; noteEndlessAct(state.actIndex); }
    // Render the modal ONCE per distinct screen. The key must use the same
    // vocabulary renderModal returns ("gameover" is a render-only screen,
    // never a sim phase): comparing state.phase against it re-rendered the
    // game-over card every frame, replacing the button nodes ~60x/s so a
    // real click (down+up on the same node) could never land — NEW RUN and
    // RETRY were unclickable. Records are noted above, before this render,
    // so the single render already carries the correct ★ NEW BEST state.
    const modalKey = state.gameOver ? "gameover" : state.phase;
    if (modal && modalKey !== lastModalPhase) {
      lastModalPhase = renderModal(modal, state, {
        shopBuy: (i) => { if (online?.session) online.choose({ cmd: "shop", value: `buy:${i}` }); else window.__GAME_DEBUG__?.shopBuy(i); lastModalPhase = ""; },
        shopReroll: () => { if (online?.session) online.choose({ cmd: "shop", value: "reroll" }); else window.__GAME_DEBUG__?.shopReroll(); lastModalPhase = ""; },
        shopLock: (i) => { if (online?.session) online.choose({ cmd: "shop", value: `lock:${i}` }); else window.__GAME_DEBUG__?.shopLock(i); lastModalPhase = ""; },
        shopLeave: (d) => { if (online?.session) online.choose({ cmd: "shop", value: `leave:${d}` }); else window.__GAME_DEBUG__?.shopLeave(d); lastModalPhase = ""; },
        // Victory choices are local-only for now; online runs pause at the
        // victory screen until the N5 pass gives them lockstep commands.
        continueEndless: () => { if (!online?.session) window.__GAME_DEBUG__?.continueEndless(); lastModalPhase = ""; },
        endRun: () => { if (!online?.session) endRun(state); lastModalPhase = ""; },
        hasCheckpoint: state.lastSnapshot !== null || loadCheckpoint() !== null,
        retryCheckpoint: () => { const snap = state.lastSnapshot ?? loadCheckpoint(); if (snap) { state = restoreFromSnapshot(snap); } lastModalPhase = ""; },
        newRun: () => { if (!online?.session) { state = createWorld(seed, state.players.length, startingFatesFor(state.players.length)); } lastModalPhase = ""; },
      });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
void boot().catch((err: unknown) => {
  // Boot diagnostics: surface the failure on the page itself (visible in screenshots / QA).
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const hudEl = document.getElementById("hud");
  if (hudEl) hudEl.innerHTML = `<b>🔮 HEX & HOLLOWPOINT</b> — BOOT FAILED<br/>${msg}<br/>If this mentions WebGL, this browser/profile has WebGL disabled.`;
  (window as unknown as { __BOOT_ERROR__?: string }).__BOOT_ERROR__ = msg;
});
