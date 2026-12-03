import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { RoomStateView } from "@holdem/shared";
import { ChipStack } from "./ChipStack";
import { Enter } from "./Enter";
import { FX, prefersReducedMotion, type Transition } from "./timeline";

export interface Point {
  x: number;
  y: number;
}

export interface SeatGeometry {
  /** Centre of the whole seat block (cards + nameplate), relative to the table container. */
  center: Point;
  width: number;
  height: number;
  /** Where this seat's bet sits: just outside the seat block, towards the middle. */
  bet: Point;
}

export interface TableGeometry {
  width: number;
  height: number;
  seats: Record<number, SeatGeometry>;
  /** Centre of the pot display. */
  pot: Point;
  /** Where cards are dealt from / mucked to. */
  deck: Point;
}

type Flight = {
  id: number;
  kind: "chips" | "muck";
  from: Point;
  to: Point;
  delay: number;
  duration: number;
  amount?: number;
  showAmount?: boolean;
  endOpacity: number;
  endScale: number;
};

type Bubble = { id: number; playerId: string; text: string; tone: string };
type Float = { id: number; playerId: string; text: string; delay: number };

let nextId = 1;

export function logSeq(id: string): number {
  const n = Number(id.split("-").pop());
  return Number.isFinite(n) ? n : 0;
}

function bubbleTone(text: string): string {
  if (text.startsWith("All-in")) return "border-rose-400/70 bg-rose-600 text-white";
  if (text.startsWith("弃牌")) return "border-slate-500/70 bg-slate-700 text-slate-100";
  if (text.startsWith("过牌")) return "border-sky-300/70 bg-sky-600 text-white";
  if (text.startsWith("跟注")) return "border-emerald-300/70 bg-emerald-600 text-white";
  return "border-amber-200/80 bg-amber-500 text-slate-950"; // bet / raise
}

/** Turns a log line like "老王 跟注 All-in (900)" into the bubble text for 老王. */
export function parseActionLog(
  text: string,
  players: RoomStateView["players"],
): { playerId: string; label: string } | null {
  const owner = players
    .filter((p) => text.startsWith(`${p.nickname} `))
    .sort((a, b) => b.nickname.length - a.nickname.length)[0];
  if (!owner) return null;
  let label = text.slice(owner.nickname.length + 1).trim();
  label = label
    .replace(/^跟注 All-in \((\d+)\)$/, "All-in $1")
    .replace(/^All-in 至 (\d+)$/, "All-in $1");
  return { playerId: owner.playerId, label };
}

/**
 * Motion layer over the table: bets in front of players, chips swept into the pot and paid to
 * the winners, folded cards going to the muck, and a short bubble for every action.
 * Driven by the difference between two consecutive states; never delays the state itself.
 */
