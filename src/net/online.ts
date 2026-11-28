// OnlineController — the lobby layer (design §3) that owns everything the
// LockstepSession deliberately doesn't: the hello/build handshake, the host's
// start signal, portal/fate clicks becoming commands, desync recovery, and
// reconnect. main.ts talks to this; the session stays a pure lockstep core.
import { BUILD_ID } from "./config.js";
import type { NetCommand, NetMessage } from "./protocol.js";
import { RtcTransport, type RtcStatus } from "./rtcTransport.js";
import { LockstepSession } from "./session.js";
import { RoomSocket } from "./signaling.js";
import type { PlayerInput, SimEvent, WorldState } from "../sim/types.js";

export type OnlinePhase =
  | "connecting"
  | "waiting" // in the room, no peer yet
  | "ready" // peer present, builds match — host may start
  | "playing"
  | "peer-left"
  | "reconnecting"
  | "mismatch"
  | "closed";

export interface OnlineControllerOptions {
  onPhase?: (phase: OnlinePhase, detail: string) => void;
  pcFactory?: (config: RTCConfiguration) => RTCPeerConnection;
  iceServers?: RTCIceServer[];
  /** Override for tests; defaults to the real BUILD_ID. */
  buildId?: string;
}

export class OnlineController {
  readonly room: RoomSocket;
  readonly transport: RtcTransport;
  session: LockstepSession | null = null;
  phase: OnlinePhase = "connecting";
  detail = "connecting to relay…";
  private readonly onPhase: OnlineControllerOptions["onPhase"];
  private readonly buildId: string;
  private peerPresent = false;
  private peerBuildOk = false;
  private pendingChoice: NetCommand | null = null;
  private disposed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(relayBase: string, code: string, opts: OnlineControllerOptions = {}) {
    this.onPhase = opts.onPhase;
    this.buildId = opts.buildId ?? BUILD_ID;
    this.room = new RoomSocket(relayBase, code);
    this.transport = new RtcTransport(this.room, {
      onStatus: () => this.refresh(),
      ...(opts.pcFactory ? { pcFactory: opts.pcFactory } : {}),
      ...(opts.iceServers ? { iceServers: opts.iceServers } : {}),
    });
    this.room.onSys((msg) => {
      if (msg.event === "role") this.refresh();
      if (msg.event === "peer-joined") {
        this.peerPresent = true;
        // (Re)introduce ourselves — also the rejoin path: the peer may be a
        // fresh page that has never seen our hello.
        this.room.sendNet({ type: "hello", build: this.buildId, version: 1 });
        if (this.session && this.room.role === "host") {
          // A peer (re)joined mid-run: re-converge from our snapshot (§5).
          this.session.sendResyncSnapshot();
          this.setPhase("playing", "partner rejoined — resynced from snapshot");
        } else if (this.session) {
          this.setPhase("playing", "reconnected — host snapshot resyncs the run");
        } else this.refresh();
      }
      if (msg.event === "peer-left") {
        this.peerPresent = false;
        this.peerBuildOk = false;
        if (this.session) this.setPhase("peer-left", "partner left — game frozen, waiting for rejoin");
        else this.refresh();
      }
      if (msg.event === "full") this.setPhase("closed", "that room is already full");
    });
    this.room.onNet((msg) => this.handleLobbyMessage(msg));
    this.room.onClose(() => {
      if (this.disposed) return;
      this.setPhase("reconnecting", "connection dropped — reconnecting…");
      this.scheduleReconnect();
    });
    this.room.onOpen(() => {
      if (this.phase === "reconnecting") this.refresh();
    });
  }

  get state(): WorldState | null {
    return this.session?.state ?? null;
  }

  get isHost(): boolean {
    return this.room.role === "host";
  }

  get transportStatus(): RtcStatus {
    return this.transport.status;
  }

  /** Host only: pick the seed, tell the guest, start the session. */
  start(): boolean {
    if (!this.isHost || this.session || !this.peerPresent) return false;
    if (!this.peerBuildOk) {
      this.setPhase("mismatch", "partner's build didn't check out — start blocked");
      return false;
    }
    const words = new Uint32Array(1);
    crypto.getRandomValues(words);
    const seed = (words[0] as number) % 1_000_000_007;
    // Session first: our transport must be listening before the guest's
    // session answers the start signal with its input prefill.
    this.createSession(seed);
    this.room.sendNet({ type: "start", seed });
    return true;
  }

  /** A portal/fate modal click in online mode becomes a lockstep command. */
  choose(cmd: NetCommand): void {
    this.pendingChoice = cmd;
  }

  /** One rendered frame's worth of online play: advance the session with the
   *  local player's input; returns the sim events to render/hear. */
  tick(local: PlayerInput): SimEvent[] {
    return this.session ? this.session.advance(local) : [];
  }

  leave(): void {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      this.room.sendNet({ type: "leave" });
    } catch {
      // Socket already gone.
    }
    this.transport.close();
    this.setPhase("closed", "left the room");
  }

  private handleLobbyMessage(msg: NetMessage): void {
    if (msg.type === "hello") {
      if (msg.build !== this.buildId || msg.version !== 1) {
        this.peerBuildOk = false;
        this.setPhase("mismatch", `partner is on a different build (${msg.build}) — update so both match (${this.buildId})`);
        return;
      }
      this.peerBuildOk = true;
      this.refresh();
    }
    if (msg.type === "start" && !this.session && this.room.role === "guest") {
      this.createSession(msg.seed);
    }
    if (msg.type === "leave" && this.session) {
      this.setPhase("peer-left", "partner left the run");
    }
  }

  private createSession(seed: number): void {
    this.session = new LockstepSession({
      seed,
      localIndex: this.isHost ? 0 : 1,
      transport: this.transport,
      commandPolicy: () => {
        const c = this.pendingChoice;
        this.pendingChoice = null;
        return c;
      },
      onDesync: () => {
        if (this.isHost && this.session) {
          this.session.sendResyncSnapshot();
          this.setPhase("playing", "desync detected — resynced from host snapshot");
        } else {
          this.setPhase("playing", "desync detected — waiting for host snapshot");
        }
      },
    });
    this.setPhase("playing", this.isHost ? "run started — you're player 1" : "run started — you're player 2");
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.disposed) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) this.room.reconnect();
    }, 1500);
  }

  private refresh(): void {
    if (this.session || this.phase === "mismatch" || this.phase === "closed") return;
    if (!this.peerPresent) {
      this.setPhase("waiting", this.isHost ? "room open — share the link, waiting for partner" : "in room — waiting for the host");
    } else if (this.peerBuildOk) {
      this.setPhase("ready", this.isHost ? "partner connected — press Start run" : "connected — waiting for the host to start");
    } else {
      this.setPhase("connecting", "partner here — checking builds…");
    }
  }

  private setPhase(phase: OnlinePhase, detail: string): void {
    this.phase = phase;
    this.detail = detail;
    this.onPhase?.(phase, detail);
  }
}
