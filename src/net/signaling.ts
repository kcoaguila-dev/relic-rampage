// Signaling plane for online co-op (design: docs/online-coop-design.md §2).
// The room socket carries three kinds of JSON: NetMessages (the lockstep
// protocol — fallback path), WebRTC signaling (offer/answer/ICE), and the
// relay's own {"sig":"sys"} room events. This file owns the socket and the
// demux; the lockstep session never sees signaling.
import { NetMessageSchema, type NetMessage } from "./protocol.js";

export type SignalMessage =
  | { sig: "offer"; sdp: string }
  | { sig: "answer"; sdp: string }
  | { sig: "ice"; candidate: RTCIceCandidateInit };

export type SysMessage =
  | { sig: "sys"; event: "role"; role: "host" | "guest" }
  | { sig: "sys"; event: "peer-joined" | "peer-left" | "full" };

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L lookalikes

/** A fresh 5-char room code (~28M combos), from the crypto RNG — this is
 *  lobby code, not sim code, so real randomness is correct here. */
export function newRoomCode(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  let code = "";
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}

/** wss://…/room/CODE for a relay base given as https://, http://, ws(s):// or a bare host. */
export function roomSocketUrl(relayBase: string, code: string): string {
  let base = relayBase.replace(/\/+$/, "");
  if (base.startsWith("https://")) base = "wss://" + base.slice("https://".length);
  else if (base.startsWith("http://")) base = "ws://" + base.slice("http://".length);
  return `${base}/room/${code.toUpperCase()}`;
}

type NetCb = (msg: NetMessage) => void;
type SigCb = (msg: SignalMessage) => void;
type SysCb = (msg: SysMessage) => void;

export class RoomSocket {
  role: "host" | "guest" | null = null;
  private ws: WebSocket;
  private readonly url: string;
  private readonly netCbs: NetCb[] = [];
  private readonly sigCbs: SigCb[] = [];
  private readonly sysCbs: SysCb[] = [];
  private readonly closeCbs: (() => void)[] = [];
  private readonly openCbs: (() => void)[] = [];
  private readonly outbox: string[] = [];
  private open = false;

  constructor(relayBase: string, code: string) {
    this.url = roomSocketUrl(relayBase, code);
    this.ws = this.connect();
  }

  private connect(): WebSocket {
    const ws = new WebSocket(this.url);
    ws.onopen = () => {
      this.open = true;
      for (const data of this.outbox.splice(0)) ws.send(data);
      for (const cb of this.openCbs) cb();
    };
    ws.onmessage = (ev) => this.demux(typeof ev.data === "string" ? ev.data : "");
    ws.onclose = () => {
      if (this.ws !== ws) return; // a stale socket from before a reconnect
      this.open = false;
      for (const cb of this.closeCbs) cb();
    };
    return ws;
  }

  /** Re-dial the same room after a drop (N4 reconnect). The relay re-seats
   *  this client — same role, as long as the peer kept theirs — and the
   *  sys-event flow (role, peer-joined) replays for the fresh socket.
   *  The outbox is CLEARED: anything queued for the dead socket belongs to
   *  the pre-drop timeline, and after the host's snapshot resync those stale
   *  inputs would win the session's first-arrival race against the fresh
   *  post-resync inputs for the same ticks and fork the worlds. */
  reconnect(): void {
    try {
      this.ws.close();
    } catch {
      // Already closed.
    }
    this.outbox.length = 0;
    this.role = null;
    this.ws = this.connect();
  }

  onNet(cb: NetCb): void {
    this.netCbs.push(cb);
  }
  onSignal(cb: SigCb): void {
    this.sigCbs.push(cb);
  }
  onSys(cb: SysCb): void {
    this.sysCbs.push(cb);
  }
  onClose(cb: () => void): void {
    this.closeCbs.push(cb);
  }
  onOpen(cb: () => void): void {
    this.openCbs.push(cb);
  }

  sendNet(msg: NetMessage): void {
    this.sendRaw(JSON.stringify(msg));
  }
  sendSignal(msg: SignalMessage): void {
    this.sendRaw(JSON.stringify(msg));
  }
  /** Send an already-serialized payload; queued until the socket opens. */
  sendRaw(data: string): void {
    if (this.open) this.ws.send(data);
    else this.outbox.push(data);
  }

  close(): void {
    this.ws.close();
  }

  private demux(data: string): void {
    if (!data) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return; // not JSON — not ours, drop
    }
    if (typeof parsed !== "object" || parsed === null) return;
    const obj = parsed as Record<string, unknown>;
    if (obj["sig"] === "sys") {
      const msg = parsed as SysMessage;
      if (msg.event === "role") this.role = msg.role;
      for (const cb of this.sysCbs) cb(msg);
      return;
    }
    if (typeof obj["sig"] === "string") {
      for (const cb of this.sigCbs) cb(parsed as SignalMessage);
      return;
    }
    const net = NetMessageSchema.safeParse(parsed);
    if (net.success) for (const cb of this.netCbs) cb(net.data);
  }
}
