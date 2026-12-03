import type { Server, Socket } from "socket.io";

/**
 * Development-only network latency simulator, so the game can be exercised on localhost the way
 * a player on a ~400ms intercontinental link experiences it.
 *
 * Every inbound Socket.IO event and every outbound Engine.IO packet (messages, acks and heartbeats)
 * is delayed by half the RTT plus random jitter. Delivery stays FIFO per direction, like TCP.
 *
 * Enable with `--sim-rtt=400 --sim-jitter=100` (or SIM_RTT_MS / SIM_JITTER_MS env vars).
 */
export interface LatencySimOptions {
  /** Target average round-trip time in ms. */
  rttMs: number;
  /** Total jitter spread in ms (each direction varies by ±jitter/4). */
  jitterMs?: number;
}

function makeFifoDelayer(oneWayMs: number, jitterMs: number) {
  let lastDeliverAt = 0;
  return (fn: () => void) => {
    const now = Date.now();
    const target = now + oneWayMs + (Math.random() - 0.5) * (jitterMs / 2);
    const deliverAt = Math.max(lastDeliverAt, target);
    lastDeliverAt = deliverAt;
    setTimeout(fn, Math.max(0, deliverAt - now));
  };
}

export function installLatencySimulation(io: Server, opts: LatencySimOptions): void {
  const oneWay = Math.max(0, opts.rttMs / 2);
  const jitter = Math.max(0, opts.jitterMs ?? 0);

  // Outbound: patch the engine socket's sendPacket (looked up on the instance at call time).
  io.engine.on("connection", (raw: { sendPacket: (...args: unknown[]) => void }) => {
    const outbound = makeFifoDelayer(oneWay, jitter);
    const original = raw.sendPacket.bind(raw);
    raw.sendPacket = (...args: unknown[]) => outbound(() => original(...args));
  });

  // Inbound: delay every event before it reaches the handlers.
  io.on("connection", (socket: Socket) => {
    const inbound = makeFifoDelayer(oneWay, jitter);
    socket.use((_packet, next) => inbound(() => next()));
  });

  console.log(
    `[Holdem Server] ⚠ simulating network latency: RTT≈${opts.rttMs}ms, jitter≈${jitter}ms`,
  );
}

/** Reads `--sim-rtt=N` / `--sim-jitter=N` from argv, falling back to SIM_RTT_MS / SIM_JITTER_MS. */
export function readLatencySimFromEnv(): LatencySimOptions | undefined {
  const arg = (name: string) =>
    process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const rtt = Number(arg("sim-rtt") ?? process.env.SIM_RTT_MS ?? 0);
  const jitter = Number(arg("sim-jitter") ?? process.env.SIM_JITTER_MS ?? 0);
  if (!Number.isFinite(rtt) || rtt <= 0) return undefined;
  return { rttMs: rtt, jitterMs: Number.isFinite(jitter) ? jitter : 0 };
}
