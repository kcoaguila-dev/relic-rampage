// Live smoke test for the relay against `wrangler dev` (real Worker + real
// Durable Object + real WebSockets — the adapter code path, not fakes).
// Run: node verify-local.mjs   (with `npx wrangler dev --port 8787` running)
const BASE = "ws://localhost:8787/room/SMOKE1";
const HTTP = "http://localhost:8787/";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failures++;
};

function client() {
  const ws = new WebSocket(BASE);
  const log = [];
  ws.onmessage = (ev) => log.push(String(ev.data));
  return { ws, log };
}
const has = (log, pred) => log.some(pred);
const isSys = (event, extra = {}) => (m) => {
  try {
    const o = JSON.parse(m);
    return o.sig === "sys" && o.event === event && Object.entries(extra).every(([k, v]) => o[k] === v);
  } catch {
    return false;
  }
};

// Health route
const health = await fetch(HTTP).then((r) => r.text());
check("health route responds", health.includes("relay ok"));

const a = client();
await sleep(400);
check("first client seated as host", has(a.log, isSys("role", { role: "host" })));

const b = client();
await sleep(400);
check("second client seated as guest", has(b.log, isSys("role", { role: "guest" })));
check("both told peer-joined", has(a.log, isSys("peer-joined")) && has(b.log, isSys("peer-joined")));

a.ws.send(JSON.stringify({ sig: "offer", sdp: "v=0 fake-sdp" }));
b.ws.send(JSON.stringify({ type: "input", frames: [{ t: 1 }] }));
await sleep(400);
check("signaling forwarded host→guest verbatim", b.log.includes(JSON.stringify({ sig: "offer", sdp: "v=0 fake-sdp" })));
check("game message forwarded guest→host verbatim", a.log.includes(JSON.stringify({ type: "input", frames: [{ t: 1 }] })));

const c = client();
await sleep(400);
check("third client told room full", has(c.log, isSys("full")));

b.ws.close();
await sleep(500);
check("host told peer-left after guest disconnects", has(a.log, isSys("peer-left")));

a.ws.close();
c.ws.close();
console.log(failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
