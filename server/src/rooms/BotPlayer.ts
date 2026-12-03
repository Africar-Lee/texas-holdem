import type { ActionType, AvailableActions, Card } from "@holdem/shared";
import { evaluateSevenCards } from "../engine/evaluator.js";

const RANK_VAL: Record<string, number> = {
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

function preflopStrength(cards: Card[]): number {
  if (cards.length < 2) return 0.3;
  const r1 = RANK_VAL[cards[0][0]] ?? 2;
  const r2 = RANK_VAL[cards[1][0]] ?? 2;
  const high = Math.max(r1, r2);
  const low = Math.min(r1, r2);
  const suited = cards[0][1] === cards[1][1];
  const pair = r1 === r2;
  const gap = high - low;

  if (pair) {
    // 22 -> 0.58, AA -> 0.98
    return 0.55 + ((high - 2) / 12) * 0.43;
  }

  let score = 0.15 + ((high - 2) / 12) * 0.35 + ((low - 2) / 12) * 0.2;
  if (suited) score += 0.08;
  if (gap <= 2) score += 0.05;
  if (high === 14 && low >= 10) score += 0.14;
  return Math.min(0.92, score);
}

function postflopStrength(holeCards: Card[], communityCards: Card[]): number {
  const { category } = evaluateSevenCards(holeCards, communityCards);
  // category: 0=StraightFlush .. 8=HighCard
  switch (category) {
    case 0:
    case 1:
      return 0.99;
    case 2:
      return 0.94; // Full House
    case 3:
      return 0.88; // Flush
    case 4:
      return 0.82; // Straight
    case 5:
      return 0.74; // Three of a Kind
    case 6:
      return 0.62; // Two Pair
    case 7:
      return 0.44; // One Pair
    default:
      return 0.22; // High Card
  }
}

export interface BotDecision {
  type: ActionType;
  amount?: number;
}

/**
 * Lightweight heuristic Texas Hold'em bot for solo practice and table filling.
 */
export function decideBotAction(params: {
  holeCards: Card[];
  communityCards: Card[];
  avail: AvailableActions;
  totalPot: number;
  bigBlind: number;
  chips: number;
}): BotDecision {
  const { holeCards, communityCards, avail, totalPot, bigBlind, chips } = params;
  const baseStrength =
    communityCards.length >= 3
      ? postflopStrength(holeCards, communityCards)
      : preflopStrength(holeCards);

  // Add slight personality jitter so bots don't play identically
  const jitter = (Math.random() - 0.5) * 0.16;
  const strength = Math.max(0.05, Math.min(0.99, baseStrength + jitter));

  const potAfterCall = Math.max(bigBlind, totalPot + avail.callAmount);
  const potOdds =
    avail.callAmount > 0 ? avail.callAmount / potAfterCall : 0;

  // Facing a bet
  if (avail.canCall) {
    // Cheap call or strong enough vs pot odds
    if (
      avail.callAmount <= bigBlind * 0.6 &&
      strength > 0.22
    ) {
      if (avail.canRaise && strength > 0.76 && Math.random() < 0.55) {
        return pickRaise(avail, totalPot, bigBlind, strength);
      }
      return { type: "call" };
    }

    if (strength > 0.76 && avail.canRaise && Math.random() < 0.6) {
      return pickRaise(avail, totalPot, bigBlind, strength);
    }

    // Fold if bet is too large relative to hand strength
    const callThreshold = Math.min(0.72, potOdds + 0.18);
    if (strength < callThreshold && avail.callAmount > chips * 0.15) {
      return { type: "fold" };
    }
    if (strength < potOdds * 0.95) {
      return { type: "fold" };
    }
    return { type: "call" };
  }

  // Can check (no bet to face)
  if (avail.canCheck) {
    if (avail.canBet && (strength > 0.62 || (strength > 0.42 && Math.random() < 0.28))) {
      return pickBet(avail, totalPot, bigBlind, strength);
    }
    // Occasional bluff
    if (avail.canBet && Math.random() < 0.08) {
      return pickBet(avail, totalPot, bigBlind, 0.55);
    }
    return { type: "check" };
  }

  return { type: "fold" };
}

function pickBet(
  avail: AvailableActions,
  totalPot: number,
  bigBlind: number,
  strength: number,
): BotDecision {
  const frac = strength > 0.85 ? 0.75 : strength > 0.7 ? 0.55 : 0.4;
  const raw = Math.max(bigBlind, Math.round(totalPot * frac));
  const clamped = Math.max(
    avail.minBetOrRaiseTo,
    Math.min(avail.maxBetOrRaiseTo, raw),
  );
  return { type: "bet", amount: clamped };
}

function pickRaise(
  avail: AvailableActions,
  totalPot: number,
  bigBlind: number,
  strength: number,
): BotDecision {
  const frac = strength > 0.9 ? 1.0 : 0.65;
  const raw = avail.minBetOrRaiseTo + Math.round(Math.max(bigBlind, totalPot) * (frac - 0.3));
  const clamped = Math.max(
    avail.minBetOrRaiseTo,
    Math.min(avail.maxBetOrRaiseTo, raw),
  );
  return { type: "raise", amount: clamped };
}
