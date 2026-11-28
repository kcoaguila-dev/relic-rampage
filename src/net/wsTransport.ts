// InputTransport over the room WebSocket: every NetMessage is relayed by the
// Durable Object to the peer. This is the simple always-works path — and the
// fallback RtcTransport drops to when a peer-to-peer channel can't be made.
import type { NetMessage } from "./protocol.js";
import type { InputTransport } from "./session.js";
import type { RoomSocket } from "./signaling.js";

export class WsRelayTransport implements InputTransport {
  private cb: ((msg: NetMessage) => void) | null = null;

  constructor(private readonly room: RoomSocket) {
    this.room.onNet((msg) => this.cb?.(msg));
  }

  send(msg: NetMessage): void {
    this.room.sendNet(msg);
  }

  onMessage(cb: (msg: NetMessage) => void): void {
    this.cb = cb;
  }
}
