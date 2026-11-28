import { describe, expect, it } from "vitest";
import { LockstepSession, type InputTransport } from "../src/net/session.js";
import type { NetCommand, NetMessage } from "../src/net/protocol.js";
import { hashWorld } from "../src/sim/step.js";
import { emptyPlayerInput, type PlayerInput, type WorldState } from "../src/sim/types.js";

/** In-memory transport pair. Delivery happens only when pump() is called, so tests
 *  control latency exactly. Optionally drops the first input message (the protocol's
 *  3-tick redundancy must self-heal it). */
class FakeTransport implements InputTransport {
  peer: FakeTransport | null = null;
  dropFirstInput = false;
  private dropped = false;
  private queue: NetMessage[] = [];
  private cb: ((m: NetMessage) => void) | null = null;
  send(msg: NetMessage): void {
    if (this.dropFirstInput && msg.type === "input" && !this.dropped) { this.dropped = true; return; }
    this.queue.push(msg);
  }
  onMessage(cb: (m: NetMessage) => void): void { this.cb = cb; }
  pump(): void { const q = this.queue.splice(0); for (const m of q) this.peer?.cb?.(m); }
}

function scriptedInput(player: number, tick: number): PlayerInput {
  const a = tick / (player === 0 ? 90 : 70) + player * 2;
  const inp = emptyPlayerInput();
  inp.moveX = Math.cos(a); inp.moveY = Math.sin(a);
  inp.aimX = Math.cos(a * 1.7); inp.aimY = Math.sin(a * 1.7);
  inp.fire = tick % 3 !== 0;
  inp.dash = tick % 300 === player * 150;
  inp.nuke = tick % 900 === 0;
  return inp;
}

function makePair(pumpEvery = 1) {
  const ta = new FakeTransport(); const tb = new FakeTransport();
  ta.peer = tb; tb.peer = ta;
  let portals = 0;
  const policy = (state: WorldState): NetCommand | null => {
    if (state.phase !== "shop") return null;
    // Exercise the shop verbs across visits: buy a stocked fate when
    // affordable, vault every few visits when affordable, else move on.
    const fateIdx = state.shopStock.findIndex((i) => i.itemId === "fate" && !i.sold);
    if (fateIdx >= 0 && state.shared.gems >= (state.shopStock[fateIdx]?.price ?? Infinity)) return { cmd: "shop", value: `buy:${fateIdx}` };
    portals++;
    if (portals % 3 === 0 && state.shared.gems >= 40) return { cmd: "shop", value: "leave:vault" };
    return { cmd: "shop", value: "leave:next" };
  };
  const host = new LockstepSession({ seed: 4242, localIndex: 0, transport: ta, commandPolicy: policy });
  const guest = new LockstepSession({ seed: 4242, localIndex: 1, transport: tb });
  for (const s of [host, guest]) for (const p of s.state.players) p.nukes = 1000;
  return { host, guest, ta, tb, pumpEvery, portalsSeen: () => portals };
}

function runRounds(pair: ReturnType<typeof makePair>, rounds: number, startTick = 0): void {
  const { host, guest, ta, tb, pumpEvery } = pair;
  for (let r = 0; r < rounds; r++) {
    const t = startTick + r;
    // Identical test-side life support on both worlds (keeps the run progressing).
    for (const s of [host, guest]) for (const p of s.state.players) if (p.hp <= 20) p.hp = 100;
    // Script by round index (identical on both sides) — keying off stepTick would
    // diverge if the two sessions ever stalled asymmetrically.
    host.advance(scriptedInput(0, t));
    guest.advance(scriptedInput(1, t));
    if (r % pumpEvery === pumpEvery - 1) { ta.pump(); tb.pump(); }
  }
  ta.pump(); tb.pump();
}

