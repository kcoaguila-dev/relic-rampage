import { describe, expect, it } from "vitest";
import { RoomCore, type RoomSocket } from "../relay/src/room-core.js";

class FakeSocket implements RoomSocket {
  sent: string[] = [];
  closedWith: { code: number | undefined; reason: string | undefined } | null = null;
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
  }
  sysEvents(): { event: string; role: string | undefined }[] {
    return this.sent
      .map((s) => JSON.parse(s) as { sig?: string; event?: string; role?: string })
      .filter((o) => o.sig === "sys")
      .map((o) => ({ event: o.event as string, role: o.role }));
  }
}

describe("RoomCore (relay brain)", () => {
  it("seats host then guest, announces roles and peer-joined", () => {
    const core = new RoomCore();
    const a = new FakeSocket();
    const b = new FakeSocket();
    expect(core.attach("a", a)).toBe("host");
    expect(a.sysEvents()).toEqual([{ event: "role", role: "host" }]);
    expect(core.attach("b", b)).toBe("guest");
    expect(b.sysEvents()).toEqual([
      { event: "role", role: "guest" },
      { event: "peer-joined" },
    ]);
    expect(a.sysEvents()).toEqual([
      { event: "role", role: "host" },
      { event: "peer-joined" },
    ]);
  });

  it("forwards messages verbatim in both directions, signaling and game alike", () => {
    const core = new RoomCore();
    const a = new FakeSocket();
    const b = new FakeSocket();
    core.attach("a", a);
    core.attach("b", b);
    a.sent.length = 0;
    b.sent.length = 0;
    const offer = JSON.stringify({ sig: "offer", sdp: "v=0 o=- 1 IN IP4" });
    const input = JSON.stringify({ type: "input", frames: [{ t: 7, mx: 1, my: -2, ax: 3, ay: 4, b: 5 }] });
    expect(core.handleMessage("a", offer)).toBe(true);
    expect(core.handleMessage("b", input)).toBe(true);
    expect(b.sent).toEqual([offer]);
    expect(a.sent).toEqual([input]);
  });

  it("drops messages from a lone seat (no peer yet) and from strangers", () => {
    const core = new RoomCore();
    const a = new FakeSocket();
    core.attach("a", a);
    expect(core.handleMessage("a", "{}")).toBe(false);
    expect(core.handleMessage("ghost", "{}")).toBe(false);
  });

  it("rejects a third seat with a full event and a close", () => {
    const core = new RoomCore();
    core.attach("a", new FakeSocket());
    core.attach("b", new FakeSocket());
    const c = new FakeSocket();
    expect(core.attach("c", c)).toBeNull();
    expect(c.sysEvents()).toEqual([{ event: "full" }]);
    expect(c.closedWith?.code).toBe(4409);
    expect(core.size).toBe(2);
  });

  it("detach notifies the peer, and the freed role can be re-seated", () => {
    const core = new RoomCore();
    const a = new FakeSocket();
    const b = new FakeSocket();
    core.attach("a", a);
    core.attach("b", b);
    core.detach("a");
    expect(b.sysEvents().at(-1)).toEqual({ event: "peer-left" });
    const c = new FakeSocket();
    expect(core.attach("c", c)).toBe("host");
    expect(core.roleOf("b")).toBe("guest");
  });

  it("restore after hibernation rebuilds seats with roles and forwarding intact", () => {
    const core = new RoomCore();
    core.attach("a", new FakeSocket());
    core.attach("b", new FakeSocket());
    const a2 = new FakeSocket();
    const b2 = new FakeSocket();
    const sockets = new Map([
      ["a", a2],
      ["b", b2],
    ]);
    const restored = RoomCore.restore(
      core.snapshot().map((s) => ({ ...s, socket: sockets.get(s.id) as FakeSocket })),
    );
    expect(restored.roleOf("a")).toBe("host");
    expect(restored.roleOf("b")).toBe("guest");
    expect(restored.handleMessage("a", "ping")).toBe(true);
    expect(b2.sent).toEqual(["ping"]);
    // No sys chatter on restore — the peers already know their roles.
    expect(a2.sent).toEqual([]);
  });
});
