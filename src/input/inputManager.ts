import { emptyInputFrame, type InputFrame, type PlayerInput, type WorldState } from "../sim/types.js";

export class InputManager {
  private readonly keys = new Set<string>();
  mouseX = 0; mouseY = 0; mouseDown = false;
  attach(): void {
    window.addEventListener("keydown", (e) => { this.keys.add(e.key.toLowerCase()); if (e.key === " ") e.preventDefault(); });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener("mousemove", (e) => { this.mouseX = e.clientX; this.mouseY = e.clientY; });
    window.addEventListener("mousedown", () => { this.mouseDown = true; });
    window.addEventListener("mouseup", () => { this.mouseDown = false; });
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
  /** Player 1: keyboard+mouse (gamepad 1 can also drive P1 when no keys/mouse are used).
   *  Players 2-4: gamepads 1-3 (plan: Keyboard+Mouse + up to 3 Gamepads). */
  poll(state: WorldState, screenToWorld: (sx: number, sy: number) => [number, number]): InputFrame {
    const frame = emptyInputFrame(state.tick, state.players.length);
    const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
    const p0 = frame.players[0]; const player0 = state.players[0];
    if (p0 && player0) {
      p0.moveX = (this.keys.has("d") || this.keys.has("arrowright") ? 1 : 0) - (this.keys.has("a") || this.keys.has("arrowleft") ? 1 : 0);
      p0.moveY = (this.keys.has("s") || this.keys.has("arrowdown") ? 1 : 0) - (this.keys.has("w") || this.keys.has("arrowup") ? 1 : 0);
      const [wx, wy] = screenToWorld(this.mouseX, this.mouseY);
      p0.aimX = wx - player0.x; p0.aimY = wy - player0.y;
      p0.fire = this.mouseDown;
      p0.dash = this.keys.has("shift") || this.keys.has(" ");
      p0.nuke = this.keys.has("q");
      p0.interact = this.keys.has("e");
      const kbmActive = p0.moveX !== 0 || p0.moveY !== 0 || p0.fire || p0.dash;
      if (!kbmActive) this.padInto(p0, pads[0]);
      else if (pads[0] && state.players.length === 1) this.padInto(p0, pads[0]);
    }
    for (let i = 1; i < frame.players.length; i++) {
      const out = frame.players[i]; if (out) this.padInto(out, pads[i - 1]);
    }
    return frame;
  }
}
