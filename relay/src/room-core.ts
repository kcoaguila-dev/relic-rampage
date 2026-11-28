// RoomCore — the whole brain of the co-op relay, as pure logic.
// Two seats (host, guest); everything a seat sends is forwarded VERBATIM to
// the other seat (NetMessages and WebRTC signaling alike — the relay never
// parses payloads, design docs/online-coop-design.md §2). The only messages
// the core originates are {"sig":"sys",...} room events.
// No Workers/DOM types here: the Durable Object adapter (index.ts) feeds it
// events, so this file is unit-tested headlessly by the game's vitest suite.

export interface RoomSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type SeatRole = "host" | "guest";

export interface SeatInfo {
  id: string;
  role: SeatRole;
}

interface Seat extends SeatInfo {
  socket: RoomSocket;
}

const sys = (event: string, extra?: Record<string, unknown>): string =>
  JSON.stringify({ sig: "sys", event, ...extra });

export class RoomCore {
  private readonly seats = new Map<string, Seat>();

  /** Rebuild a core after Durable Object hibernation: the adapter persists
   *  seat id+role in each socket's attachment and hands the live sockets back. */
  static restore(entries: { id: string; role: SeatRole; socket: RoomSocket }[]): RoomCore {
    const core = new RoomCore();
    for (const e of entries) core.seats.set(e.id, { id: e.id, role: e.role, socket: e.socket });
    return core;
  }

  /** Current seats, for the adapter to persist into socket attachments. */
  snapshot(): SeatInfo[] {
    return [...this.seats.values()].map(({ id, role }) => ({ id, role }));
  }

  get size(): number {
    return this.seats.size;
  }

  roleOf(id: string): SeatRole | null {
    return this.seats.get(id)?.role ?? null;
  }

  /** Seat a new socket. Returns its role, or null when the room is full
   *  (the socket is told and closed by the core). */
  attach(id: string, socket: RoomSocket): SeatRole | null {
    if (this.seats.has(id)) return this.seats.get(id)?.role ?? null;
    if (this.seats.size >= 2) {
      socket.send(sys("full"));
      socket.close(4409, "room full");
      return null;
    }
    const taken = new Set([...this.seats.values()].map((s) => s.role));
    const role: SeatRole = taken.has("host") ? "guest" : "host";
    this.seats.set(id, { id, role, socket });
    socket.send(sys("role", { role }));
    const peer = this.other(id);
    if (peer) {
      peer.socket.send(sys("peer-joined"));
      socket.send(sys("peer-joined"));
    }
    return role;
  }

  /** Remove a seat; the remaining peer (if any) is told. */
  detach(id: string): void {
    if (!this.seats.delete(id)) return;
    const peer = this.other(null);
    if (peer) peer.socket.send(sys("peer-left"));
  }

  /** Forward one message verbatim to the other seat. Returns false when the
   *  sender is not seated or has no peer yet (message dropped — the sender's
   *  transport layer queues/re-sends at its own level; the core stays dumb). */
  handleMessage(id: string, data: string): boolean {
    if (!this.seats.has(id)) return false;
    const peer = this.other(id);
    if (!peer) return false;
    peer.socket.send(data);
    return true;
  }

  private other(excludeId: string | null): Seat | null {
    for (const s of this.seats.values()) if (s.id !== excludeId) return s;
    return null;
  }
}
