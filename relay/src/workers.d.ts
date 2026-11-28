// The slice of the Cloudflare Workers runtime this relay uses, declared
// locally so the relay typechecks with zero installed dependencies
// (wrangler transpiles at deploy time and does not need these).

interface CfRequest {
  url: string;
  headers: { get(name: string): string | null };
}

interface CfResponseInit {
  status?: number;
  headers?: Record<string, string>;
  webSocket?: WebSocket;
}

declare class Response {
  constructor(body?: string | null, init?: CfResponseInit);
}

declare class WebSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

interface WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}
declare const WebSocketPair: new () => WebSocketPair;

interface DurableObjectState {
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): WebSocket[];
}

interface DurableObjectStub {
  fetch(req: CfRequest): Promise<Response>;
}

interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStub;
}

interface RelayEnv {
  ROOM: DurableObjectNamespace;
}

declare class URL {
  constructor(url: string);
  readonly pathname: string;
}

declare const crypto: {
  randomUUID(): string;
};
