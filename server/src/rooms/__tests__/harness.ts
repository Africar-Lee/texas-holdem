import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { io as ioc, type Socket } from "socket.io-client";
import type { RoomStateView } from "@holdem/shared";
import { createAppServer } from "../../index.js";

export type ServerOptions = NonNullable<Parameters<typeof createAppServer>[0]>;

export interface TestClient {
  socket: Socket;
  /** Latest room:state received. */
  readonly state: RoomStateView;
  stateCount: number;
}

export async function bootServer(options: ServerOptions = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "holdem-it-"));
  const app = await createAppServer({ dataDir, serveClient: false, ...options });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  const sockets: Socket[] = [];

  const connect = async (): Promise<TestClient> => {
    const socket = ioc(url, {
      transports: ["websocket"],
      reconnectionDelay: 50,
      reconnectionDelayMax: 100,
    });
    sockets.push(socket);
    let latest: RoomStateView | undefined;
    const client: TestClient = {
      socket,
      get state() {
        if (!latest) throw new Error("no room:state received yet");
        return latest;
      },
      stateCount: 0,
    };
    socket.on("room:state", (s: RoomStateView) => {
      latest = s;
      client.stateCount += 1;
    });
    await new Promise<void>((r) => socket.once("connect", () => r()));
    return client;
  };

  const close = async () => {
    for (const s of sockets) s.disconnect();
    app.roomManager.destroy();
    await new Promise<void>((r) => app.io.close(() => r()));
    await app.ledger.flushAll();
    rmSync(dataDir, { recursive: true, force: true });
  };

  return { app, url, connect, close };
}

export function emitAck<T = { ok: boolean; error?: string; code?: string }>(
  socket: Socket,
  event: string,
  payload?: unknown,
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: T) => resolve(res));
  });
}

export function waitForState(
  client: TestClient,
  predicate: (s: RoomStateView) => boolean,
  timeoutMs = 5000,
): Promise<RoomStateView> {
  return new Promise((resolve, reject) => {
    try {
      if (predicate(client.state)) return resolve(client.state);
    } catch {
      // no state yet
    }
    const timer = setTimeout(() => {
      client.socket.off("room:state", handler);
      reject(new Error("Timed out waiting for room:state"));
    }, timeoutMs);
    const handler = (s: RoomStateView) => {
      if (predicate(s)) {
        clearTimeout(timer);
        client.socket.off("room:state", handler);
        resolve(s);
      }
    };
    client.socket.on("room:state", handler);
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function me(s: RoomStateView) {
  return s.players.find((p) => p.playerId === s.myPlayerId)!;
}
