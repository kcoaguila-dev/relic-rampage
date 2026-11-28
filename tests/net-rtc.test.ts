import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakePeerConnection, FakeRelayHub, FakeWsEnd } from "./net-fakes.js";
import { RoomSocket } from "../src/net/signaling.js";
import { RtcTransport } from "../src/net/rtcTransport.js";
import { LockstepSession } from "../src/net/session.js";
import type { NetCommand } from "../src/net/protocol.js";
import { hashWorld } from "../src/sim/step.js";
import { emptyPlayerInput, type PlayerInput, type WorldState } from "../src/sim/types.js";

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

interface OnlinePair {
  host: LockstepSession;
  guest: LockstepSession;
  hostTransport: RtcTransport;
  guestTransport: RtcTransport;
  hub: FakeRelayHub;
  hostPc: FakePeerConnection;
  guestPc: FakePeerConnection;
}

async function makeOnlinePair(neverConnects: boolean): Promise<OnlinePair> {
  const hub = new FakeRelayHub();
  FakeWsEnd.hub = hub;
  const hostPc = new FakePeerConnection();
  const guestPc = new FakePeerConnection();
  hostPc.linked = guestPc;
  guestPc.linked = hostPc;
  hostPc.neverConnects = neverConnects;
  guestPc.neverConnects = neverConnects;

  // Host first, and let its socket settle (role assigned) before the guest
  // joins — the host's transport keys negotiation off role + peer-joined.
  const hostRoom = new RoomSocket("http://relay.test", "ABCDE");
  const hostTransport = new RtcTransport(hostRoom, {
    pcFactory: () => hostPc as unknown as RTCPeerConnection,
  });
  await settle();
  const guestRoom = new RoomSocket("http://relay.test", "ABCDE");
  const guestTransport = new RtcTransport(guestRoom, {
    pcFactory: () => guestPc as unknown as RTCPeerConnection,
  });
  const policy = (state: WorldState): NetCommand | null => {
    if (state.phase === "portal_choice") return { cmd: "portal", value: "next" };
    if (state.phase === "fate_temple") {
      const offer = state.fateOffers[0];
      return offer ? { cmd: "fate", value: offer } : null;
    }
    return null;
  };
  const host = new LockstepSession({ seed: 777, localIndex: 0, transport: hostTransport, commandPolicy: policy });
  const guest = new LockstepSession({ seed: 777, localIndex: 1, transport: guestTransport });
  await settle(); // socket open, roles, peer-joined, SDP/ICE exchange
  return { host, guest, hostTransport, guestTransport, hub, hostPc, guestPc };
}

function runRounds(pair: OnlinePair, rounds: number): void {
  for (let r = 0; r < rounds; r++) {
    for (const s of [pair.host, pair.guest]) {
      for (const p of s.state.players) if (p.hp <= 20) p.hp = 100;
    }
    pair.host.advance(scriptedInput(0, r));
    pair.guest.advance(scriptedInput(1, r));
  }
}

/** With instant delivery the second mover ends one tick ahead; step the
 *  laggard once more so both worlds sit at the same tick for comparison. */
function equalize(pair: OnlinePair): void {
  if (pair.host.stepTick < pair.guest.stepTick) pair.host.advance(scriptedInput(0, 999_999));
  else if (pair.guest.stepTick < pair.host.stepTick) pair.guest.advance(scriptedInput(1, 999_999));
}

const realWebSocket = globalThis.WebSocket;

beforeEach(() => {
  globalThis.WebSocket = FakeWsEnd as unknown as typeof WebSocket;
});
afterEach(() => {
  globalThis.WebSocket = realWebSocket;
  FakeWsEnd.hub = null;
});

describe("online transports (N2 gate)", () => {
  it("WebRTC path: sessions sync over the DataChannel, relay carries ~no game traffic", async () => {
    const pair = await makeOnlinePair(false);
    expect(pair.hostTransport.status).toBe("p2p");
    expect(pair.guestTransport.status).toBe("p2p");
    // ICE candidates were exchanged through the room socket (queued pre-offer on the guest, then flushed).
    expect(pair.hostPc.addedCandidates.length).toBeGreaterThanOrEqual(1);
    expect(pair.guestPc.addedCandidates.length).toBeGreaterThanOrEqual(1);
    const relayedBefore = pair.hub.gameMessages;
    runRounds(pair, 3000);
    equalize(pair);
    expect(pair.host.stepTick).toBe(pair.guest.stepTick);
    expect(pair.host.stepTick).toBeGreaterThan(2500);
    expect(pair.host.desyncedAt).toBeNull();
    expect(pair.guest.desyncedAt).toBeNull();
    expect(hashWorld(pair.host.state)).toBe(hashWorld(pair.guest.state));
    // After the channel opened, gameplay went peer-to-peer: the relay saw at
    // most the handful of inputs sent before negotiation finished.
    expect(pair.hub.gameMessages - relayedBefore).toBeLessThan(50);
  }, 60000);

  it("fallback path: when P2P never connects, the WS relay carries the game and sessions still sync", async () => {
    const pair = await makeOnlinePair(true);
    expect(pair.hostTransport.status).not.toBe("p2p");
    runRounds(pair, 3000);
    equalize(pair);
    expect(pair.host.stepTick).toBe(pair.guest.stepTick);
    expect(pair.host.stepTick).toBeGreaterThan(2500);
    expect(pair.host.desyncedAt).toBeNull();
    expect(hashWorld(pair.host.state)).toBe(hashWorld(pair.guest.state));
    expect(pair.hub.gameMessages).toBeGreaterThan(1000);
  }, 60000);
});
