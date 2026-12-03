import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import type {
  AuthSessionAck,
  BasicAck,
  RoomLedgerView,
  RoomStateView,
} from "@holdem/shared";
import { createAppServer } from "../../index.js";

function emitAck<T>(
  socket: Socket,
  event: string,
  payload?: unknown,
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: T) => resolve(res));
  });
}

function waitForState(
  socket: Socket,
  predicate: (s: RoomStateView) => boolean,
): Promise<RoomStateView> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("room:state", handler);
      reject(new Error("Timed out waiting for room:state"));
    }, 4000);
    const handler = (state: RoomStateView) => {
      if (predicate(state)) {
        clearTimeout(timer);
        socket.off("room:state", handler);
        resolve(state);
      }
    };
    socket.on("room:state", handler);
  });
}

describe("RoomManager & Socket.IO Integration", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("supports password room creation, anti-cheat card isolation, reconnect, and ledger persistence", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-test-"));
    const { server, io, roomManager, ledger } = await createAppServer({
      dataDir: tmpData,
      serveClient: false,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}`;

    const sockets: Socket[] = [];
    cleanups.push(async () => {
      for (const s of sockets) s.disconnect();
      roomManager.destroy();
      await new Promise<void>((r) => io.close(() => r()));
      await ledger.flushAll();
      rmSync(tmpData, { recursive: true, force: true });
    });

    const host = ioc(url, { transports: ["websocket"] });
    const p2 = ioc(url, { transports: ["websocket"] });
    sockets.push(host, p2);

    await Promise.all([
      new Promise<void>((r) => host.on("connect", r)),
      new Promise<void>((r) => p2.on("connect", r)),
    ]);

    const createAck = await emitAck<AuthSessionAck>(host, "room:create", {
      nickname: "房主小明",
      password: "secret",
      config: { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
    });
    expect(createAck.ok).toBe(true);
    const roomCode = createAck.roomCode!;

    // Wrong password rejected
    const badJoin = await emitAck<AuthSessionAck>(p2, "room:join", {
      roomCode,
      nickname: "小红",
      password: "wrong",
    });
    expect(badJoin.ok).toBe(false);

    // Correct password succeeds
    const goodJoin = await emitAck<AuthSessionAck>(p2, "room:join", {
      roomCode,
      nickname: "小红",
      password: "secret",
    });
    expect(goodJoin.ok).toBe(true);

    // Start game
    const p2StatePromise = waitForState(
      p2,
      (s) => s.street === "preflop" && s.handNumber === 1,
    );
    const hostStatePromise = waitForState(
      host,
      (s) => s.street === "preflop" && s.handNumber === 1,
    );

    const startAck = await emitAck<BasicAck>(host, "game:start");
    expect(startAck.ok).toBe(true);

    const [hostState, p2State] = await Promise.all([
      hostStatePromise,
      p2StatePromise,
    ]);

    // Anti-cheat check: host sees only host's holeCards, p2 sees only p2's holeCards
    const hostSelf = hostState.players.find((p) => p.playerId === createAck.playerId)!;
    const hostOpp = hostState.players.find((p) => p.playerId === goodJoin.playerId)!;
    expect(hostSelf.holeCards).toHaveLength(2);
    expect(hostOpp.holeCards).toBeUndefined();

    const p2Self = p2State.players.find((p) => p.playerId === goodJoin.playerId)!;
    const p2Opp = p2State.players.find((p) => p.playerId === createAck.playerId)!;
    expect(p2Self.holeCards).toHaveLength(2);
    expect(p2Opp.holeCards).toBeUndefined();

    // Test disconnect + reconnect via sessionToken
    p2.disconnect();
    const p2Reconnected = ioc(url, { transports: ["websocket"] });
    sockets.push(p2Reconnected);
    await new Promise<void>((r) => p2Reconnected.on("connect", r));

    const reStatePromise = waitForState(
      p2Reconnected,
      (s) => s.players.some((p) => p.playerId === goodJoin.playerId && p.connected),
    );
    const reconnAck = await emitAck<AuthSessionAck>(
      p2Reconnected,
      "room:reconnect",
      { roomCode, sessionToken: goodJoin.sessionToken },
    );
    expect(reconnAck.ok).toBe(true);

    const reState = await reStatePromise;
    const reSelf = reState.players.find((p) => p.playerId === goodJoin.playerId)!;
    expect(reSelf.holeCards).toEqual(p2Self.holeCards);

    // Finish hand by folding active player
    const activePlayer = reState.players.find(
      (p) => p.seatIndex === reState.activeSeat,
    )!;
    const actorSocket =
      activePlayer.playerId === createAck.playerId ? host : p2Reconnected;

    const showdownPromise = waitForState(
      host,
      (s) => s.street === "showdown",
    );
    const foldAck = await emitAck<BasicAck>(actorSocket, "game:action", {
      type: "fold",
    });
    expect(foldAck.ok).toBe(true);
    await showdownPromise;

    // Check ledger has buyins + hand_result
    const ledgerRes = await emitAck<{ ok: boolean; ledger: RoomLedgerView }>(
      host,
      "room:ledger",
    );
    expect(ledgerRes.ok).toBe(true);
    expect(ledgerRes.ledger.summary).toHaveLength(2);
    expect(
      ledgerRes.ledger.entries.some((e) => e.type === "hand_result"),
    ).toBe(true);
  });
});
