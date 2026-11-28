import { emptyInputFrame, type InputFrame, type WorldState } from "../sim/types.js";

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
  /** screenToWorld converts client coords to arena coords (letterbox transform from renderer). */
  poll(state: WorldState, screenToWorld: (sx: number, sy: number) => [number, number]): InputFrame {
    const frame = emptyInputFrame(state.tick, state.players.length);
    const p = frame.players[0]; const player = state.players[0];
    if (!p || !player) return frame;
    const pad = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads()[0] : null;
    if (pad) {
      const dead = (v: number): number => (Math.abs(v) < 0.18 ? 0 : v);
      const mx = dead(pad.axes[0] ?? 0), my = dead(pad.axes[1] ?? 0);
      const ax = dead(pad.axes[2] ?? 0), ay = dead(pad.axes[3] ?? 0);
      if (mx !== 0 || my !== 0) { p.moveX = mx; p.moveY = my; }
      if (ax !== 0 || ay !== 0) { p.aimX = ax; p.aimY = ay; } else if (mx !== 0 || my !== 0) { p.aimX = mx; p.aimY = my; }
      p.fire = (pad.buttons[7]?.value ?? 0) > 0.3 || (pad.buttons[0]?.pressed ?? false);
      p.dash = (pad.buttons[5]?.pressed ?? false) || (pad.buttons[4]?.pressed ?? false) || (pad.buttons[1]?.pressed ?? false);
      if (p.moveX !== 0 || p.moveY !== 0 || p.fire || p.dash) return frame;
    }
    p.moveX = (this.keys.has("d") || this.keys.has("arrowright") ? 1 : 0) - (this.keys.has("a") || this.keys.has("arrowleft") ? 1 : 0);
    p.moveY = (this.keys.has("s") || this.keys.has("arrowdown") ? 1 : 0) - (this.keys.has("w") || this.keys.has("arrowup") ? 1 : 0);
    const [wx, wy] = screenToWorld(this.mouseX, this.mouseY);
    p.aimX = wx - player.x; p.aimY = wy - player.y;
    p.fire = this.mouseDown;
    p.dash = this.keys.has("shift") || this.keys.has(" ");
    p.nuke = this.keys.has("q");
    p.interact = this.keys.has("e");
    return frame;
  }
}
