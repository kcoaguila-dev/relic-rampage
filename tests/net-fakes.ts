// Shared fakes for the online tests: a relay hub running the REAL RoomCore,
// a fake WebSocket end, and a fake RTCPeerConnection pair. Delivery after the
// open handshake is synchronous (like the N1 gate's pump) so synchronous test
// loops never have to yield to the microtask queue.
import { RoomCore } from "../relay/src/room-core.js";

export class FakeWsEnd {
  static hub: FakeRelayHub | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  private closed = false;

  constructor(_url: string) {
    FakeWsEnd.hub?.connect(this);
  }
  send(data: string): void {
    if (!this.closed) FakeWsEnd.hub?.route(this, data);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    FakeWsEnd.hub?.disconnect(this);
    queueMicrotask(() => this.onclose?.());
  }
  deliverNow(data: string): void {
    this.onmessage?.({ data });
  }
  fireOpen(beforeOpen: () => void): void {
    queueMicrotask(() => {
      beforeOpen();
      this.onopen?.();
    });
  }
}

export class FakeRelayHub {
  readonly core = new RoomCore();
  readonly ends: FakeWsEnd[] = [];
  gameMessages = 0; // forwarded payloads that are not signaling/sys
  private ids = new Map<FakeWsEnd, string>();
  private seq = 0;

  connect(end: FakeWsEnd): void {
    const id = `end-${this.seq++}`;
    this.ids.set(end, id);
    this.ends.push(end);
    // Attach-time sends (role, peer-joined) must not reach the end before its
    // owner has installed handlers — queue them until the open microtask,
    // exactly like a real socket's network latency. After that, synchronous.
    let ready = false;
    const queued: string[] = [];
    this.core.attach(id, {
      send: (d) => {
        if (ready) end.deliverNow(d);
        else queued.push(d);
      },
      close: () => end.close(),
    });
    end.fireOpen(() => {
      ready = true;
      for (const d of queued.splice(0)) end.deliverNow(d);
    });
  }
  route(from: FakeWsEnd, data: string): void {
    const id = this.ids.get(from);
    if (!id) return;
    if (!data.includes('"sig"')) this.gameMessages++;
    this.core.handleMessage(id, data);
  }
  disconnect(end: FakeWsEnd): void {
    const id = this.ids.get(end);
    if (id) this.core.detach(id);
  }
  /** Simulate a network drop of the i-th connected end. */
  drop(index: number): void {
    this.ends[index]?.close();
  }
}

export class FakeDataChannel {
  label = "";
  readyState: "connecting" | "open" | "closed" = "connecting";
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  peerChannel: FakeDataChannel | null = null;
  sentCount = 0;

  send(data: string): void {
    if (this.readyState !== "open") throw new Error("channel not open");
    this.sentCount++;
    this.peerChannel?.onmessage?.({ data });
  }
  close(): void {
    this.readyState = "closed";
    this.onclose?.();
  }
  openBoth(): void {
    for (const ch of [this, this.peerChannel]) {
      if (ch && ch.readyState === "connecting") {
        ch.readyState = "open";
        ch.onopen?.();
      }
    }
  }
}

export class FakePeerConnection {
  onicecandidate: ((ev: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null = null;
  ondatachannel: ((ev: { channel: FakeDataChannel }) => void) | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  addedCandidates: RTCIceCandidateInit[] = [];
  linked: FakePeerConnection | null = null;
  neverConnects = false;
  private createdChannel: FakeDataChannel | null = null;
  private pendingChannel: FakeDataChannel | null = null;

  createDataChannel(label: string): FakeDataChannel {
    const local = new FakeDataChannel();
    local.label = label;
    const remote = new FakeDataChannel();
    remote.label = label;
    local.peerChannel = remote;
    remote.peerChannel = local;
    this.createdChannel = local;
    if (this.linked) this.linked.pendingChannel = remote;
    return local;
  }
  async createOffer(): Promise<{ type: "offer"; sdp: string }> {
    return { type: "offer", sdp: "fake-offer" };
  }
  async createAnswer(): Promise<{ type: "answer"; sdp: string }> {
    return { type: "answer", sdp: "fake-answer" };
  }
  async setLocalDescription(_desc: { type: string; sdp: string }): Promise<void> {
    queueMicrotask(() =>
      this.onicecandidate?.({
        candidate: { toJSON: () => ({ candidate: "candidate:fake", sdpMid: "0", sdpMLineIndex: 0 }) },
      }),
    );
  }
  async setRemoteDescription(desc: { type: string; sdp: string }): Promise<void> {
    this.remoteDescription = desc;
    if (this.neverConnects) return;
    if (desc.type === "offer" && this.pendingChannel) {
      const ch = this.pendingChannel;
      this.pendingChannel = null;
      this.ondatachannel?.({ channel: ch });
      ch.openBoth();
    }
    if (desc.type === "answer") this.createdChannel?.openBoth();
  }
  async addIceCandidate(c: RTCIceCandidateInit): Promise<void> {
    this.addedCandidates.push(c);
  }
  close(): void {}
}
