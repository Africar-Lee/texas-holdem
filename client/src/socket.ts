import { io, type Socket } from "socket.io-client";

const STORAGE_KEY = "holdem_session_v1";

export interface SavedSession {
  roomCode: string;
  sessionToken: string;
  nickname: string;
}

export function loadSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if (parsed?.roomCode && parsed?.sessionToken) return parsed;
  } catch {
    // ignore
  }
  return null;
}

export function saveSession(session: SavedSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export const socket: Socket = io({
  autoConnect: true,
  transports: ["websocket", "polling"],
  // Fall back to HTTP long-polling if WebSockets are blocked on the player's network
  // (without this, socket.io-client v4.8 only ever tries the first transport).
  tryAllTransports: true,
  timeout: 20000,
  reconnection: true,
  reconnectionAttempts: Infinity,
  // Reconnect quickly: a player on the clock can't afford a long back-off.
  reconnectionDelay: 500,
  reconnectionDelayMax: 2500,
  randomizationFactor: 0.3,
});
