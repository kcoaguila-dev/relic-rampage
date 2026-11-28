// Relic Rampage co-op relay — Cloudflare Worker + one Durable Object per room.
// The Worker routes /room/<CODE> WebSocket upgrades to the room's DO. The DO
// seats two players and forwards everything verbatim (WebRTC signaling first,
// NetMessages as the fallback path). All room logic lives in RoomCore
// (room-core.ts, unit-tested); this file is only the runtime adapter, using
// the WebSocket Hibernation API so idle rooms cost nothing.
import { RoomCore, type RoomSocket, type SeatRole } from "./room-core.js";

const CODE_RE = /^[A-Z0-9]{4,8}$/;

export default {
  fetch(req: CfRequest, env: RelayEnv): Promise<Response> | Response {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response("relic-rampage relay ok", { status: 200 });
    }
    const m = /^\/room\/([A-Za-z0-9]{4,8})$/.exec(url.pathname);
    if (!m) return new Response("not found", { status: 404 });
    if ((req.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
      return new Response("expected websocket upgrade", { status: 426 });
    }
    const code = (m[1] as string).toUpperCase();
    if (!CODE_RE.test(code)) return new Response("bad room code", { status: 400 });
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    return stub.fetch(req);
  },
};

interface Attachment {
  id: string;
  role: SeatRole;
}

export class RoomDO {
  private coreInstance: RoomCore | null = null;

  constructor(private readonly ctx: DurableObjectState) {}

  /** The live core. After hibernation the in-memory core is gone, so rebuild
   *  it from the sockets Cloudflare kept, using their persisted attachments. */
  private core(): RoomCore {
    if (this.coreInstance) return this.coreInstance;
    const entries: { id: string; role: SeatRole; socket: RoomSocket }[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att && typeof att.id === "string") {
        entries.push({ id: att.id, role: att.role, socket: wrap(ws) });
      }
    }
    this.coreInstance = RoomCore.restore(entries);
    return this.coreInstance;
  }

  fetch(_req: CfRequest): Response {
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    const id = crypto.randomUUID();
    const role = this.core().attach(id, wrap(server));
    if (role) server.serializeAttachment({ id, role } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att) return;
    if (typeof message === "string") this.core().handleMessage(att.id, message);
  }

  webSocketClose(ws: WebSocket): void {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (att) this.core().detach(att.id);
  }

  webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws);
  }
}

function wrap(ws: WebSocket): RoomSocket {
  return {
    send(data: string): void {
      try {
        ws.send(data);
      } catch {
        // Socket already gone; the close event will detach the seat.
      }
    },
    close(code?: number, reason?: string): void {
      try {
        ws.close(code, reason);
      } catch {
        // Already closed.
      }
    },
  };
}