describe("lockstep gate (design §8)", () => {
  it("two worlds, fake transport with latency: identical hashes after 10,000 ticks, portals/fates/vault exercised", () => {
    const pair = makePair(1);
    runRounds(pair, 10000);
    expect(pair.host.stepTick).toBeGreaterThan(9000);
    expect(pair.host.stepTick).toBe(pair.guest.stepTick);
    expect(pair.portalsSeen()).toBeGreaterThanOrEqual(3);
    expect(pair.host.desyncedAt).toBeNull();
    expect(pair.guest.desyncedAt).toBeNull();
    expect(hashWorld(pair.host.state)).toBe(hashWorld(pair.guest.state));
  }, 60000);

  it("survives 4-round delivery latency and a dropped first input message (redundancy self-heals)", () => {
    const pair = makePair(4);
    pair.ta.dropFirstInput = true;
    runRounds(pair, 3000);
    expect(pair.host.stepTick).toBe(pair.guest.stepTick);
    expect(pair.host.desyncedAt).toBeNull();
    expect(hashWorld(pair.host.state)).toBe(hashWorld(pair.guest.state));
  }, 60000);

  it("competing decisions: both players choose the same portal differently — host wins the tie, the loser goes stale, worlds stay identical", () => {
    const ta = new FakeTransport(); const tb = new FakeTransport();
    ta.peer = tb; tb.peer = ta;
    let guestChoice = "leave:vault"; // the guest races the first shop with a different pick
    const hostPolicy = (state: WorldState): NetCommand | null => {
      if (state.phase === "shop") return { cmd: "shop", value: "leave:next" };
      return null;
    };
    const guestPolicy = (state: WorldState): NetCommand | null => {
      if (state.phase === "shop") return { cmd: "shop", value: guestChoice };
      return null;
    };
    const host = new LockstepSession({ seed: 4242, localIndex: 0, transport: ta, commandPolicy: hostPolicy });
    const guest = new LockstepSession({ seed: 4242, localIndex: 1, transport: tb, commandPolicy: guestPolicy });
    for (const s of [host, guest]) for (const p of s.state.players) p.nukes = 1000;

    let portalsResolved = 0;
    let wasChoice = false;
    let arenaAtFirstChoice = -1;
    for (let r = 0; r < 10000 && portalsResolved < 2; r++) {
      for (const s of [host, guest]) for (const p of s.state.players) if (p.hp <= 20) p.hp = 100;
      host.advance(scriptedInput(0, r));
      guest.advance(scriptedInput(1, r));
      ta.pump(); tb.pump();
      const inChoice = host.state.phase === "shop";
      if (inChoice && !wasChoice) arenaAtFirstChoice = host.state.arenaIndex;
      if (wasChoice && !inChoice) {
        portalsResolved++;
        // The host's "next" must have won BOTH times: combat in the next
        // arena — never the guest's stale "vault" (bonus_vault phase).
        expect(host.state.phase).toBe("combat");
        expect(host.state.arenaIndex).toBe(arenaAtFirstChoice + 1);
        expect(hashWorld(host.state)).toBe(hashWorld(guest.state));
        guestChoice = "leave:next"; // second shop: no race, fresh decision only
      }
      wasChoice = inChoice;
    }
    expect(portalsResolved).toBe(2);
    expect(host.desyncedAt).toBeNull();
    expect(guest.desyncedAt).toBeNull();
    expect(hashWorld(host.state)).toBe(hashWorld(guest.state));
  }, 60000);

  it("desync is detected by hash comparison and snapshot resync re-converges both worlds", () => {
    const pair = makePair(1);
    runRounds(pair, 600);
    expect(pair.host.desyncedAt).toBeNull();
    pair.guest.state.shared.gems += 7; // injected drift on one side only
    runRounds(pair, 300, 600);
    expect(pair.host.desyncedAt !== null || pair.guest.desyncedAt !== null).toBe(true);
    pair.host.sendResyncSnapshot();
    pair.ta.pump(); pair.tb.pump();
    expect(hashWorld(pair.host.state)).toBe(hashWorld(pair.guest.state)); // re-converged
    runRounds(pair, 600, 900);
    expect(pair.host.desyncedAt).toBeNull();
    expect(pair.guest.desyncedAt).toBeNull();
    expect(hashWorld(pair.host.state)).toBe(hashWorld(pair.guest.state));
  }, 60000);
});
