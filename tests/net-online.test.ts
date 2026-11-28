import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakePeerConnection, FakeRelayHub, FakeWsEnd } from "./net-fakes.js";
import { OnlineController } from "../src/net/online.js";
import { hashWorld } from "../src/sim/step.js";
import { emptyPlayerInput, type PlayerInput } from "../src/sim/types.js";

function scriptedInput(player: number, tick: number): PlayerInput {
  const a = tick / (player === 0 ? 90 : 70) + player * 2;
  const inp = emptyPlayerInput();
  inp.moveX = Math.cos(a);
  inp.moveY = Math.sin(a);
  inp.aimX = Math.cos(a * 1.7);
  inp.aimY = Math.sin(a * 1.7);
  inp.fire = tick % 3 !== 0;
  inp.dash = tick % 300 === player * 150;
  return inp;
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

const waitFor = async (cond: () => boolean, ms = 9000): Promise<void> => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};

interface Controllers {
  host: OnlineController;
  guest: OnlineController;
  hub: FakeRelayHub;
}

async function makeControllers(guestBuildId?: string): Promise<Controllers> {
  const hub = new FakeRelayHub();
  FakeWsEnd.hub = hub;
  const hostPc = new FakePeerConnection();
  const guestPc = new FakePeerConnection();
  hostPc.linked = guestPc;
  guestPc.linked = hostPc;
  const host = new OnlineController("http://relay.test", "ABCDE", {
    pcFactory: () => hostPc as unknown as RTCPeerConnection,
  });
  await settle(); // host seated before the guest joins (role order matters)
  const guest = new OnlineController("http://relay.test", "ABCDE", {
    pcFactory: () => guestPc as unknown as RTCPeerConnection,
    ...(guestBuildId ? { buildId: guestBuildId } : {}),
  });
  await settle();
  return { host, guest, hub };
}

function drive(host: OnlineController, guest: OnlineController, rounds: number, startRound = 0): void {
  for (let r = 0; r < rounds; r++) {
    for (const c of [host, guest]) {
      const s = c.state;
      if (s) for (const p of s.players) if (p.hp <= 20) p.hp = 100;
    }
    host.tick(scriptedInput(0, startRound + r));
    guest.tick(scriptedInput(1, startRound + r));
  }
}

function equalize(host: OnlineController, guest: OnlineController): void {
  const hs = host.session;
  const gs = guest.session;
  if (!hs || !gs) return;
  if (hs.stepTick < gs.stepTick) host.tick(scriptedInput(0, 999_999));
  else if (gs.stepTick < hs.stepTick) guest.tick(scriptedInput(1, 999_999));
}

const realWebSocket = globalThis.WebSocket;

beforeEach(() => {
  globalThis.WebSocket = FakeWsEnd as unknown as typeof WebSocket;
});
afterEach(() => {
  globalThis.WebSocket = realWebSocket;
  FakeWsEnd.hub = null;
});

describe("online controller (N3/N4 gate)", () => {
  it("lobby flow: hello handshake, host start, both play in sync over WebRTC", async () => {
    const { host, guest } = await makeControllers();
    expect(host.isHost).toBe(true);
    expect(guest.isHost).toBe(false);
    expect(host.phase).toBe("ready");
    expect(guest.phase).toBe("ready");
    expect(host.start()).toBe(true);
    expect(host.session).not.toBeNull();
    await settle();
    expect(guest.session).not.toBeNull();
    expect(host.phase).toBe("playing");
    expect(guest.phase).toBe("playing");
    drive(host, guest, 1500);
    equalize(host, guest);
    expect(host.session?.stepTick).toBe(guest.session?.stepTick);
    expect(host.session?.desyncedAt).toBeNull();
    expect(guest.session?.desyncedAt).toBeNull();
    expect(hashWorld(host.state as never)).toBe(hashWorld(guest.state as never));
    expect(host.transportStatus).toBe("p2p");
    expect(guest.transportStatus).toBe("p2p");
  }, 60000);

  it("build mismatch is a hard stop: no start, no session", async () => {
    const { host, guest } = await makeControllers("proto-999");
    expect(host.phase).toBe("mismatch");
    expect(host.start()).toBe(false);
    expect(host.session).toBeNull();
    expect(guest.session).toBeNull();
  }, 60000);

  it("drop + rejoin: guest reconnects, host snapshot resyncs, the run continues in sync", async () => {
    const { host, guest, hub } = await makeControllers();
    expect(host.start()).toBe(true);
    await settle();
    drive(host, guest, 600);
    const tickBeforeDrop = host.session?.stepTick ?? 0;
    expect(tickBeforeDrop).toBeGreaterThan(400);

    hub.drop(1); // the guest's socket dies (network blip)
    await waitFor(() => host.phase === "peer-left" && guest.phase === "reconnecting");
    // The host's game freezes without the guest's inputs (lockstep stall).
    drive(host, guest, 30, 600);
    expect((host.session?.stepTick ?? 0) - tickBeforeDrop).toBeLessThan(30);

    // The guest's controller auto-reconnects (~1.5s), the relay re-seats it,
    // the host resyncs from its snapshot, and play resumes.
    await waitFor(() => host.phase === "playing" && guest.phase === "playing");
    expect(hub.ends.length).toBe(3); // a fresh socket was dialed
    await settle();
    drive(host, guest, 600, 630);
    equalize(host, guest);
    expect(host.session?.stepTick).toBe(guest.session?.stepTick);
    expect(host.session?.stepTick).toBeGreaterThan(tickBeforeDrop);
    expect(host.session?.desyncedAt).toBeNull();
    expect(guest.session?.desyncedAt).toBeNull();
    expect(hashWorld(host.state as never)).toBe(hashWorld(guest.state as never));
  }, 60000);
});
