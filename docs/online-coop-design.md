# Online Co-op — Design (v1: deterministic lockstep)

Status: N1–N4 BUILT (2026-11-28). N1: protocol + lockstep session, gate-tested
headless. N2: relay (Worker + Durable Object) + WebRTC-first client transports,
gate-tested against fakes, and the relay itself verified live under
`wrangler dev` with real WebSocket clients (8/8 checks). N3: OnlineController
(hello/build handshake, host start, clicks→commands) + lobby UI + main.ts
wiring. N4: reconnect — auto-redial, transport teardown, host snapshot resync;
drop+rejoin gate-tested end to end. What remains is deployment (needs Kazuo's
Cloudflare account, `relay/README.md`) and the N5 live two-browser playtest.
Author: Muse, 2026-11-28. Decision owner: Kazuo.

## 1. Summary

Add 2-player online co-op to Relic Rampage using **deterministic lockstep**: every
client runs the identical simulation locally; only player *inputs* travel the network.
This works because the sim was built pure and deterministic from Phase 0:

- `stepWorld(state, input)` (`src/sim/step.ts`) consumes one `InputFrame` per tick —
  it does not care where an input came from.
- All randomness flows from the seeded SFC32 PRNG in `WorldState.rngState`.
- `hashWorld(state)` (`src/sim/step.ts`) fingerprints the whole world — free desync detection.
- `toSnapshot` / `restoreFromSnapshot` (`src/sim/snapshot.ts`, `src/sim/progression.ts`)
  already serialize/restore a full run (Zod-validated, FNV-checksummed) — free resync.

**The sim (`src/sim/`, `src/data/`) requires zero changes.** All new code lives in a
new `src/net/` layer, the relay server, and lobby UI in `index.html` / `src/main.ts`.

