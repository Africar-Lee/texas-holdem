import {
  evaluateStrings,
  getCardCodes,
  rank,
} from "@pokertools/evaluator";
import type { Card } from "@holdem/shared";

const RANK_LABELS_ZH: Record<number, string> = {
  0: "同花顺",
  1: "四条",
  2: "葫芦",
  3: "同花",
  4: "顺子",
  5: "三条",
  6: "两对",
  7: "一对",
  8: "高牌",
};

export interface HandEvalResult {
  /** Lower score is stronger (1 = Royal Flush). */
  score: number;
  category: number;
  handName: string;
}

/**
 * The five cards that make the best hand out of hole + board (5–7 cards). Used to highlight
 * the winning combination at showdown. Ties between combinations of equal strength are
 * resolved arbitrarily: any of them is "the" hand.
 */
export function bestFiveCards(holeCards: Card[], communityCards: Card[]): Card[] {
  const all = [...holeCards, ...communityCards];
  if (all.length <= 5) return all;
  let best: Card[] = all.slice(0, 5);
  let bestScore = Number.POSITIVE_INFINITY;
  const n = all.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const combo = [all[a], all[b], all[c], all[d], all[e]];
            const score = evaluateStrings(combo);
            if (score < bestScore) {
              bestScore = score;
              best = combo;
            }
          }
  return best;
}

export function evaluateSevenCards(
  holeCards: Card[],
  communityCards: Card[],
): HandEvalResult {
  const all = [...holeCards, ...communityCards];
  if (all.length < 5 || all.length > 7) {
    throw new Error(`Invalid card count for evaluation: ${all.length}`);
  }
  const score = evaluateStrings(all);
  if (score === 1) {
    return { score, category: 0, handName: "皇家同花顺" };
  }
  const category = rank(getCardCodes(all)) as number;
  const handName = RANK_LABELS_ZH[category] ?? "未知牌型";
  return { score, category, handName };
}
