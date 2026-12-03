import { useEffect } from "react";

function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not allowed before a tap, or unsupported (iOS) */
  }
}

/**
 * While it is your turn: buzz once (phones that support it), and if the page is in the
 * background, flash the tab title until you come back.
 */
export function useTurnAlert(isMyTurn: boolean) {
  useEffect(() => {
    if (!isMyTurn) return;
    vibrate([90, 60, 90]);
    const original = document.title;
    let timer: number | undefined;
    let on = false;
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
      document.title = original;
    };
    const update = () => {
      if (document.hidden && timer === undefined) {
        timer = window.setInterval(() => {
          on = !on;
          document.title = on ? "🔔 轮到你了！" : original;
        }, 900);
      } else if (!document.hidden) {
        stop();
      }
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      stop();
    };
  }, [isMyTurn]);
}

/** A short buzz, for the last seconds of your turn. */
export function buzz(ms = 40) {
  vibrate(ms);
}

type WakeLockSentinelLike = { released: boolean; release(): Promise<void> };

/**
 * Keeps the phone screen on while you sit at the table: a sleeping phone drops the connection
 * and times out your turn. Re-acquired when you come back to the page (browsers release it).
 */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    const wl = (
      navigator as Navigator & {
        wakeLock?: { request(type: "screen"): Promise<WakeLockSentinelLike> };
      }
    ).wakeLock;
    if (!active || !wl) return;
    let lock: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (cancelled || document.hidden || (lock && !lock.released)) return;
      try {
        const l = await wl.request("screen");
        if (cancelled) void l.release().catch(() => undefined);
        else lock = l;
      } catch {
        /* battery saver, not visible, or not allowed: fine */
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
