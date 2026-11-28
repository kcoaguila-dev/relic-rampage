// Deterministic lockstep session (design: docs/online-coop-design.md §4-5).
// Transport-agnostic: anything that can deliver NetMessages can drive it.
// No DOM, no sockets, no wall-clock, no Math.random — tick counters only.
import { createWorld, hashWorld, stepWorld } from "../sim/step.js";
import { restoreFromSnapshot } from "../sim/progression.js";
import { buyShopItem, leaveShop, rerollShop, toggleShopLock } from "../sim/shop.js";
import { toSnapshot } from "../sim/snapshot.js";
import { Rng } from "../sim/rng.js";
import { emptyInputFrame, type InputFrame, type PlayerInput, type RunSnapshot, type SimEvent, type WorldState } from "../sim/types.js";
import { decodeInput, encodeInput, type NetCommand, type NetMessage, type WireInput } from "./protocol.js";

export interface InputTransport {
  send(msg: NetMessage): void;
  onMessage(cb: (msg: NetMessage) => void): void;
}

export interface LockstepOptions {
  seed: number;
  localIndex: 0 | 1;
  delayTicks?: number; // input delay D (design default 5)
  transport: InputTransport;
  /** Decides shop actions when the shop opens (UI in N3, policy in tests). */
  commandPolicy?: (state: WorldState) => NetCommand | null;
  onDesync?: (tick: number) => void;
}

/** Apply one shop command value ("buy:<i>" | "reroll" | "lock:<i>" |
 *  "leave:next" | "leave:vault") to the world. Fail-closed on malformed
 *  values: unknown actions change nothing (and consume no RNG). */
export function applyShopCommand(state: WorldState, value: string, rng: Rng): void {
  const events: SimEvent[] = [];
  if (value === "reroll") { rerollShop(state, rng); return; }
  if (value === "leave:next" || value === "leave:vault") { leaveShop(state, value === "leave:next" ? "next" : "vault", rng, events); return; }
  const [verb, arg] = value.split(":");
  const idx = Number(arg);
  if (!Number.isInteger(idx)) return;
  if (verb === "buy") buyShopItem(state, idx, events);
  else if (verb === "lock") toggleShopLock(state, idx);
}

const HASH_EVERY = 60;
/** Ticks between a choice being made and it applying, on every client. Must
 *  comfortably exceed real delivery latency: a client applies the earliest
 *  command it knows at its atTick, so a slower-arriving earlier command is
 *  the one race this constant has to outrun. */
const COMMAND_LEAD = 8;

export class LockstepSession {
  state: WorldState;
  /** Next tick to step (== state.tick while in sync). */
  stepTick = 0;
  desyncedAt: number | null = null;
  private readonly delay: number;
  private readonly localIndex: 0 | 1;
  private readonly transport: InputTransport;
  private readonly commandPolicy: LockstepOptions["commandPolicy"];
  private readonly onDesync: LockstepOptions["onDesync"];
  private readonly localInputs = new Map<number, WireInput>();
  private readonly remoteInputs = new Map<number, WireInput>();
  private nextLocalTick = 0;
  private readonly ownHashes = new Map<number, string>();
  private readonly remoteHashes = new Map<number, string>();
  private readonly pendingCommands: { cmd: NetCommand; atTick: number; mine: boolean }[] = [];
  private commandSentForTick = -1;

  constructor(opts: LockstepOptions) {
    this.state = createWorld(opts.seed, 2);
    this.delay = opts.delayTicks ?? 5;
    this.localIndex = opts.localIndex;
    this.transport = opts.transport;
    this.commandPolicy = opts.commandPolicy;
    this.onDesync = opts.onDesync;
    this.transport.onMessage((msg) => this.handleMessage(msg));
    this.prefill(this.delay);
  }

