import { useSyncExternalStore } from "react";
import type { PingAck } from "@holdem/shared";
import { socket } from "./socket";

/**
 * Network health + server clock sync.
 *
 * - Clock sync: every ping returns the server's wall clock. Using the lowest-RTT sample of the
 *   last few (the one least distorted by queueing), we estimate the offset between this device's
 *   clock and the server's, so turn countdowns are right even if the device clock is off.
 * - Dead-connection detection: Engine.IO's own heartbeat can take ~25s to notice a silently
 *   dropped link (Wi-Fi switch, NAT timeout, laptop sleep). Two missed app-level pings (~10s)
 *   force a reconnect, which connection-state recovery makes cheap.
 */

export interface NetStatus {
  connected: boolean;
  /** Latest measured round-trip time in ms, or null before the first sample. */
  rttMs: number | null;
  /** True while pings are failing but the socket still claims to be connected. */
  degraded: boolean;
}

const PING_INTERVAL_MS = 5000;
const PING_TIMEOUT_MS = 4000;
const MAX_MISSED_PINGS = 2;
const CLOCK_SAMPLES = 8;

let status: NetStatus = { connected: socket.connected, rttMs: null, degraded: false };
const listeners = new Set<() => void>();

function update(patch: Partial<NetStatus>): void {
  status = { ...status, ...patch };
  for (const l of listeners) l();
}

let clockOffsetMs = 0;
const clockSamples: Array<{ rtt: number; offset: number }> = [];

/** Current time on the server's clock (ms since epoch). Use this for anything the server timed. */
export function serverNow(): number {
  return Date.now() + clockOffsetMs;
}

function addClockSample(rtt: number, offset: number): void {
  clockSamples.push({ rtt, offset });
  if (clockSamples.length > CLOCK_SAMPLES) clockSamples.shift();
  let best = clockSamples[0];
  for (const s of clockSamples) if (s.rtt < best.rtt) best = s;
  clockOffsetMs = best.offset;
}

let missedPings = 0;
let pingInFlight = false;

function forceReconnect(): void {
  // Closing the transport (not socket.disconnect()) keeps it a "transport close", which is
  // eligible for Socket.IO connection-state recovery and triggers automatic reconnection.
  const engine = (socket.io as unknown as { engine?: { close(): void } }).engine;
  engine?.close();
}

export function pingNow(): void {
  if (!socket.connected || pingInFlight) return;
  pingInFlight = true;
  const t0 = performance.now();
  const wall0 = Date.now();
  socket.timeout(PING_TIMEOUT_MS).emit("net:ping", (err: unknown, ack?: PingAck) => {
    pingInFlight = false;
    if (err) {
      missedPings += 1;
      update({ degraded: true });
      if (missedPings >= MAX_MISSED_PINGS) {
        missedPings = 0;
        forceReconnect();
      }
      return;
    }
    missedPings = 0;
    const rtt = performance.now() - t0;
    if (typeof ack?.t === "number") {
      // The server stamped its clock roughly half-way through the round trip.
      addClockSample(rtt, ack.t - (wall0 + rtt / 2));
    }
    update({ rttMs: Math.round(rtt), degraded: false });
  });
}

let started = false;

export function startNetMonitor(): void {
  if (started) return;
  started = true;

  socket.on("connect", () => {
    missedPings = 0;
    pingInFlight = false;
    update({ connected: true, degraded: false });
    // A quick burst gives a usable clock offset within ~1s of (re)connecting.
    pingNow();
    window.setTimeout(pingNow, 700);
    window.setTimeout(pingNow, 1400);
  });
  socket.on("disconnect", () => {
    pingInFlight = false;
    update({ connected: false, degraded: false });
  });

  window.setInterval(pingNow, PING_INTERVAL_MS);

  // Coming back to the tab / network: check the link right away instead of waiting.
  const wake = () => {
    if (document.visibilityState === "hidden") return;
    if (!socket.connected && !socket.active) socket.connect();
    else pingNow();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  window.addEventListener("focus", wake);

  if (socket.connected) pingNow();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNetStatus(): NetStatus {
  return useSyncExternalStore(subscribe, () => status);
}
