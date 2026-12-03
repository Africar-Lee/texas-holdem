import { useEffect, type MutableRefObject } from "react";
import type { RoomStateView } from "@holdem/shared";
import { sfx } from "../../utils/sound";
import { logSeq, parseActionLog } from "./TableFx";
import { dealOrder, FX, type Transition } from "./timeline";

/** 0..1 bet size for the chip sound, on a log scale of big blinds. */
export function chipIntensity(amount: number, bigBlind: number): number {
  return Math.min(1, Math.log2(1 + amount / Math.max(1, bigBlind)) / 5);
}

/** The sound for one action, from its log label ("跟注 60", "All-in 900", "弃牌"...). */
function playAction(label: string, bigBlind: number, delayMs: number) {
  if (label.startsWith("弃牌")) sfx.play("fold", { delayMs });
  else if (label.startsWith("过牌")) sfx.play("check", { delayMs });
  else if (label.startsWith("All-in")) sfx.play("allin", { delayMs });
  else {
    const amount = Number(label.match(/(\d+)/)?.[1] ?? 0);
    sfx.play("chips", { delayMs, intensity: chipIntensity(amount, bigBlind) });
  }
}

/**
 * Sounds for what changed on the table, timed with the animations (deal, sweep, board, reveal,
 * payout). Your own clicks already made their sound when pressed; only actions the server took
 * for you (pre-selected, timed out) sound here.
 */
export function useTableSounds({
  state,
  transition,
  animate,
  localActionAt,
}: {
  state: RoomStateView;
  transition: Transition | null;
  animate: boolean;
  /** performance.now() of your last clicked action. */
  localActionAt: MutableRefObject<number>;
}) {
  useEffect(() => {
    if (!transition || !animate) return;
    const { prev, cur } = transition;
    const bb = cur.currentBigBlind;

    if (transition.newHand) {
      const cards = dealOrder(cur).length * 2;
      for (let i = 0; i < cards; i++) sfx.play("deal", { delayMs: i * FX.dealStagger + 60 });
    }
    if (transition.collect) sfx.play("collect");
    transition.revealSeats.forEach((_, i) =>
      sfx.play("flip", { delayMs: transition.revealDelay + i * FX.revealStagger + 80 }),
    );
    if (transition.sameHand) {
      const added = cur.communityCards.length - prev.communityCards.length;
      for (let i = 0; i < added; i++) {
        sfx.play("flip", { delayMs: transition.boardDelay + i * FX.boardStagger + 100 });
      }
    }

    const seen = Math.max(0, ...prev.logs.map((l) => logSeq(l.id)));
    let k = 0;
    for (const log of cur.logs) {
      if (log.kind !== "action" || logSeq(log.id) <= seen) continue;
      const parsed = parseActionLog(log.text, cur.players);
      if (!parsed) continue;
      const mine = parsed.playerId === cur.myPlayerId;
      if (mine && performance.now() - localActionAt.current < 4000) continue;
      playAction(parsed.label, bb, k++ * 140);
    }

    if (transition.showdownNew) {
      sfx.play("payout", { delayMs: transition.payoutAt + 40 });
      const iWon = cur.showdownResults?.some((r) => (r.payouts[cur.myPlayerId] ?? 0) > 0);
      if (iWon) sfx.play("win", { delayMs: transition.payoutAt + FX.payoutMs - 60 });
    }
    // Driven by state changes only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}
