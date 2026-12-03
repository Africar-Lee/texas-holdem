/**
 * Bet sizing on a "chip grid", the way bets look at a live table.
 *
 * No-limit rules allow any amount from the minimum raise to all-in; what keeps live bets round
 * is the smallest chip still in play (tournaments colour up small chips as the blinds rise).
 * The slider and quick sizes follow that unit; a typed amount is still accepted as is, like
 * online rooms do.
 */

/** Standard tournament denominations (plus 1 and 5 for small home blinds), largest first. */
const DENOMINATIONS = [25000, 5000, 1000, 500, 100, 25, 5, 1];

/**
 * Smallest chip in play: the largest standard denomination not above the small blind.
 * 5/10 → 5, 25/50 → 25, 50/100 → 25, 100/200 → 100.
 */
export function chipUnitFor(smallBlind: number): number {
  return DENOMINATIONS.find((d) => d <= smallBlind) ?? 1;
}

export interface RaiseGrid {
  /** Index of the last stop (all-in); stops are 0..last. */
  last: number;
  /** Amount at a stop. */
  at(i: number): number;
  /** Stop nearest to an amount. */
  indexOf(amount: number): number;
  /** Nearest stop's amount (clamped to the legal range). */
  snap(amount: number): number;
}

/**
 * Stops for the raise slider: the minimum raise, every multiple of `unit` strictly between, and
 * all-in. The two ends stay exact even when they are not multiples of the unit (odd stacks,
 * odd minimum raises).
 */
export function raiseGrid(min: number, max: number, unit: number): RaiseGrid {
  const u = Math.max(1, unit);
  const first = Math.floor(min / u) * u + u; // first multiple above the minimum
  const inner = max > first ? Math.ceil((max - first) / u) : 0; // multiples strictly below max
  const last = max > min ? inner + 1 : 0;
  const at = (i: number) => (i <= 0 ? min : i >= last ? max : first + (i - 1) * u);
  const indexOf = (v: number) => {
    if (v <= min) return 0;
    if (v >= max) return last;
    const i = Math.min(last, Math.max(0, Math.round((v - first) / u) + 1));
    // Prefer an exact end if it is closer than the neighbouring multiple.
    if (i === 1 && v - min < at(1) - v) return 0;
    if (i === last - 1 && max - v < v - at(last - 1)) return last;
    return i;
  };
  return { last, at, indexOf, snap: (v) => at(indexOf(v)) };
}
