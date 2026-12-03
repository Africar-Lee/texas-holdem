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

const RANK_ORDER = "23456789TJQKA";
const rankValue = (c: Card) => RANK_ORDER.indexOf(c[0]) + 2; // 2..14
const rankLabel = (v: number) => (v === 10 ? "10" : RANK_ORDER[v - 2]);

/**
 * The viewer's own hand in plain words while the hand is being played, e.g. "一对 K",
 * "两对 K 7", "高牌 A · 同花听牌". Draws are named on the flop and turn when they would
 * improve the hand. Returns null before the flop.
 */
export function describeLiveHand(holeCards: Card[], communityCards: Card[]): string | null {
  if (holeCards.length !== 2 || communityCards.length < 3) return null;
  const { category, handName } = evaluateSevenCards(holeCards, communityCards);
  const best = bestFiveCards(holeCards, communityCards);

  const counts = new Map<number, number>();
  for (const c of best) counts.set(rankValue(c), (counts.get(rankValue(c)) ?? 0) + 1);
  const ranksWith = (n: number) =>
    [...counts.entries()]
      .filter(([, k]) => k === n)
      .map(([v]) => v)
      .sort((a, b) => b - a);

  let made: string;
  switch (category) {
    case 1:
      made = `四条 ${rankLabel(ranksWith(4)[0])}`;
      break;
    case 5:
      made = `三条 ${rankLabel(ranksWith(3)[0])}`;
      break;
    case 6:
      made = `两对 ${ranksWith(2).map(rankLabel).join(" ")}`;
      break;
    case 7:
      made = `一对 ${rankLabel(ranksWith(2)[0])}`;
      break;
    case 8:
      made = `高牌 ${rankLabel(Math.max(...best.map(rankValue)))}`;
      break;
    default:
      made = handName; // straight, flush, full house, straight flush
  }

  const draws: string[] = [];
  if (communityCards.length < 5) {
    // Flush draw: four of a suit, at least one of them yours (no flush yet).
    if (category > 3) {
      for (const suit of new Set(holeCards.map((c) => c[1]))) {
        const n = [...holeCards, ...communityCards].filter((c) => c[1] === suit).length;
        if (n === 4) draws.push("同花听牌");
      }
    }
    // Straight draw: ranks that would complete a straight using one of your cards.
    if (category > 4) {
      const withLowAce = (vs: number[]) => vs.flatMap((v) => (v === 14 ? [14, 1] : [v]));
      const all = new Set(withLowAce([...holeCards, ...communityCards].map(rankValue)));
      const boardRanks = new Set(withLowAce(communityCards.map(rankValue)));
      const mine = withLowAce(holeCards.map(rankValue)).filter((v) => !boardRanks.has(v));
      const completers = new Set<number>();
      for (let lo = 1; lo <= 10; lo++) {
        const span = [lo, lo + 1, lo + 2, lo + 3, lo + 4];
        const missing = span.filter((v) => !all.has(v));
        if (missing.length === 1 && span.some((v) => mine.includes(v))) {
          completers.add(missing[0] === 1 ? 14 : missing[0]);
        }
      }
      if (completers.size >= 2) draws.push("顺子听牌");
      else if (completers.size === 1) draws.push("卡顺听牌");
    }
  }
  return [made, ...draws].join(" · ");
}
