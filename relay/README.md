# Relic Rampage co-op relay

Matchmaker + fallback relay for online co-op (design: `../docs/online-coop-design.md`).
A Cloudflare Worker routes each room code to one Durable Object; the DO seats
two players and forwards their messages verbatim. Gameplay normally flows
peer-to-peer over a WebRTC DataChannel — the room socket only introduces the
players (signaling) and carries traffic as a fallback when P2P can't connect.
WebSocket Hibernation means idle rooms cost nothing; the SQLite-backed DO
class keeps this on the Workers **Free** plan.

## Deploy (one time, needs the repo owner's Cloudflare account)

```sh
cd relay
npm install
npx wrangler login     # opens a browser — sign in / create a free account
npx wrangler deploy
```

Wrangler prints the live URL, e.g. `https://relic-rampage-relay.<you>.workers.dev`.
The game connects with that URL as a parameter:

```
https://kcoaguila-dev.github.io/relic-rampage/?room=ABCDE&relay=wss://relic-rampage-relay.<you>.workers.dev
```

## Local dev

```sh
npm run dev   # wrangler dev — same Worker+DO on http://localhost:8787
```

## Layout

- `src/room-core.ts` — all room logic (seats, verbatim forwarding, sys events).
  Pure TypeScript, unit-tested by the game's vitest suite (`tests/net-relay.test.ts`).
- `src/index.ts` — the thin Workers adapter (routing + Durable Object shell).
- `src/workers.d.ts` — the slice of the Workers runtime used, declared locally.
