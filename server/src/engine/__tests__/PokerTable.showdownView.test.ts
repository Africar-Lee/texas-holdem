import { describe, expect, it } from "vitest";
import { evaluateStrings } from "@pokertools/evaluator";
import type { Card } from "@holdem/shared";
import { createDeck, shuffleDeck } from "../deck.js";
import { bestFiveCards, evaluateSevenCards } from "../evaluator.js";
import { PokerTable } from "../PokerTable.js";

function setupTable(nPlayers: number) {
  const table = new PokerTable(
    "SDV",
    { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
    { stepByStepRunout: true },
  );
  const ids = ["a", "b", "c", "d"].slice(0, nPlayers);
  ids.forEach((id, i) => table.addPlayer(id, id.toUpperCase(), i, i === 0));
  return { table, ids };
}

const active = (t: PokerTable) => t.playersBySeat.get(t.activeSeat!)!;
const viewOf = (t: PokerTable, viewer: string, target: string) =>
  t.toPlayerView(viewer).players.find((p) => p.playerId === target)!;

function goAllIn(t: PokerTable) {
  const p = active(t);
  const avail = t.getAvailableActions(p.playerId)!;
  if (avail.canRaise || avail.canBet) {
    t.act(p.playerId, avail.canBet ? "bet" : "raise", avail.maxBetOrRaiseTo);
  } else {
    t.act(p.playerId, "call");
  }
}

describe("showdown view", () => {
  it("keeps hands hidden while betting is open, shows them once everyone is all-in", () => {
    const { table } = setupTable(2);
    table.startHand();
    const [x, y] = table.getOrderedPlayers();

    expect(viewOf(table, x.playerId, y.playerId).holeCards).toBeUndefined();

    goAllIn(table); // opener shoves
    expect(viewOf(table, x.playerId, y.playerId).holeCards).toBeUndefined();
    goAllIn(table); // caller calls all-in -> no betting left

    expect(table.activeSeat).toBeNull();
    expect(table.street).toBe("flop");
    expect(viewOf(table, x.playerId, y.playerId).holeCards).toEqual(y.holeCards);
    expect(viewOf(table, y.playerId, x.playerId).holeCards).toEqual(x.holeCards);
    // hand names / best five are only announced at showdown
    expect(viewOf(table, x.playerId, y.playerId).handName).toBeUndefined();
    expect(viewOf(table, x.playerId, y.playerId).bestCards).toBeUndefined();

    while (table.street !== "showdown") table.advanceRunoutStreet();

    for (const p of [x, y]) {
      const v = viewOf(table, x.playerId, p.playerId);
      const pool = [...p.holeCards, ...table.communityCards];
      expect(v.bestCards).toHaveLength(5);
      for (const c of v.bestCards!) expect(pool).toContain(c);
      expect(evaluateStrings(v.bestCards!)).toBe(
        evaluateSevenCards(p.holeCards, table.communityCards).score,
      );
    }
  });

  it("never reveals a folded hand, during the runout or at showdown", () => {
    const { table } = setupTable(3);
    table.startHand();
    // first to act folds, the other two get it all in
    const folder = active(table);
    table.act(folder.playerId, "fold");
    goAllIn(table);
    goAllIn(table);
    expect(table.activeSeat).toBeNull();

    const viewer = table.getOrderedPlayers().find((p) => p.playerId !== folder.playerId)!;
    expect(viewOf(table, viewer.playerId, folder.playerId).holeCards).toBeUndefined();
    while (table.street !== "showdown") table.advanceRunoutStreet();
    expect(viewOf(table, viewer.playerId, folder.playerId).holeCards).toBeUndefined();
    expect(viewOf(table, viewer.playerId, folder.playerId).bestCards).toBeUndefined();
  });

  it("does not reveal the winner's cards when everyone else folds", () => {
    const { table } = setupTable(2);
    table.startHand();
    const opener = active(table);
    table.act(opener.playerId, "raise", 40);
    const other = active(table);
    table.act(other.playerId, "fold");
    expect(table.street).toBe("showdown");
    expect(viewOf(table, other.playerId, opener.playerId).holeCards).toBeUndefined();
  });

  it("bestFiveCards picks five cards as strong as the full seven", () => {
    for (let i = 0; i < 3000; i++) {
      const deck = shuffleDeck(createDeck());
      const hole = deck.slice(0, 2) as Card[];
      const board = deck.slice(2, 7) as Card[];
      const best = bestFiveCards(hole, board);
      expect(best).toHaveLength(5);
      expect(new Set(best).size).toBe(5);
      for (const c of best) expect([...hole, ...board]).toContain(c);
      expect(evaluateStrings(best)).toBe(evaluateSevenCards(hole, board).score);
    }
  });
});
