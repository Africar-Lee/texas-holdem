import { afterEach, describe, expect, it } from "vitest";
import type { AuthSessionAck, RoomStateView } from "@holdem/shared";
import {
  bootServer,
  emitAck,
  me,
  sleep,
  waitForState,
  type ServerOptions,
  type TestClient,
} from "./harness.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function boot(options: ServerOptions = {}) {
  const srv = await bootServer(options);
  cleanups.push(srv.close);
  return srv;
}

/** Creates a room with `n` human players; returns clients in join order (host first). */
async function humanTable(
  connect: () => Promise<TestClient>,
  n: number,
  config: Record<string, unknown> = {},
) {
  const host = await connect();
  const created = await emitAck<AuthSessionAck>(host.socket, "room:create", {
    nickname: "P0",
    config: { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10, ...config },
  });
  expect(created.ok).toBe(true);
  const clients = [host];
  const acks = [created];
  for (let i = 1; i < n; i++) {
    const c = await connect();
    const ack = await emitAck<AuthSessionAck>(c.socket, "room:join", {
      roomCode: created.roomCode,
      nickname: `P${i}`,
    });
    expect(ack.ok).toBe(true);
    clients.push(c);
    acks.push(ack);
  }
  await waitForState(host, (s) => s.players.length === n);
  return { clients, acks, roomCode: created.roomCode! };
}

function clientOnTurn(clients: TestClient[], s: RoomStateView) {
  const p = s.players.find((x) => x.seatIndex === s.activeSeat)!;
  return clients.find((c) => c.state.myPlayerId === p.playerId)!;
}

describe("RoomManager resilience", () => {
  it("keeps receiving state after Socket.IO connection-state recovery (used to freeze)", async () => {
    const { connect } = await boot();
    const { clients } = await humanTable(connect, 2);
    const [host, p2] = clients;
    await emitAck(host.socket, "game:start");
    await waitForState(p2, (s) => s.handNumber === 1);

    // Simulate a short network blip: drop the transport, let the client auto-reconnect.
    const reconnected = new Promise<void>((r) => p2.socket.once("connect", () => r()));
    (p2.socket.io as unknown as { engine: { close(): void } }).engine.close();
    await reconnected;
    expect(p2.socket.recovered).toBe(true);

    // Server re-binds the recovered socket and pushes a fresh snapshot right away.
    const s = await waitForState(p2, (st) => me(st).connected);
    expect(me(s).holeCards).toHaveLength(2);
    const hostView = await waitForState(host, (st) =>
      st.players.every((p) => p.connected),
    );
    expect(hostView.players.every((p) => p.connected)).toBe(true);

    // And the recovered client can act / keeps getting updates.
    const actor = clientOnTurn(clients, p2.state);
    const before = p2.stateCount;
    const ack = await emitAck(actor.socket, "game:action", { type: "call" });
    expect(ack.ok).toBe(true);
    await waitForState(p2, () => p2.stateCount > before);
  });

  it("leaving mid-hand when it's not your turn acks ok and keeps chips in the pot (used to crash)", async () => {
    const { connect } = await boot();
    const { clients } = await humanTable(connect, 3);
    const [host] = clients;
    await emitAck(host.socket, "game:start");
    await Promise.all(clients.map((c) => waitForState(c, (s) => s.handNumber === 1)));
    const s0 = host.state;
    const total0 = s0.players.reduce((a, p) => a + p.chips, 0) + s0.totalPot;

    const leaver = clients.find((c) => {
      const m = me(c.state);
      return m.status === "playing" && m.seatIndex !== c.state.activeSeat && c !== host;
    })!;
    const leaverId = leaver.state.myPlayerId;
    const ack = await emitAck(leaver.socket, "room:leave", {});
    expect(ack.ok).toBe(true);

    const s1 = await waitForState(host, (s) =>
      s.players.some((p) => p.playerId === leaverId && p.leaving),
    );
    const left = s1.players.find((p) => p.playerId === leaverId)!;
    expect(left.status).toBe("folded");
    expect(s1.players.reduce((a, p) => a + p.chips, 0) + s1.totalPot).toBe(total0);
  });

  it("a late 'next hand' click neither errors nor stalls the table", async () => {
    const { connect } = await boot({ turnGraceMs: 0 });
    const { clients } = await humanTable(connect, 2, { actionTimeoutSec: 1 });
    const [host] = clients;
    await emitAck(host.socket, "game:start", { afterHand: 0 });
    const s1 = await waitForState(host, (s) => s.handNumber === 1);

    // Same click arriving late: hand 1 is already running -> harmless no-op.
    const late = await emitAck(host.socket, "game:start", { afterHand: 0 });
    expect(late).toMatchObject({ ok: true, code: "NOOP" });
    // Legacy payload without afterHand is rejected, but must not cancel the turn timer.
    const legacy = await emitAck(host.socket, "game:start");
    expect(legacy.ok).toBe(false);

    // The active player's 1s turn timer still fires (previously the table froze forever).
    const s2 = await waitForState(host, (s) => s.turnSeq > s1.turnSeq, 4000);
    expect(s2.logs.some((l) => l.text.includes("超时"))).toBe(true);
  });

  it("another player leaving does not restart the active player's countdown", async () => {
    const { connect } = await boot();
    const { clients } = await humanTable(connect, 3, { actionTimeoutSec: 30 });
    const [host] = clients;
    await emitAck(host.socket, "game:start");
    await Promise.all(clients.map((c) => waitForState(c, (s) => s.turnDeadline !== null)));
    const s1 = host.state;
    await sleep(50);

    const bystander = clients.find(
      (c) => c !== host && me(c.state).seatIndex !== c.state.activeSeat,
    )!;
    const leaverId = bystander.state.myPlayerId;
    await emitAck(bystander.socket, "room:leave", {});
    const s2 = await waitForState(host, (s) =>
      s.players.some((p) => p.playerId === leaverId && p.leaving),
    );
    expect(s2.activeSeat).toBe(s1.activeSeat);
    expect(s2.turnDeadline).toBe(s1.turnDeadline);
  });
});

