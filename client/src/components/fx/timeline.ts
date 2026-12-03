import type { RoomStateView } from "@holdem/shared";

/**
 * Table motion timings (ms). Everything is short and purely decorative: the state (and the
 * action buttons) are always applied immediately; animations only illustrate the change.
 */
export const FX = {
  dealStagger: 55,
  dealMs: 380,
  collectMs: 360,
  flipMs: 340,
  boardStagger: 110,
  revealStagger: 140,
  highlightHold: 650,
  payoutMs: 520,
  bubbleMs: 1700,
  floatMs: 1400,
} as const;

/** What changed between the last state shown and this one, and when each beat plays. */
export interface Transition {
  prev: RoomStateView;
  cur: RoomStateView;
  sameHand: boolean;
  newHand: boolean;
  /** Chips in front of players are swept into the pot now (street ended or hand ended). */
  collect: boolean;
  /** Opponents whose cards turn face up in this update, in reveal order. */
  revealSeats: number[];
  /** Delay before the first new board card flips. */
  boardDelay: number;
  /** Delay before the first revealed hand flips. */
  revealDelay: number;
  /** Hand just ended. */
  showdownNew: boolean;
  /** When the winning five cards light up. */
  highlightAt: number;
  /** When the pot starts moving to the winners. */
  payoutAt: number;
}

export function computeTransition(
  prev: RoomStateView | null,
  cur: RoomStateView,
): Transition | null {
  if (!prev || prev === cur || prev.roomCode !== cur.roomCode) return null;

  const sameHand = prev.handNumber === cur.handNumber;
  const newHand = cur.handNumber > prev.handNumber;
  const streetChanged = sameHand && prev.street !== cur.street;
  const collect =
    streetChanged &&
    prev.street !== "showdown" &&
    prev.players.some((p) => p.currentBet > 0);

  const prevShown = new Set(
    sameHand
      ? prev.players.filter((p) => p.holeCards?.length).map((p) => p.playerId)
      : [],
  );
  const revealSeats = sameHand
    ? cur.players
        .filter(
          (p) =>
            p.playerId !== cur.myPlayerId &&
            p.holeCards?.length &&
            !prevShown.has(p.playerId),
        )
        .map((p) => p.seatIndex)
    : [];

  const revealDelay = collect ? 200 : 0;
  const revealEnd = revealSeats.length
    ? revealDelay + FX.revealStagger * (revealSeats.length - 1) + FX.flipMs
    : 0;
  // An all-in runout shows the hands first, then deals the next card.
  const boardDelay = revealSeats.length ? revealEnd + 150 : collect ? 220 : 0;

  const showdownNew = sameHand && prev.street !== "showdown" && cur.street === "showdown";
  const contested = cur.players.some((p) => p.bestCards?.length);
  const settled = Math.max(collect ? FX.collectMs : 0, revealEnd);
  const highlightAt = showdownNew ? settled + (contested ? 150 : 0) : 0;
  const payoutAt = showdownNew
    ? contested
      ? highlightAt + FX.highlightHold
      : settled + 120
    : 0;

  return {
    prev,
    cur,
    sameHand,
    newHand,
    collect,
    revealSeats,
    boardDelay,
    revealDelay,
    showdownNew,
    highlightAt,
    payoutAt,
  };
}

/** Seats in dealing order: clockwise starting left of the button. */
export function dealOrder(state: RoomStateView): number[] {
  const seats = state.players
    .filter((p) => p.hasCards || p.holeCards?.length)
    .map((p) => p.seatIndex)
    .sort((a, b) => a - b);
  if (seats.length === 0 || state.dealerSeat === null) return seats;
  const start = seats.findIndex((s) => s > state.dealerSeat!);
  return start <= 0 ? seats : [...seats.slice(start), ...seats.slice(0, start)];
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}