  /** Pre-send empty inputs for the first D ticks so stepping can begin immediately. */
  private prefill(count: number): void {
    for (let i = 0; i < count; i++) {
      const w = encodeInput(this.nextLocalTick, emptyInputFrame(0, 1).players[0] as PlayerInput);
      this.localInputs.set(this.nextLocalTick, w);
      this.broadcastAround(this.nextLocalTick);
      this.nextLocalTick++;
    }
  }

  /** Every input is broadcast at least once, with the previous 2 as redundancy
   *  (design §4.2). The window is anchored at the NEW tick — anchoring at the
   *  latest keys would silently drop the earliest prefill ticks and deadlock
   *  the session at tick 0 (caught by the N1 gate test). */
  private broadcastAround(tick: number): void {
    const frames: WireInput[] = [];
    for (let t = tick - 2; t <= tick; t++) { const w = this.localInputs.get(t); if (w) frames.push(w); }
    if (frames.length) this.transport.send({ type: "input", frames });
  }

  private handleMessage(msg: NetMessage): void {
    switch (msg.type) {
      case "input":
        for (const f of msg.frames) if (!this.remoteInputs.has(f.t)) this.remoteInputs.set(f.t, f);
        break;
      case "hash": {
        this.remoteHashes.set(msg.tick, msg.hash);
        const own = this.ownHashes.get(msg.tick);
        if (own !== undefined && own !== msg.hash) this.flagDesync(msg.tick);
        break;
      }
      case "command":
        this.pendingCommands.push({ cmd: { cmd: msg.cmd, value: msg.value }, atTick: msg.atTick, mine: false });
        break;
      case "snapshot":
        this.applyResync(msg.snap);
        break;
      default:
        break; // hello/start/leave are handled by the lobby layer (N2/N3), not the session
    }
  }

  private flagDesync(tick: number): void {
    if (this.desyncedAt !== null) return;
    this.desyncedAt = tick;
    this.onDesync?.(tick);
  }

  /** Submit the local player's input for the next unsent tick, then step as far as
   *  both players' inputs allow. Returns events from all ticks stepped this call. */
  advance(localInput: PlayerInput): SimEvent[] {
    const w = encodeInput(this.nextLocalTick, localInput);
    this.localInputs.set(this.nextLocalTick, w);
    this.broadcastAround(this.nextLocalTick);
    this.nextLocalTick++;
    const events: SimEvent[] = [];
    while (this.localInputs.has(this.stepTick) && this.remoteInputs.has(this.stepTick)) {
      // Choice phases are lockstep barriers (design §4.3): a command applies at
      // exactly its atTick boundary on every client. With no command in hand we
      // stall rather than step past a boundary we cannot yet honor — applying a
      // late command even one tick late forks the RNG and the worlds diverge.
      if (this.state.phase === "shop") {
        this.dropStaleCommands();
        this.maybeSendCommand();
        const dueIdx = this.dueCommandIndex();
        if (dueIdx >= 0) {
          const pc = this.pendingCommands[dueIdx] as { cmd: NetCommand; atTick: number; mine: boolean };
          this.pendingCommands.splice(dueIdx, 1);
          const rng = Rng.fromState(this.state.rngState);
          applyShopCommand(this.state, pc.cmd.value, rng);
          this.state.rngState = rng.state;
        } else if (this.pendingCommands.length === 0) break; // wait for the decider
        // A queued-but-not-due command is safe to step toward: the loop-top
        // check applies it the moment stepTick reaches its atTick.
      } else this.commandSentForTick = -1;
      const frame: InputFrame = emptyInputFrame(this.stepTick, 2);
      const mine = this.localInputs.get(this.stepTick) as WireInput;
      const theirs = this.remoteInputs.get(this.stepTick) as WireInput;
      // Mine always fills my own player slot, theirs the other — a ternary swap
      // here inverted the guest's controls (caught by the N1 gate test).
      const pMine = frame.players[this.localIndex]; const pTheirs = frame.players[1 - this.localIndex];
      if (pMine) Object.assign(pMine, decodeInput(mine));
      if (pTheirs) Object.assign(pTheirs, decodeInput(theirs));
      events.push(...stepWorld(this.state, frame));
      this.stepTick++;
      this.maybeSendHash();
    }
    return events;
  }