describe("Latency handling (simulated 400ms RTT)", () => {
  const LAG = { simulateLatency: { rttMs: 400, jitterMs: 100 } } satisfies ServerOptions;

  it("measures ~400ms RTT via net:ping and reports server time for clock sync", async () => {
    const { connect } = await boot(LAG);
    const c = await connect();
    const t0 = Date.now();
    const ack = await new Promise<{ t: number }>((r) =>
      c.socket.emit("net:ping", (a: { t: number }) => r(a)),
    );
    const rtt = Date.now() - t0;
    expect(rtt).toBeGreaterThanOrEqual(300);
    expect(rtt).toBeLessThan(800);
    // server time is roughly mid-flight
    expect(Math.abs(ack.t - (t0 + rtt / 2))).toBeLessThan(150);
  });

  it("a duplicated click is rejected as STALE instead of landing on the next decision", async () => {
    const { connect } = await boot(LAG);
    const { clients } = await humanTable(connect, 2);
    const [host] = clients;
    await emitAck(host.socket, "game:start");
    // With jitter each client receives hand 1 at a different moment: wait for all of them.
    await Promise.all(
      clients.map((c) => waitForState(c, (st) => st.handNumber === 1 && st.activeSeat !== null)),
    );
    const actor = clientOnTurn(clients, host.state);
    const seq = actor.state.turnSeq;

    // Impatient double click on a slow link: both carry the turnSeq the player saw.
    // With jitter either packet may arrive first; exactly one succeeds and the other is STALE.
    const results = await Promise.all([
      emitAck(actor.socket, "game:action", { type: "call", turnSeq: seq }),
      emitAck(actor.socket, "game:action", { type: "call", turnSeq: seq }),
    ]);
    const succeeded = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ ok: false, code: "STALE" });
    const after = await waitForState(actor, (st) => st.turnSeq === seq + 1);
    expect(after.turnSeq).toBe(seq + 1);
  }, 15000);

  it("honours an action that arrives after the displayed deadline but within the grace window", async () => {
    const { connect } = await boot({ ...LAG, turnGraceMs: 1500 });
    const { clients } = await humanTable(connect, 2, { actionTimeoutSec: 1 });
    const [host] = clients;
    await emitAck(host.socket, "game:start");
    const s = await waitForState(host, (st) => st.turnDeadline !== null);
    const actor = clientOnTurn(clients, s);
    // The player clicks right at the deadline on their screen; the packet needs another ~200ms.
    await sleep(Math.max(0, s.turnDeadline! - Date.now() - 50));
    const ack = await emitAck(actor.socket, "game:action", {
      type: "call",
      turnSeq: s.turnSeq,
    });
    expect(ack.ok).toBe(true);
    const after = await waitForState(host, (st) => st.turnSeq > s.turnSeq);
    expect(after.logs.some((l) => l.text.includes("超时"))).toBe(false);
  }, 15000);

  it("executes a pre-selected action on the server the moment the turn arrives", async () => {
    const { connect } = await boot({ ...LAG, preActionDelayMs: 50 });
    const { clients } = await humanTable(connect, 3, { actionTimeoutSec: 30 });
    const [host] = clients;
    await emitAck(host.socket, "game:start");
    const s = await waitForState(host, (st) => st.handNumber === 1 && st.activeSeat !== null);

    // The player after the current actor pre-selects "call any".
    const order = [...s.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const idx = order.findIndex((p) => p.seatIndex === s.activeSeat);
    const nextPlayer = order[(idx + 1) % order.length];
    const next = clients.find((c) => c.state.myPlayerId === nextPlayer.playerId)!;
    const pre = await emitAck(next.socket, "game:preaction", {
      preAction: { kind: "call_any" },
    });
    expect(pre.ok).toBe(true);
    await waitForState(next, (st) => st.myPreAction?.kind === "call_any");

    const actor = clientOnTurn(clients, host.state);
    await emitAck(actor.socket, "game:action", { type: "call", turnSeq: host.state.turnSeq });

    // `next` never sends game:action, yet its call shows up.
    const done = await waitForState(host, (st) =>
      st.logs.some((l) => l.text === `${nextPlayer.nickname} 跟注 10`),
    );
    expect(done.players.find((p) => p.playerId === nextPlayer.playerId)!.currentBet).toBe(10);
  }, 15000);
});
