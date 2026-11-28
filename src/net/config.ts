// Online co-op URL parameters (the lobby in N3 reads these):
//   ?room=ABCDE&relay=wss://relic-rampage-relay.<you>.workers.dev
// No default relay is baked in — the relay URL belongs to whoever deployed
// it, so online play stays explicit opt-in via the link the host shares.

/** Build tag exchanged in the hello handshake. Lockstep across different
 *  builds is meaningless, so a mismatch is a hard stop (design §3). Bump
 *  this whenever the sim or the wire protocol changes incompatibly. */
export const BUILD_ID = "proto-1";

export interface OnlineParams {
  room: string | null;
  relay: string | null;
}

export function onlineParamsFromSearch(search: string): OnlineParams {
  const params = new URLSearchParams(search);
  const room = params.get("room");
  const relay = params.get("relay");
  return {
    room: room ? room.toUpperCase() : null,
    relay: relay && relay.length > 0 ? relay : null,
  };
}

/** Both params present and the code well-formed → this page load is an online join/host. */
export function isOnlineLaunch(p: OnlineParams): boolean {
  return p.room !== null && /^[A-Z0-9]{4,8}$/.test(p.room) && p.relay !== null;
}
