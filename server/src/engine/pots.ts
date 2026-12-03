import type { PotView } from "@holdem/shared";

export interface PotContributor {
  playerId: string;
  seatIndex: number;
  totalBetInHand: number;
  folded: boolean;
  isAllIn?: boolean;
}

/**
 * Computes main pot and side pots from cumulative hand bets.
 * Note: Uncalled excess bets (when a single non-folded player has the strictly highest bet)
 * are expected to be returned to that player before calling this, OR represented as a
 * 1-player pot which caller can refund. Here we return standard pots; if a top pot has
 * only 1 eligible player, caller should refund it before showdown.
 */
export function calculatePots(contributors: PotContributor[]): PotView[] {
  const nonFolded = contributors.filter((c) => !c.folded && c.totalBetInHand > 0);
  if (nonFolded.length === 0) {
    const total = contributors.reduce((sum, c) => sum + c.totalBetInHand, 0);
    return total > 0 ? [{ amount: total, eligiblePlayerIds: [] }] : [];
  }

  // If only 1 non-folded player remains, they win all chips contributed
  if (nonFolded.length === 1) {
    const total = contributors.reduce((sum, c) => sum + c.totalBetInHand, 0);
    return total > 0
      ? [{ amount: total, eligiblePlayerIds: [nonFolded[0].playerId] }]
      : [];
  }

  const maxNonFolded = Math.max(...nonFolded.map((c) => c.totalBetInHand));
  // Split pots only at all-in player bet caps (plus the overall max bet level)
  // so unacted players in an active betting round do not create phantom side pots.
  const allInLevels = nonFolded
    .filter((c) => c.isAllIn)
    .map((c) => c.totalBetInHand);
  const uniqueLevels = Array.from(new Set([...allInLevels, maxNonFolded])).sort(
    (a, b) => a - b,
  );

  const pots: PotView[] = [];
  let prevLevel = 0;

  for (const level of uniqueLevels) {
    let sliceAmount = 0;
    for (const c of contributors) {
      if (c.totalBetInHand > prevLevel) {
        sliceAmount += Math.min(c.totalBetInHand, level) - prevLevel;
      }
    }

    const eligiblePlayerIds = nonFolded
      .filter((c) => c.totalBetInHand >= level || !c.isAllIn)
      .map((c) => c.playerId);

    if (sliceAmount > 0) {
      const prevPot = pots[pots.length - 1];
      if (
        prevPot &&
        prevPot.eligiblePlayerIds.length === eligiblePlayerIds.length &&
        prevPot.eligiblePlayerIds.every((id, idx) => id === eligiblePlayerIds[idx])
      ) {
        prevPot.amount += sliceAmount;
      } else {
        pots.push({
          amount: sliceAmount,
          eligiblePlayerIds,
        });
      }
    }

    prevLevel = level;
  }

  // Edge guard: if any folded player somehow put more than max non-folded bet, attach to last pot
  let extraDeadMoney = 0;
  for (const c of contributors) {
    if (c.folded && c.totalBetInHand > maxNonFolded) {
      extraDeadMoney += c.totalBetInHand - maxNonFolded;
    }
  }
  if (extraDeadMoney > 0 && pots.length > 0) {
    pots[pots.length - 1].amount += extraDeadMoney;
  }

  return pots;
}

/**
 * Distributes a pot amount among tied winners using integer math.
 * Odd chips are awarded one by one in clockwise order starting left of dealerSeat.
 */
export function distributePotChips(
  potAmount: number,
  winnerIds: string[],
  seatByPlayerId: Map<string, number>,
  dealerSeat: number,
  maxPlayers: number,
): Record<string, number> {
  const payouts: Record<string, number> = {};
  if (winnerIds.length === 0 || potAmount <= 0) return payouts;

  const baseShare = Math.floor(potAmount / winnerIds.length);
  let remainder = potAmount - baseShare * winnerIds.length;

  for (const id of winnerIds) {
    payouts[id] = baseShare;
  }

  if (remainder > 0) {
    const orderedWinners = [...winnerIds].sort((a, b) => {
      const seatA = seatByPlayerId.get(a) ?? 0;
      const seatB = seatByPlayerId.get(b) ?? 0;
      const distA = (seatA - dealerSeat - 1 + maxPlayers * 2) % maxPlayers;
      const distB = (seatB - dealerSeat - 1 + maxPlayers * 2) % maxPlayers;
      return distA - distB;
    });

    for (let i = 0; i < remainder; i++) {
      const wId = orderedWinners[i % orderedWinners.length];
      payouts[wId] += 1;
    }
  }

  return payouts;
}