Non-goals for v1: rollback netcode, 3–4 players online, matchmaking, voice/text chat,
spectating, ranked anything. (Lockstep scales to 4P mechanically, but the session moves
at the slowest player's pace; ship 2P first.)

## 2. Roles and transport

- **Transport: WebRTC-first** (decided 2026-11-28, replacing the WS-relay-first
  sketch). Gameplay inputs travel peer-to-peer over an ordered, reliable
  RTCDataChannel. The room WebSocket only introduces the players (SDP/ICE
  signaling) and carries gameplay as a fallback when P2P cannot connect — each
  message is sent on exactly one path (channel if open, else relay), so nothing
  arrives twice. Why not relay-only: on the Workers free plan, incoming WS
  messages to a Durable Object bill at 20:1 against 100k requests/day, so pure
  relay caps out at roughly 14 room-hours/day (3-tick batched inputs). P2P
  traffic never touches Cloudflare; the fallback for un-punchable NATs beyond
  the WS path is Cloudflare TURN (1,000 GB/month free egress; our stream is a
  few KB/s), wired later only if real play demands it. STUN is free/unlimited
  (`stun:stun.cloudflare.com:3478`).
- **Relay server**: a dumb WebSocket forwarder (Cloudflare Worker + Durable
  Object, one object per room, `relay/` in this repo). It never sees game
  state; it seats two players and forwards everything verbatim — signaling and
  NetMessages alike. WebSocket Hibernation makes idle rooms free. The room
  logic is a pure `RoomCore` (`relay/src/room-core.ts`), unit-tested headless;
  the DO is a thin adapter over it. Client side: `src/net/signaling.ts`
  (RoomSocket + demux), `src/net/rtcTransport.ts` (DataChannel + fallback),
  `src/net/wsTransport.ts` (relay-only transport).
- **Host**: the player who creates the room. Owns the seed, sends the `start`
  message, and is the snapshot authority for resyncs. (Simulation-wise the host is
  not special — lockstep is symmetric.)
- **Guest**: joins with a room code, receives seed + build version, confirms ready.

URL shape: `?room=ABCDE&relay=wss://<relay-host>` joins a room (parsed by
`src/net/config.ts`); lobby UI in-page (no router). The existing
`?players=N` local co-op mode is untouched and remains the offline path.

## 3. Session flow

1. Host clicks "Create online room" → relay creates room, returns a 4-letter code.
2. Host shares the link (`https://kcoaguila-dev.github.io/relic-rampage/?room=ABCDE&relay=wss://…`) or the code.
3. Guest opens the link → joins room → both clients exchange `hello`:
   `{ build: <git sha>, version: 1 }`. **Build mismatch = hard stop** with a clear
   message (deterministic lockstep across different builds is meaningless).
4. Host clicks Start → relay broadcasts `start { seed, tick0 }`. Both clients call
   `createWorld(seed, 2)` — identical worlds, guaranteed by determinism tests.
5. Lockstep loop (§4) runs until the run ends, someone leaves, or a fatal desync (§5).
6. Disconnect mid-run: the remaining client pauses ("partner disconnected — waiting
   30s"), the relay holds the room; on reconnect the guest resyncs from a host
   snapshot (§5) and play resumes. After 30s the run ends to the summary screen.

## 4. Lockstep protocol

### 4.1 Input encoding

`PlayerInput` is 4 floats + 4 booleans. On the wire, per player per tick (~14 bytes):

```
{ t: <tick>, mx: i8, my: i8, ax: i16, ay: i16, b: bitmask(fire|dash|nuke|interact) }
```

Move/aim axes are quantized to int8/int16 on send and dequantized on receipt.
**Quantization is part of the protocol, not an approximation**: the local player's
own input is quantized through the same encode/decode path before entering the sim,
so every client feeds bit-identical inputs into `stepWorld`.

### 4.2 Delay and scheduling

- **Input delay D = 5 ticks (~83ms)** at start, adjustable 3–8 by measured RTT
  (re-negotiated only at arena boundaries to keep both clients in agreement).
- Each client samples its local input for tick `T + D` and broadcasts it immediately.
- A client may step tick `T` only when it holds *both* players' inputs for `T`.
  Otherwise it waits (render continues; sim stalls — the classic lockstep hitch).
- Inputs are sent redundantly: each message carries the last 3 ticks of inputs, so a
  single dropped packet self-heals without a retransmission round-trip. WebSocket is
  TCP (ordered, reliable), so this is belt-and-braces for the relay hop only.
- Stall policy: if a partner input is missing for > 250ms, show "waiting for
  partner…" and freeze; if > 5s, treat as disconnect (§3.6).

### 4.3 Synced commands (the one real refactor)

Portal and Fate choices are currently applied immediately from UI callbacks in
`main.ts` (`choosePortal` / `chooseFate` with `Rng.fromState(state.rngState)`).
In lockstep, an out-of-band state mutation on one client is an instant desync.
Therefore, in online mode:

- Any player may click a portal/Fate option. The click becomes a **command message**
  `{ cmd: "portal"|"fate", value, atTick }` broadcast to all clients.
- All clients apply the command at the same sim boundary (immediately after stepping
  tick `atTick`), using the existing `Rng.fromState(state.rngState)` pattern.
  **Barrier semantics (proven in N1):** choice phases are lockstep barriers — a
  client with no command in hand stalls instead of stepping, because applying a
  choice even one tick late forks the RNG stream and the worlds diverge (the
  first N1 gate run caught exactly this). The decider sets `atTick = stepTick + 8`,
  comfortably past the peer's stall point — the
  RNG state is part of the world, so identical application is deterministic.
- While `phase` is `portal_choice` / `fate_temple`, combat is paused by the phase
  machine — but the tick counter still advances and `loadArena` derives spawn
  timing from it, so command timing is NOT forgiving: apply on
  receipt, then hash-check (§5) before resuming combat.

## 5. Desync detection and resync

- Every 60 ticks (1s), each client broadcasts `hash { tick, hash: hashWorld(state) }`.
- On mismatch: play freezes, host sends `snapshot { snap: toSnapshot(state) }`
  (existing Zod + FNV validation on receipt — a corrupt snapshot fails closed).
  **Correction (found during N1):** RunSnapshot is a *run-level* checkpoint —
  economy, tiers, fates, RNG state — not a live-world capture; restoring rebuilds
  the current arena deterministically and resets player HP. So resync means
  **both** sides (host included) restore the same snapshot: the run rewinds to an
  arena restart with run progress kept, and lockstep resumes from the snapshot's
  tick. A mid-arena exact-state resync would need a full world serializer, which
  v1 deliberately does not build. Snapshot cadence is low (only on mismatch), so
  its JSON size (~tens of KB) is fine.
- Three mismatches within one run → session ends with "connection unstable" rather
  than resync-looping forever.

### 5.1 Known determinism risks (accepted, mitigated by §5)

- **Cross-engine float drift**: `Math.sin` / `cos` / `hypot` precision is
  implementation-defined; Chrome vs Firefox clients may diverge slowly over
  thousands of ticks. Same-engine pairs are bit-stable in practice. The hash +
  resync net makes drift a hitch, not a death. (A fixed-point rewrite of the sim
  would eliminate this and is explicitly out of scope.)
- **Version skew**: handled by the build handshake (§3.3).
- The render/audio layers use `Math.random()` / wall-clock time (synth, particles)
  — they never feed the sim, so they cannot cause desyncs. The 4 AI-debuggability
  rules (sim purity) are preserved by construction: `src/net/` imports the sim,
  never the reverse.

## 6. Client structure

```
src/net/
  protocol.ts   — message types, input encode/decode (quantization), Zod schemas
  relay.ts      — WebSocket client: connect, reconnect, room join
  session.ts    — lockstep state machine: input buffers, delay management,
                  hash cadence, command queue, resync orchestration
```

`main.ts` changes: when `?room=` is present (or a room was created in the lobby),
the fixed-timestep loop asks `session.ts` for the next `InputFrame` instead of
`input.poll(...)` directly. `InputManager` is unchanged — `session` calls its
`poll()` to obtain the local player's input, quantizes it, and merges it with the
remote player's input for the tick being stepped. Touch and gamepad inputs flow
through the same `poll()` path, so phone + online works with no extra code.

Lobby UI: minimal DOM in `index.html` (Create room / Join with code / status line),
styled like the existing settings panel. No framework, no new dependencies client-side.

## 7. Relay sketch (Cloudflare option)

- One Worker: `GET /room` (create, returns code), WebSocket upgrade per room code.
- One Durable Object per room: holds the 2 sockets, forwards every message to the
  other member, tracks presence for the 30s reconnect window.
- No persistence, no game state, no accounts. Estimated ~200 lines total.

## 8. Testing plan

1. **Headless lockstep test** (Vitest): two `WorldState`s from one seed, fed by a
   fake transport with artificial delay/reordering; assert identical `hashWorld`
   after 10,000 ticks including portal/fate commands. This is the gate test —
   it proves the protocol without any network.
2. **Desync injection test**: corrupt one input on one side, assert the hash
   check fires and the snapshot resync restores identical hashes.
3. **Quantization test**: encode/decode round-trip is lossless for the quantized
   domain; local and remote paths produce identical `PlayerInput`s.
4. **Manual**: two browser windows (or browser + Kazuo's phone) on the real relay.

## 9. Build order (each step independently shippable/testable)

| Step | Work | Gate |
|---|---|---|
| N1 | `protocol.ts` + `session.ts` + headless lockstep test with fake transport | ✅ Done — Tests 1–3 green, no UI |
| N2 | Relay (Cloudflare Worker + DO) + WebRTC/WS client transports | ✅ Code done — gate tests green (below); deploy pending Kazuo's Cloudflare account |
| N3 | `main.ts` integration + lobby UI | ✅ Done — controller gate tests green (below); full run in 2 windows is the N5 check |
| N4 | Disconnect/reconnect handling (hash cadence + resync already landed in N1) | ✅ Done — drop+rejoin gate test green (below) |
| N5 | Polish: ping display, delay auto-tune, error messages | Kazuo + a partner complete a run |

N5 also owns: the victory screen (added to local play 2026-11-28 — Act 3
completion now pauses on a CAMPAIGN COMPLETE choice) is not yet a lockstep
barrier. Online sessions will step through the victory phase unsynchronised
if a run ever gets there; give it the portal/fate command treatment (a
"victory" command with continue/end values) before any real online campaign
attempt. Local play is unaffected.

N3/N4 gates (tests/net-online.test.ts): two OnlineControllers over the fake
relay/RTC pair complete the lobby flow (hello → ready → host start → playing,
hash-identical, p2p status); a build-mismatched guest is a hard stop; a guest
socket drop freezes the host (lockstep stall), the guest auto-reconnects, the
host's snapshot resync re-converges both worlds and play continues in sync.
Three real bugs the gates caught: (1) transports must QUEUE game messages
that arrive before the session registers — the host's start makes the guest
create its session after the host's input prefill is already in flight, and
the 3-tick redundancy window can't recover ticks 0–2; (2) RoomSocket's
outbox must be cleared on reconnect — stale pre-drop inputs would otherwise
win the first-arrival race against post-resync inputs for the same ticks;
(3) either-player portal decisions can tie — the session now picks a
deterministic winner (earliest atTick, host wins ties) and drops the loser
as stale so it can never poison a later phase (§10.3 implemented as
either-player; host-only is a policy change away).

N2 gate (tests/net-rtc.test.ts, tests/net-relay.test.ts): two LockstepSessions
over the real RtcTransport + a fake RTCPeerConnection pair stay hash-identical
for 3,000 ticks with the relay carrying ~no game traffic; with P2P forced dead,
the same sessions sync over the WS relay path; RoomCore seating/forwarding/
hibernation-restore are unit-tested directly.

Rough size: N1 ~300 lines + tests, N2 ~250, N3 ~350, N4 ~200, N5 ~100. The sim diff is zero lines.

## 10. Decisions for Kazuo

1. **Hosting**: ✅ DECIDED 2026-11-28 — Cloudflare Worker + Durable Object,
   WebRTC-first (Kazuo: "do whats better"). Deployment needs his Cloudflare
   account (free); `relay/README.md` has the steps.
2. **Input delay**: fixed 5 ticks, or auto-tune 3–8 (recommended; slightly more code).
3. **Who may choose at portals**: ✅ IMPLEMENTED as either player (per the
   recommendation, under Kazuo's "do all the steps") — first decision wins,
   with a deterministic tie-break (earliest atTick, host wins ties) so
   simultaneous clicks can't fork the worlds. Host-only remains available as
   a policy change if Kazuo prefers it.
4. **Scope confirmation**: 2 players for v1 (recommended); 3–4P is a later step
   that reuses everything but punishes the whole session for one bad connection.
