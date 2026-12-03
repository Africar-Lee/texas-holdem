import { describe, expect, it } from "vitest";
import { GameError } from "../errors.js";
import { PokerTable, type HandFinishedEvent } from "../PokerTable.js";

function setupTable(
  nPlayers = 3,
  opts: { onHandFinished?: (e: HandFinishedEvent) => void; stepByStepRunout?: boolean } = {},
) {
  const table = new PokerTable(
    "REG",
    { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
    { onHandFinished: opts.onHandFinished, stepByStepRunout: opts.stepByStepRunout },
  );
  const ids = ["a", "b", "c", "d", "e", "f"].slice(0, nPlayers);
  ids.forEach((id, i) => table.addPlayer(id, id.toUpperCase(), i, i === 0));
  return { table, ids };
}

/**
 * Chips on the table: every seated player's stack plus everything in the pot.
 * At showdown the pot has already been paid out (`pots` is kept only for display).
 */
function chipsInPlay(table: PokerTable): number {
  const stacks = table.getOrderedPlayers().reduce((s, p) => s + p.chips, 0);
  return table.street === "showdown" ? stacks : stacks + table.totalPot;
}

function active(table: PokerTable) {
  return table.playersBySeat.get(table.activeSeat!)!;
}

describe("PokerTable regressions", () => {
  it("a player leaving out of turn is folded without throwing (used to crash the server)", () => {
    const { table } = setupTable(3);
    table.startHand();
    const bystander = table
      .getOrderedPlayers()
      .find((p) => p.status === "playing" && p.seatIndex !== table.activeSeat)!;

    expect(() => table.removePlayer(bystander.playerId)).not.toThrow();
    expect(bystander.status).toBe("folded");
    expect(bystander.leaving).toBe(true);
    // still seated until the hand ends
    expect(table.getPlayer(bystander.playerId)).toBeDefined();
  });

  it("keeps a leaving player's chips in the pot (they used to vanish)", () => {
    const { table } = setupTable(3);
    table.startHand();
    const before = chipsInPlay(table);

    // UTG raises, next player folds, then the folder leaves the room
    table.act(active(table).playerId, "raise", 40);
    const folder = active(table);
    table.act(folder.playerId, "fold");
    const folderInvested = folder.totalBetInHand;
    expect(folderInvested).toBeGreaterThan(0); // the small blind
    table.removePlayer(folder.playerId);

    // Remaining player calls; pot is recomputed
    table.act(active(table).playerId, "call");
    expect(chipsInPlay(table)).toBe(before);
  });

  it("an all-in player who leaves mid-runout keeps a live hand; seat freed next hand", () => {
    const { table } = setupTable(3, { stepByStepRunout: true });
    table.startHand();
    const before = chipsInPlay(table);

    table.act("a", "raise", 1000); // UTG shoves
    table.act("b", "fold");
    table.act("c", "call");
    // step-by-step runout: flop dealt, nobody left to act
    expect(table.activeSeat).toBeNull();
    expect(table.street).toBe("flop");

    table.removePlayer("a");
    const a = table.getPlayer("a")!;
    expect(a.leaving).toBe(true);
    expect(a.status).toBe("allin");

    while (table.street !== "showdown") table.advanceRunoutStreet();
    expect(chipsInPlay(table)).toBe(before);
    // a's hand was live at showdown (evaluated)
    expect(a.handName).toBeDefined();

    // If the leaver won, only one funded player may remain and the hand can't start;
    // either way the leaver is removed before that check.
    try {
      table.startHand();
    } catch {
      // expected when < 2 funded players remain
    }
    expect(table.getPlayer("a")).toBeUndefined();
  });

  it("leaving can close the betting round (only opponent of an all-in player leaves)", () => {
    const { table } = setupTable(3);
    // Seat 0 (dealer/UTG in 3-handed) only has 10 chips.
    table.getPlayer("a")!.chips = 10;
    table.startHand();
    const before = chipsInPlay(table);

    // UTG (a) calls all-in for 10, SB (b) completes to 10, BB (c) has the option.
    expect(active(table).playerId).toBe("a");
    table.act("a", "call");
    expect(table.getPlayer("a")!.status).toBe("allin");
    table.act("b", "call");
    expect(active(table).playerId).toBe("c");

    // b leaves while c is on the clock -> c has nobody left to bet against.
    table.removePlayer("b");
    expect(table.street).not.toBe("preflop");
    expect(chipsInPlay(table)).toBe(before);
  });

  it("purges leaving players when the next hand starts", () => {
    const { table } = setupTable(3);
    table.startHand();
    const bystander = table
      .getOrderedPlayers()
      .find((p) => p.status === "playing" && p.seatIndex !== table.activeSeat)!;
    table.removePlayer(bystander.playerId);
    // finish the hand
    while (table.street !== "showdown") {
      const p = active(table);
      const av = table.getAvailableActions(p.playerId)!;
      table.act(p.playerId, av.canCheck ? "check" : "call");
    }
    expect(table.getEligibleCount()).toBe(2);
    table.startHand();
    expect(table.getPlayer(bystander.playerId)).toBeUndefined();
    expect(table.getOrderedPlayers()).toHaveLength(2);
  });

  it("rejects unknown action types instead of silently passing the turn", () => {
    const { table } = setupTable(3);
    table.startHand();
    const seat = table.activeSeat;
    const seq = table.turnSeq;
    expect(() =>
      table.act(active(table).playerId, "bogus" as never),
    ).toThrow();
    expect(table.activeSeat).toBe(seat);
    expect(table.turnSeq).toBe(seq);
  });

  it("bumps turnSeq on every applied action, but not on a rejected one", () => {
    const { table } = setupTable(3);
    table.startHand();
    const s0 = table.turnSeq;
    expect(() => table.act(active(table).playerId, "check")).toThrow(); // facing the BB
    expect(table.turnSeq).toBe(s0);
    table.act(active(table).playerId, "call");
    expect(table.turnSeq).toBe(s0 + 1);
    table.act(active(table).playerId, "fold");
    expect(table.turnSeq).toBe(s0 + 2);
  });

  it("does not record phantom losses for busted players or count rebuys as winnings", () => {
    const events: HandFinishedEvent[] = [];
    const { table } = setupTable(3, { onHandFinished: (e) => events.push(e) });
    const busted = table.getPlayer("c")!;
    busted.chips = 0; // busted before the hand: sits out
    table.startHand();
    // a folds; b (SB) rebuys? no — c rebuys mid-hand while not involved
    table.rebuy("c", 500);
    while (table.street !== "showdown") {
      const p = active(table);
      table.act(p.playerId, "fold");
    }
    const deltas = events.at(-1)!.deltas;
    expect(deltas.find((d) => d.playerId === "c")).toBeUndefined();
    expect(deltas.reduce((s, d) => s + d.delta, 0)).toBe(0);
  });

  describe("pre-actions", () => {
    it("cannot be set on your own turn (the view it was chosen from is outdated)", () => {
      const { table } = setupTable(3);
      table.startHand();
      try {
        table.setPreAction(active(table).playerId, { kind: "check_fold" });
        expect.fail("should throw");
      } catch (err) {
        expect(err).toBeInstanceOf(GameError);
        expect((err as GameError).code).toBe("STALE");
      }
    });

    it("check_fold folds when facing a bet, call_any calls", () => {
      const { table } = setupTable(3);
      table.startHand();
      // UTG (a) to act; b (SB) and c (BB) pre-select
      table.setPreAction("b", { kind: "check_fold" });
      table.setPreAction("c", { kind: "call_any" });
      table.act("a", "raise", 30);

      expect(active(table).playerId).toBe("b");
      expect(table.takePreActionDecision("b")).toEqual({ type: "fold" });
      table.act("b", "fold");
      expect(table.takePreActionDecision("c")).toEqual({ type: "call" });
    });

    it("'check' and exact 'call' are cancelled when the bet changes", () => {
      const { table } = setupTable(3);
      table.startHand();
      // b (SB) faces 5 more to call; c (BB) can check
      table.setPreAction("b", { kind: "call", amount: 5 });
      table.setPreAction("c", { kind: "check" });
      table.act("a", "raise", 30);
      expect(table.getPlayer("b")!.preAction).toBeUndefined();
      expect(table.getPlayer("c")!.preAction).toBeUndefined();
    });

    it("are cleared when the street changes", () => {
      const { table } = setupTable(3);
      table.startHand();
      table.setPreAction("c", { kind: "check_fold" });
      table.act("a", "call");
      table.act("b", "call");
      // c is now active; clear manually by acting
      table.act("c", "check");
      expect(table.street).toBe("flop");
      for (const p of table.getOrderedPlayers()) expect(p.preAction).toBeUndefined();
    });
  });
});