  private maybeSendHash(): void {
    if (this.state.tick % HASH_EVERY !== 0 || this.ownHashes.has(this.state.tick)) return;
    const h = hashWorld(this.state);
    this.ownHashes.set(this.state.tick, h);
    this.transport.send({ type: "hash", tick: this.state.tick, hash: h });
    const remote = this.remoteHashes.get(this.state.tick);
    if (remote !== undefined && remote !== h) this.flagDesync(this.state.tick);
  }

  /** Either player may decide a choice phase (design §10.3). If both decide in
   *  the same window, both clients must pick the SAME winner or the worlds
   *  fork: earliest atTick wins, ties go to the host player's command. Each
   *  client can compute this identically — it knows its own index and which
   *  pending commands are its own. A command that lost stays queued but goes
   *  stale (dropStaleCommands) and can never poison a later phase. */
  private dueCommandIndex(): number {
    let best = -1;
    let bestOrigin = Infinity;
    for (let i = 0; i < this.pendingCommands.length; i++) {
      const pc = this.pendingCommands[i] as { cmd: NetCommand; atTick: number; mine: boolean };
      if (pc.atTick > this.stepTick) continue;
      const origin = pc.mine ? this.localIndex : 1 - this.localIndex;
      if (best < 0 || pc.atTick < (this.pendingCommands[best] as { atTick: number }).atTick || (pc.atTick === (this.pendingCommands[best] as { atTick: number }).atTick && origin < bestOrigin)) {
        best = i;
        bestOrigin = origin;
      }
    }
    return best;
  }

  private dropStaleCommands(): void {
    for (let i = this.pendingCommands.length - 1; i >= 0; i--) {
      if ((this.pendingCommands[i] as { atTick: number }).atTick < this.stepTick - COMMAND_LEAD) {
        this.pendingCommands.splice(i, 1);
      }
    }
  }

  private maybeSendCommand(): void {
    if (!this.commandPolicy) return;
    if (this.state.phase !== "shop") return;
    if (this.commandSentForTick === this.state.tick) return;
    if (this.pendingCommands.length > 0) return; // a decision for this phase is already in hand
    const cmd = this.commandPolicy(this.state);
    if (!cmd) return;
    this.commandSentForTick = this.state.tick;
    const atTick = this.stepTick + COMMAND_LEAD;
    this.pendingCommands.push({ cmd, atTick, mine: true });
    this.transport.send({ type: "command", cmd: cmd.cmd, value: cmd.value, atTick });
  }

  /** Resync: broadcast a snapshot AND apply it locally too. RunSnapshot is a
   *  run-level checkpoint (economy, tiers, fates, RNG), not a live-world capture —
   *  restoring rebuilds the current arena deterministically. Both sides restoring
   *  the SAME snapshot is what re-converges the worlds: the run rewinds to an
   *  arena restart with run progress kept (design §5, corrected during N1). */
  sendResyncSnapshot(): void {
    const snap = toSnapshot(this.state);
    this.transport.send({ type: "snapshot", snap });
    this.applyResync(snap);
  }

  private applyResync(snap: RunSnapshot): void {
    this.state = restoreFromSnapshot(snap);
    this.resetToTick(snap.tick);
  }

  /** After a snapshot, both sides restart lockstep from the snapshot tick with a
   *  fresh input-delay prefill; everything past it is re-collected. */
  private resetToTick(tick: number): void {
    this.stepTick = tick;
    this.desyncedAt = null;
    this.localInputs.clear(); this.remoteInputs.clear();
    this.ownHashes.clear(); this.remoteHashes.clear();
    this.pendingCommands.length = 0;
    this.commandSentForTick = -1;
    this.nextLocalTick = tick;
    this.prefill(this.delay);
  }
}
