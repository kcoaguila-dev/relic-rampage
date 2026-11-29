import { emptyInputFrame, type InputFrame, type PlayerInput, type WorldState } from "../sim/types.js";

/** Floating-stick math: deadzone 0.15, magnitude rescaled and clamped to 1 (mobile norms). */
export function stickVector(dx: number, dy: number, radius = 55, deadzone = 0.15): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (len === 0) return { x: 0, y: 0 };
  const mag = Math.min(1, len / radius);
  if (mag < deadzone) return { x: 0, y: 0 };
  const scaled = (mag - deadzone) / (1 - deadzone);
  return { x: (dx / len) * scaled, y: (dy / len) * scaled };
}

export class InputManager {
  private readonly keys = new Set<string>();
  /** Test seam: when set, poll() uses these pads instead of navigator.getGamepads(). */
  padsOverride: readonly (Gamepad | null)[] | null = null;
  /** Programmatic key state (used by attach() listeners and by tests). */
  pressKey(key: string, down: boolean): void { if (down) { this.keys.add(key); this.kbmUsed = true; } else this.keys.delete(key); }
  /** Which device currently owns P1 in 1P. Latched by deliberate KBM activity
   *  (key press, mouse click, mouse movement past the jitter filter) so a
   *  merely-connected gamepad never overwrites KBM input (an idle pad fighting
   *  the mouse was a real failure mode: it zeroed move/fire mid-run). The latch
   *  is REVERSIBLE in 1P: actively using the pad (stick past deadzone or any
   *  button) hands P1 back to the pad — an accidental mouse bump must not lock
   *  a pad player out for the whole session. Co-op is unaffected: P1 is
   *  KBM-only there and pads belong strictly to P2–P4. */
  private kbmUsed = false;
  /** Anchor for the mousemove jitter filter: the latch only trips once the
   *  pointer has travelled ≥4px from the anchor, so desk vibration and
   *  sensor noise don't count as "using the mouse". */
  private mouseAnchor: { x: number; y: number } | null = null;
  /** Alt-tab / tab-hide safety: never leave movement or fire stuck on. */
  clearTransient(): void { this.keys.clear(); this.mouseDown = false; this.stickPointerId = null; this.stickOrigin = null; this.stickCurrent = null; this.stickVec = { x: 0, y: 0 }; }
  mouseX = 0; mouseY = 0; mouseDown = false;
  // Touch (phone): single floating stick for movement + DASH/NUKE buttons.
  touchMode = false;
  /** Accessibility — "Auto-Aim / Stop-to-Shoot" assist (applyAutoCombat):
   *  aim tracks the nearest enemy and fire is gated on standing still.
   *  null = automatic (ON for touch, OFF for desktop/gamepad twin-stick);
   *  the pause-settings toggle stores an explicit value that wins. */
  assistOverride: boolean | null = null;
  assistActive(): boolean { return this.assistOverride ?? this.touchMode; }
  private stickPointerId: number | null = null;
  stickOrigin: { x: number; y: number } | null = null;
  stickCurrent: { x: number; y: number } | null = null;
  private stickVec = { x: 0, y: 0 };
  private dashQueued = false; private nukeQueued = false;
  queueDash(): void { this.dashQueued = true; }
  queueNuke(): void { this.nukeQueued = true; }
  attach(): void {
    window.addEventListener("keydown", (e) => { this.pressKey(e.key.toLowerCase(), true); if (e.key === " ") e.preventDefault(); });
    window.addEventListener("keyup", (e) => this.pressKey(e.key.toLowerCase(), false));
    window.addEventListener("blur", () => this.clearTransient());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.clearTransient(); });
    window.addEventListener("mousemove", (e) => {
      this.mouseX = e.clientX; this.mouseY = e.clientY;
      if (!this.mouseAnchor) { this.mouseAnchor = { x: e.clientX, y: e.clientY }; return; }
      if (Math.hypot(e.clientX - this.mouseAnchor.x, e.clientY - this.mouseAnchor.y) >= 4) {
        this.kbmUsed = true;
        this.mouseAnchor = { x: e.clientX, y: e.clientY };
      }
    });
    window.addEventListener("mousedown", () => { this.mouseDown = true; this.kbmUsed = true; });
    window.addEventListener("mouseup", () => { this.mouseDown = false; });
    window.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") this.touchMode = true;
      if (!this.touchMode || this.stickPointerId !== null) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, input, label, #modal, #savebar")) return;
      if (e.clientX > window.innerWidth * 0.55) return; // left zone is the stick; right side holds buttons
      this.stickPointerId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stickCurrent = { x: e.clientX, y: e.clientY };
      this.stickVec = { x: 0, y: 0 };
    });
    window.addEventListener("pointermove", (e) => {
      if (e.pointerId !== this.stickPointerId || !this.stickOrigin) return;
      this.stickCurrent = { x: e.clientX, y: e.clientY };
      this.stickVec = stickVector(e.clientX - this.stickOrigin.x, e.clientY - this.stickOrigin.y);
    });
    const endStick = (e: PointerEvent): void => {
      if (e.pointerId !== this.stickPointerId) return;
      this.stickPointerId = null; this.stickOrigin = null; this.stickCurrent = null; this.stickVec = { x: 0, y: 0 };
    };
    window.addEventListener("pointerup", endStick);
    window.addEventListener("pointercancel", endStick);
  }
  /** Movement + buttons from a pad (shared by both control schemes). */
  private padInto(out: PlayerInput, pad: Gamepad | null | undefined): void {
    if (!pad) return;
    const dead = (v: number): number => (Math.abs(v) < 0.18 ? 0 : v);
    out.moveX = dead(pad.axes[0] ?? 0); out.moveY = dead(pad.axes[1] ?? 0);
    out.dash = (pad.buttons[5]?.pressed ?? false) || (pad.buttons[4]?.pressed ?? false) || (pad.buttons[1]?.pressed ?? false);
    out.nuke = pad.buttons[2]?.pressed ?? false;
    out.interact = pad.buttons[3]?.pressed ?? false;
  }
  /** True twin-stick pad: left stick moves, right stick aims AND fires
   *  (deflection past 0.35 = firing), triggers / A also fire. A neutral
   *  right stick writes a zero aim, which the sim reads as "keep facing". */
  private padIntoTwin(out: PlayerInput, pad: Gamepad | null | undefined): void {
    this.padInto(out, pad);
    if (!pad) return;
    const dead = (v: number): number => (Math.abs(v) < 0.18 ? 0 : v);
    const ax = dead(pad.axes[2] ?? 0), ay = dead(pad.axes[3] ?? 0);
    out.aimX = ax; out.aimY = ay;
    out.fire = Math.hypot(ax, ay) >= 0.35
      || (pad.buttons[7]?.pressed ?? false) || (pad.buttons[6]?.pressed ?? false) || (pad.buttons[0]?.pressed ?? false);
  }
  /** Is this pad being actively used right now? Same 0.18 deadzone padInto
   *  applies, so "active" here means exactly "would produce input there". */
  private padActive(pad: Gamepad | null | undefined): boolean {
    if (!pad) return false;
    for (let i = 0; i < 4; i++) if (Math.abs(pad.axes[i] ?? 0) >= 0.18) return true;
    return pad.buttons.some((b) => b.pressed || b.value > 0.3);
  }
  private kbmActive(): boolean {
    if (this.mouseDown) return true;
    for (const k of ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", " ", "q", "e"]) {
      if (this.keys.has(k)) return true;
    }
    return false;
  }

  /** The ASSIST scheme ("Auto-Aim / Stop-to-Shoot" accessibility toggle):
   *  default ON for touch, OFF for desktop/gamepad (which play true
   *  twin-stick). For every assisted player, devices only MOVE their hero
   *  (and dash/nuke/interact); aiming and firing are derived here:
   *  - aim tracks the nearest living enemy within 560px;
   *  - STOP-TO-SHOOT: fire only while the hero's own move input is (near)
   *    neutral (< 0.25). Movement is defense; damage requires committing
   *    to a spot — on a one-thumb phone this IS the proven scheme
   *    (Archero), and it stays available on desktop as an accessibility
   *    option for anyone who prefers it.
   *  Aim keeps tracking while moving, so fire starts the instant the
   *  player stops. With no enemy in range the hero faces its movement. */
  private applyAutoCombat(state: WorldState, frame: InputFrame): void {
    for (let i = 0; i < frame.players.length; i++) {
      const out = frame.players[i]; const me = state.players[i];
      if (!out || !me) continue;
      let target: (typeof state.enemies)[number] | undefined; let bestD = Number.POSITIVE_INFINITY;
      for (const e of state.enemies) { if (e.hp <= 0) continue; const d = Math.hypot(e.x - me.x, e.y - me.y); if (d < bestD) { bestD = d; target = e; } }
      if (target && bestD <= 560) {
        out.aimX = target.x - me.x; out.aimY = target.y - me.y;
        out.fire = Math.hypot(out.moveX, out.moveY) < 0.25;
      } else {
        out.aimX = out.moveX; out.aimY = out.moveY;
        out.fire = false;
      }
    }
  }

  /** Player 1 movement: keyboard (gamepad 1 can also drive P1 in 1P when it
   *  owns the latch) or the touch stick. Players 2-4: gamepads 1-3.
   *  Two control schemes, chosen by assistActive():
   *  - TWIN-STICK (desktop/gamepad default): WASD moves while the mouse
   *    aims and left-click fires continuously; a pad's left stick moves
   *    while its right stick / trigger aims and fires. Move-and-shoot.
   *  - ASSIST (touch default, optional anywhere): applyAutoCombat. */
  poll(state: WorldState, screenToWorld?: (sx: number, sy: number) => [number, number]): InputFrame {
    const frame = emptyInputFrame(state.tick, state.players.length);
    const pads: readonly (Gamepad | null)[] = this.padsOverride ?? (typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : []);
    const assist = this.assistActive();
    const p0 = frame.players[0]; const player0 = state.players[0];
    let touchP1 = false;
    if (p0 && player0 && this.touchMode) {
      touchP1 = true;
      p0.moveX = this.stickVec.x; p0.moveY = this.stickVec.y;
      p0.dash = this.dashQueued; p0.nuke = this.nukeQueued;
      this.dashQueued = false; this.nukeQueued = false;
    } else if (p0 && player0) {
      // 1P device ownership: the actively-used device wins, KBM on ties. An
      // active pad clears the latch (switch back to pad); active KBM sets it.
      if (state.players.length === 1) {
        if (this.kbmActive()) this.kbmUsed = true;
        else if (this.padActive(pads[0])) this.kbmUsed = false;
      }
      p0.moveX = (this.keys.has("d") || this.keys.has("arrowright") ? 1 : 0) - (this.keys.has("a") || this.keys.has("arrowleft") ? 1 : 0);
      p0.moveY = (this.keys.has("s") || this.keys.has("arrowdown") ? 1 : 0) - (this.keys.has("w") || this.keys.has("arrowup") ? 1 : 0);
      p0.dash = this.keys.has("shift") || this.keys.has(" ");
      p0.nuke = this.keys.has("q");
      p0.interact = this.keys.has("e");
      if (!this.kbmUsed && state.players.length === 1) {
        // 1P only: the pad drives P1 whenever it currently owns the latch
        // (see the ownership update above). Co-op: P1 is KBM-only —
        // pads[0..2] belong strictly to P2-P4 below.
        if (assist) this.padInto(p0, pads[0]); else this.padIntoTwin(p0, pads[0]);
      } else if (!assist) {
        // KBM twin-stick: the mouse aims (world-space via the renderer's
        // converter); left button fires — movement never gates fire.
        const [wx, wy] = screenToWorld
          ? screenToWorld(this.mouseX, this.mouseY)
          : [player0.x + player0.aimX * 100, player0.y + player0.aimY * 100];
        p0.aimX = wx - player0.x; p0.aimY = wy - player0.y;
        p0.fire = this.mouseDown;
      }
    }
    for (let i = 1; i < frame.players.length; i++) {
      const out = frame.players[i];
      if (out) { if (assist) this.padInto(out, pads[i - 1]); else this.padIntoTwin(out, pads[i - 1]); }
    }
    if (assist) this.applyAutoCombat(state, frame);
    else if (touchP1 && p0 && player0) {
      // Touch with the assist explicitly OFF: no second stick exists, so
      // aim still tracks the nearest enemy in 560px — but fire is no
      // longer gated on stopping (always-fire fallback).
      let target: (typeof state.enemies)[number] | undefined; let bestD = Number.POSITIVE_INFINITY;
      for (const e of state.enemies) { if (e.hp <= 0) continue; const d = Math.hypot(e.x - player0.x, e.y - player0.y); if (d < bestD) { bestD = d; target = e; } }
      if (target && bestD <= 560) { p0.aimX = target.x - player0.x; p0.aimY = target.y - player0.y; p0.fire = true; }
      else { p0.aimX = p0.moveX; p0.aimY = p0.moveY; p0.fire = false; }
    }
    return frame;
  }
}
