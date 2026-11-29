import { ARENA_HEIGHT, ARENA_WIDTH, FIXED_DT, type PlayerInput, type PlayerState, type SimEvent } from "./types.js";
import { resolveObstacleCollision } from "./flowField.js";

export const PLAYER_SPEED = 340;
export const PLAYER_RADIUS = 20;
export const DASH_SPEED = 1150;
export const DASH_TICKS = 9;          // 150ms
export const DASH_BUFFER_TICKS = 6;   // 100ms input buffer
export const DASH_RECHARGE_TICKS = 132; // 2.2s per charge
export const MAX_DASH_CHARGES = 2;

export function stepPlayerMovement(p: PlayerState, inp: PlayerInput, events: SimEvent[], obstacles: readonly { x: number; y: number; w: number; h: number }[] = [], tick = 0, speedMul = 1, dashCdMul = 1, runeBoost = false): void {
  if (p.downed) { p.vx = 0; p.vy = 0; return; }
  // Aim
  const aimLen = Math.hypot(inp.aimX, inp.aimY);
  if (aimLen > 0.0001) { p.aimX = inp.aimX / aimLen; p.aimY = inp.aimY / aimLen; }
  // Buffer dash PRESSES (edge-triggered): holding dash must not chain-spend both charges.
  const dashPressed = inp.dash && !p.dashInputPrev;
  p.dashInputPrev = inp.dash;
  if (dashPressed) p.dashBufferTicks = DASH_BUFFER_TICKS;
  else if (p.dashBufferTicks > 0) p.dashBufferTicks--;
  // Recharge
  if (p.dashCharges < MAX_DASH_CHARGES) {
    // Consecrated rune pad: +35% dash recharge speed while standing on one.
    p.dashCooldownTicks += runeBoost ? 1.35 : 1;
    if (p.dashCooldownTicks >= DASH_RECHARGE_TICKS * dashCdMul) { p.dashCharges++; p.dashCooldownTicks = 0; }
  }
  // Start dash from buffer
  if (p.dashBufferTicks > 0 && p.dashCharges > 0 && p.dashTicks === 0) {
    p.dashCharges--; p.dashBufferTicks = 0; p.dashTicks = DASH_TICKS; p.iframeTicks = Math.max(p.iframeTicks, DASH_TICKS);
    const ml = Math.hypot(inp.moveX, inp.moveY);
    if (ml > 0.1) { p.dashDirX = inp.moveX / ml; p.dashDirY = inp.moveY / ml; }
    else { p.dashDirX = p.aimX; p.dashDirY = p.aimY; }
    p.lastDashTick = tick;
    events.push({ type: "PLAYER_DASH", playerId: p.id });
  }
  // Velocity
  if (p.dashTicks > 0) {
    p.vx = p.dashDirX * DASH_SPEED; p.vy = p.dashDirY * DASH_SPEED; p.dashTicks--;
  } else {
    const ml = Math.hypot(inp.moveX, inp.moveY);
    const nx = ml > 1 ? inp.moveX / ml : inp.moveX; const ny = ml > 1 ? inp.moveY / ml : inp.moveY;
    p.vx = nx * PLAYER_SPEED * speedMul; p.vy = ny * PLAYER_SPEED * speedMul;
  }
  p.x += p.vx * FIXED_DT; p.y += p.vy * FIXED_DT;
  // Dash passes through enemies (no enemy collision in sim) and low
  // (destructible) cover, but solid stone — indestructible obstacles —
  // still blocks it. A full dash travels ~172px: left unchecked it
  // crosses the 144px perimeter wall and strands the player inside the
  // ring, where the flow field's target tile is blocked and the whole
  // arena soft-locks.
  if (p.dashTicks === 0) { const [rx, ry] = resolveObstacleCollision(p.x, p.y, PLAYER_RADIUS, obstacles); p.x = rx; p.y = ry; }
  else {
    const solid = obstacles.filter((o) => (o as { destructible?: boolean }).destructible === false);
    if (solid.length > 0) { const [rx, ry] = resolveObstacleCollision(p.x, p.y, PLAYER_RADIUS, solid); p.x = rx; p.y = ry; }
  }
  p.x = Math.min(ARENA_WIDTH - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.x));
  p.y = Math.min(ARENA_HEIGHT - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.y));
  if (p.iframeTicks > 0) p.iframeTicks--;
}
