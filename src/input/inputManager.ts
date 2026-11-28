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
  // Touch (phone) scheme: single floating stick + auto-aim/auto-fire, DASH/NUKE buttons.
  touchMode = false;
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
  private padInto(out: PlayerInput, pad: Gamepad | null | undefined): void {
    if (!pad) return;
    const dead = (v: number): number => (Math.abs(v) < 0.18 ? 0 : v);
    out.moveX = dead(pad.axes[0] ?? 0); out.moveY = dead(pad.axes[1] ?? 0);
    const ax = dead(pad.axes[2] ?? 0), ay = dead(pad.axes[3] ?? 0);
    if (ax !== 0 || ay !== 0) { out.aimX = ax; out.aimY = ay; }
    else if (out.moveX !== 0 || out.moveY !== 0) { out.aimX = out.moveX; out.aimY = out.moveY; }
    out.fire = (pad.buttons[7]?.value ?? 0) > 0.3 || (pad.buttons[0]?.pressed ?? false);
    out.dash = (pad.buttons[5]?.pressed ?? false) || (pad.buttons[4]?.pressed ?? false) || (pad.buttons[1]?.pressed ?? false);
    out.nuke = pad.buttons[2]?.pressed ?? false;
    out.interact = pad.buttons[3]?.pressed ?? false;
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

  /** Player 1: keyboard+mouse (gamepad 1 can also drive P1 when no keys/mouse are used).
   *  Players 2-4: gamepads 1-3 (plan: Keyboard+Mouse + up to 3 Gamepads). */
  poll(state: WorldState, screenToWorld: (sx: number, sy: number) => [number, number]): InputFrame {
    const frame = emptyInputFrame(state.tick, state.players.length);
    const pads: readonly (Gamepad | null)[] = this.padsOverride ?? (typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : []);
    const p0 = frame.players[0]; const player0 = state.players[0];
    if (p0 && player0 && this.touchMode) {
      // Phone scheme (Archero pattern, not VS): one-thumb stick, auto-aim at
      // the nearest enemy within 560px — but STOP-TO-SHOOT: the hero fires
      // only while the stick is (near) neutral. Always-fire auto-aim played
      // the game by itself (perfect aim, perfect uptime, zero decisions —
      // Kazuo cleared arenas standing still and called it cheating, fairly).
      // Now movement is defense and damage requires committing to a spot:
      // reposition, stop, volley, move again. Aim keeps tracking the target
      // while moving, so fire starts the instant the stick is released.
      p0.moveX = this.stickVec.x; p0.moveY = this.stickVec.y;
      let target: (typeof state.enemies)[number] | undefined; let bestD = Number.POSITIVE_INFINITY;
      for (const e of state.enemies) { if (e.hp <= 0) continue; const d = Math.hypot(e.x - player0.x, e.y - player0.y); if (d < bestD) { bestD = d; target = e; } }
      const stickNeutral = Math.hypot(this.stickVec.x, this.stickVec.y) < 0.25;
      if (target && bestD <= 560) { p0.aimX = target.x - player0.x; p0.aimY = target.y - player0.y; p0.fire = stickNeutral; }
      else { p0.aimX = p0.moveX; p0.aimY = p0.moveY; p0.fire = false; }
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
      const [wx, wy] = screenToWorld(this.mouseX, this.mouseY);
      p0.aimX = wx - player0.x; p0.aimY = wy - player0.y;
      p0.fire = this.mouseDown;
      p0.dash = this.keys.has("shift") || this.keys.has(" ");
      p0.nuke = this.keys.has("q");
      p0.interact = this.keys.has("e");
      // 1P only: the pad drives P1 whenever it currently owns the latch
      // (see the ownership update above). Co-op: P1 is KBM-only —
      // pads[0..2] belong strictly to P2-P4 below.
      if (!this.kbmUsed && state.players.length === 1) this.padInto(p0, pads[0]);
    }
    for (let i = 1; i < frame.players.length; i++) {
      const out = frame.players[i]; if (out) this.padInto(out, pads[i - 1]);
    }
    return frame;
  }
}