export function TableFx({
  state,
  transition,
  geom,
  animate,
}: {
  state: RoomStateView;
  transition: Transition | null;
  geom: TableGeometry | null;
  animate: boolean;
}) {
  const [flights, setFlights] = useState<Flight[]>([]);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [floats, setFloats] = useState<Float[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );

  const later = (ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  // Spawn effects in a layout effect: they render in the same frame as the new state, so a
  // bet never blinks out before the chip that replaces it is on screen.
  useLayoutEffect(() => {
    if (!transition || !geom || !animate || prefersReducedMotion() || document.hidden) return;
    const { prev, cur } = transition;
    const seatOf = (seat: number) => geom.seats[seat];
    const newFlights: Flight[] = [];

    if (transition.collect) {
      for (const p of prev.players) {
        const g = seatOf(p.seatIndex);
        if (p.currentBet <= 0 || !g) continue;
        newFlights.push({
          id: nextId++,
          kind: "chips",
          from: g.bet,
          to: geom.pot,
          delay: 0,
          duration: FX.collectMs,
          amount: p.currentBet,
          endOpacity: 0,
          endScale: 0.8,
        });
      }
    }

    if (transition.sameHand) {
      for (const p of cur.players) {
        if (p.playerId === cur.myPlayerId) continue;
        const before = prev.players.find((q) => q.playerId === p.playerId);
        const g = seatOf(p.seatIndex);
        if (!g || !before?.hasCards || p.hasCards || p.status !== "folded") continue;
        newFlights.push({
          id: nextId++,
          kind: "muck",
          from: { x: g.center.x, y: g.center.y - g.height * 0.2 },
          to: geom.deck,
          delay: 0,
          duration: 420,
          endOpacity: 0,
          endScale: 0.5,
        });
      }
    }

    if (transition.showdownNew) {
      const won = new Map<string, number>();
      for (const r of cur.showdownResults ?? []) {
        for (const [pid, amt] of Object.entries(r.payouts)) {
          won.set(pid, (won.get(pid) ?? 0) + amt);
        }
      }
      const newFloats: Float[] = [];
      for (const [pid, amount] of won) {
        const p = cur.players.find((q) => q.playerId === pid);
        const g = p && seatOf(p.seatIndex);
        if (!g || amount <= 0) continue;
        newFlights.push({
          id: nextId++,
          kind: "chips",
          from: geom.pot,
          to: g.center,
          delay: transition.payoutAt,
          duration: FX.payoutMs,
          amount,
          showAmount: true,
          endOpacity: 0,
          endScale: 1.1,
        });
        newFloats.push({
          id: nextId++,
          playerId: pid,
          text: `+${amount}`,
          delay: transition.payoutAt + FX.payoutMs - 80,
        });
      }
      if (newFloats.length) {
        setFloats((f) => [...f, ...newFloats]);
        const ids = new Set(newFloats.map((f) => f.id));
        const last = Math.max(...newFloats.map((f) => f.delay)) + FX.floatMs + 100;
        later(last, () => setFloats((f) => f.filter((x) => !ids.has(x.id))));
      }
    }

    // One bubble per new action in the log (covers timeouts and pre-selected actions too).
    const seen = Math.max(0, ...prev.logs.map((l) => logSeq(l.id)));
    const fresh: Bubble[] = [];
    for (const log of cur.logs) {
      if (log.kind !== "action" || logSeq(log.id) <= seen) continue;
      const parsed = parseActionLog(log.text, cur.players);
      // Your own action already shows on the button you pressed and as your bet; a bubble
      // there would sit right on top of your chips.
      if (!parsed || parsed.playerId === cur.myPlayerId) continue;
      fresh.push({
        id: nextId++,
        playerId: parsed.playerId,
        text: parsed.label,
        tone: bubbleTone(parsed.label),
      });
    }
    if (fresh.length) {
      const owners = new Set(fresh.map((b) => b.playerId));
      // keep only the latest bubble per player
      const latest = [...new Map(fresh.map((b) => [b.playerId, b])).values()];
      setBubbles((bs) => [...bs.filter((b) => !owners.has(b.playerId)), ...latest]);
      const ids = new Set(latest.map((b) => b.id));
      later(FX.bubbleMs + 50, () => setBubbles((bs) => bs.filter((b) => !ids.has(b.id))));
    }

    if (newFlights.length) {
      setFlights((f) => [...f, ...newFlights]);
      const ids = new Set(newFlights.map((f) => f.id));
      const last = Math.max(...newFlights.map((f) => f.delay + f.duration)) + 60;
      later(last, () => setFlights((f) => f.filter((x) => !ids.has(x.id))));
    }
    // Driven by state changes only; transition/geom are read as of this state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (!geom) return null;

  const bb = state.currentBigBlind;
  const showBets = state.street !== "showdown" && state.street !== "waiting";
  const playerSeat = (pid: string) =>
    state.players.find((p) => p.playerId === pid)?.seatIndex;

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {/* Bets in front of each player; a new or bigger bet slides out from the seat */}
      {showBets &&
        state.players.map((p) => {
          const g = geom.seats[p.seatIndex];
          if (!g || p.currentBet <= 0) return null;
          return (
            <div
              key={`bet-${p.playerId}`}
              className="absolute"
              style={{ left: g.bet.x, top: g.bet.y }}
            >
              <Enter
                key={`${state.handNumber}-${state.street}-${p.currentBet}`}
                fx={animate ? "fx-chip-in" : null}
                className="-translate-x-1/2 -translate-y-1/2"
                style={
                  {
                    "--fx": `${g.center.x - g.bet.x}px`,
                    "--fy": `${g.center.y - g.bet.y}px`,
                  } as CSSProperties
                }
              >
                <ChipStack amount={p.currentBet} bigBlind={bb} />
              </Enter>
            </div>
          );
        })}

      {flights.map((f) => (
        <div
          key={f.id}
          className="fx-fly absolute"
          style={
            {
              left: f.from.x,
              top: f.from.y,
              "--dx": `${f.to.x - f.from.x}px`,
              "--dy": `${f.to.y - f.from.y}px`,
              "--dur": `${f.duration}ms`,
              "--delay": `${f.delay}ms`,
              "--end-opacity": f.endOpacity,
              "--end-scale": f.endScale,
            } as CSSProperties
          }
        >
          {f.kind === "chips" ? (
            <ChipStack amount={f.amount ?? 0} bigBlind={bb} showAmount={Boolean(f.showAmount)} />
          ) : (
            <div className="flex -space-x-3">
              <div className="h-9 w-6 rounded-sm border border-indigo-300/60 bg-gradient-to-br from-indigo-700 to-slate-950 -rotate-12" />
              <div className="h-9 w-6 rounded-sm border border-indigo-300/60 bg-gradient-to-br from-indigo-700 to-slate-950 rotate-6" />
            </div>
          )}
        </div>
      ))}

      {bubbles.map((b) => {
        const seat = playerSeat(b.playerId);
        const g = seat === undefined ? undefined : geom.seats[seat];
        if (!g) return null;
        return (
          <div
            key={b.id}
            className={`fx-bubble absolute whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs sm:text-sm font-bold shadow-lg ${b.tone}`}
            // Bubble hangs above the seat; near the top edge it overlaps the (empty) card area instead.
            style={{ left: g.center.x, top: Math.max(30, g.center.y - g.height / 2 - 4) }}
          >
            {b.text}
          </div>
        );
      })}

      {floats.map((f) => {
        const seat = playerSeat(f.playerId);
        const g = seat === undefined ? undefined : geom.seats[seat];
        if (!g) return null;
        return (
          <div
            key={f.id}
            className="fx-float-up absolute whitespace-nowrap font-mono text-lg sm:text-2xl font-black text-amber-300 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]"
            style={
              {
                left: g.center.x,
                top: g.center.y,
                "--delay": `${f.delay}ms`,
              } as CSSProperties
            }
          >
            {f.text}
          </div>
        );
      })}
    </div>
  );
}
