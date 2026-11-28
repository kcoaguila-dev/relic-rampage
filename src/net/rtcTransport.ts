// InputTransport over a WebRTC DataChannel, with the room WebSocket as both
// the signaling channel and the fallback path (design §2, WebRTC-first).
//
// Each NetMessage is sent on exactly ONE path — the DataChannel while it is
// open, the relay otherwise — so a message can never arrive twice, and the
// lockstep session needs no dedupe beyond what it already does. The host
// always offers (no glare); the channel is ordered+reliable, matching
// lockstep's delivery assumptions.
import { NetMessageSchema, type NetMessage } from "./protocol.js";
import type { InputTransport } from "./session.js";
import type { RoomSocket, SignalMessage } from "./signaling.js";

export type RtcStatus = "waiting" | "connecting" | "p2p" | "relay" | "closed";

export interface RtcTransportOptions {
  iceServers?: RTCIceServer[];
  /** Injectable for tests; defaults to a real RTCPeerConnection. */
  pcFactory?: (config: RTCConfiguration) => RTCPeerConnection;
  onStatus?: (status: RtcStatus) => void;
}

const DEFAULT_ICE: RTCIceServer[] = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

export class RtcTransport implements InputTransport {
  private readonly room: RoomSocket;
  private readonly iceServers: RTCIceServer[];
  private readonly pcFactory: (config: RTCConfiguration) => RTCPeerConnection;
  private readonly onStatus: RtcTransportOptions["onStatus"];
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private dcOpen = false;
  private cb: ((msg: NetMessage) => void) | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private statusValue: RtcStatus = "waiting";

  constructor(room: RoomSocket, opts: RtcTransportOptions = {}) {
    this.room = room;
    this.iceServers = opts.iceServers ?? DEFAULT_ICE;
    this.pcFactory = opts.pcFactory ?? ((config) => new RTCPeerConnection(config));
    this.onStatus = opts.onStatus;
    this.room.onSignal((msg) => void this.handleSignal(msg));
    this.room.onSys((msg) => {
      if (msg.event === "peer-joined" && this.room.role === "host") {
        this.setStatus("connecting");
        void this.startNegotiation();
      }
      if (msg.event === "peer-left" && this.statusValue === "p2p") this.setStatus("relay");
    });
    this.room.onNet((msg) => this.cb?.(msg)); // fallback path, inbound
    this.room.onClose(() => this.setStatus("closed"));
  }

  get status(): RtcStatus {
    return this.statusValue;
  }

  send(msg: NetMessage): void {
    const data = JSON.stringify(msg);
    if (this.dcOpen && this.dc) {
      try {
        this.dc.send(data);
        return;
      } catch {
        // Channel died mid-send; fall through to the relay path.
        this.dcOpen = false;
      }
    }
    this.room.sendRaw(data);
  }

  onMessage(cb: (msg: NetMessage) => void): void {
    this.cb = cb;
  }

  close(): void {
    try {
      this.dc?.close();
    } catch {
      // Already closed.
    }
    try {
      this.pc?.close();
    } catch {
      // Already closed.
    }
    this.room.close();
  }

  private setStatus(s: RtcStatus): void {
    if (this.statusValue === s) return;
    this.statusValue = s;
    this.onStatus?.(s);
  }

  private ensurePc(): RTCPeerConnection {
    if (this.pc) return this.pc;
    const pc = this.pcFactory({ iceServers: this.iceServers });
    this.pc = pc;
    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        const msg: SignalMessage = { sig: "ice", candidate: ev.candidate.toJSON() };
        this.room.sendSignal(msg);
      }
    };
    pc.ondatachannel = (ev) => this.adoptChannel(ev.channel);
    return pc;
  }

  private adoptChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.onopen = () => {
      this.dcOpen = true;
      this.setStatus("p2p");
    };
    dc.onclose = () => {
      this.dcOpen = false;
      if (this.statusValue === "p2p") this.setStatus("relay");
    };
    dc.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }
      const net = NetMessageSchema.safeParse(parsed);
      if (net.success) this.cb?.(net.data);
    };
  }

  private async startNegotiation(): Promise<void> {
    const pc = this.ensurePc();
    if (!this.dc) this.adoptChannel(pc.createDataChannel("game", { ordered: true }));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (offer.sdp) this.room.sendSignal({ sig: "offer", sdp: offer.sdp });
  }

  private async handleSignal(msg: SignalMessage): Promise<void> {
    switch (msg.sig) {
      case "offer": {
        const pc = this.ensurePc();
        await pc.setRemoteDescription({ type: "offer", sdp: msg.sdp });
        await this.flushIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (answer.sdp) this.room.sendSignal({ sig: "answer", sdp: answer.sdp });
        break;
      }
      case "answer": {
        if (!this.pc) return;
        await this.pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
        await this.flushIce();
        break;
      }
      case "ice": {
        if (this.pc && this.pc.remoteDescription) {
          await this.pc.addIceCandidate(msg.candidate);
        } else this.pendingIce.push(msg.candidate);
        break;
      }
    }
  }

  private async flushIce(): Promise<void> {
    if (!this.pc) return;
    const queued = this.pendingIce.splice(0);
    for (const c of queued) await this.pc.addIceCandidate(c);
  }
}
