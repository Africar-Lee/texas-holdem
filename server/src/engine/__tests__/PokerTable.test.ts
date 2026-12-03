import { describe, expect, it } from "vitest";
import type { Card } from "@holdem/shared";
import { PokerTable } from "../PokerTable.js";
import { createDeck } from "../deck.js";

/**
 * Helper to construct a deterministic deck where the given hole cards (per player in deal order)
 * and board cards (flop/turn/river with burns) are placed at the front of the deck.
 */
function buildRiggedDeck(
  holeCardsInDealOrder: [Card, Card][],
  flop: [Card, Card, Card],
  turn: Card,
  river: Card,
): Card[] {
  const used = new Set<Card>([
    ...holeCardsInDealOrder.flat(),
    ...flop,
    turn,
    river,
  ]);
  const remaining = createDeck().filter((c) => !used.has(c));
  const burn = () => remaining.shift()!;

  const round1 = holeCardsInDealOrder.map((h) => h[0]);
  const round2 = holeCardsInDealOrder.map((h) => h[1]);

  return [
    ...round1,
    ...round2,
    burn(),
    ...flop,
    burn(),
    turn,
    burn(),
    river,
    ...remaining,
  ];
}

describe("PokerTable Core Engine", () => {
  it("runs a full 3-player hand with anti-cheat hole card masking and chip conservation", () => {
    const table = new PokerTable("ROOM1", {
      maxPlayers: 6,
      startingChips: 1000,
      smallBlind: 5,
      bigBlind: 10,
    });

    table.addPlayer("p1", "Alice", 0, true);
    table.addPlayer("p2", "Bob", 1);
    table.addPlayer("p3", "Carol", 2);

    // Deal order starts left of dealer(0): seat 1 (Bob), seat 2 (Carol), seat 0 (Alice)
    const deck = buildRiggedDeck(
      [
        ["Kh", "Kd"], // Bob: KK
        ["2c", "7d"], // Carol: 27o
        ["As", "Ad"], // Alice: AA
      ],
      ["Ah", "9s", "4c"],
      "Js",
      "3h",
    );

    table.startHand(deck);

    // Verify blinds & button: Dealer=0 (Alice), SB=1 (Bob, 5), BB=2 (Carol, 10)
    expect(table.dealerSeat).toBe(0);
    expect(table.sbSeat).toBe(1);
    expect(table.bbSeat).toBe(2);
    // 3 players: UTG is seat 0 (Alice)
    expect(table.activeSeat).toBe(0);

    // Anti-cheat: Alice only sees her own cards, not Bob's or Carol's
    const aliceView = table.toPlayerView("p1");
    expect(aliceView.players[0].holeCards).toEqual(["As", "Ad"]);
    expect(aliceView.players[1].holeCards).toBeUndefined();
    expect(aliceView.players[2].holeCards).toBeUndefined();

    // Preflop: Alice raises to 30, Bob calls 30, Carol folds
    table.act("p1", "raise", 30);
    table.act("p2", "call");
    table.act("p3", "fold");

    // Flop: Post-flop first to act left of dealer(0) is seat 1 (Bob)
    expect(table.street).toBe("flop");
    expect(table.activeSeat).toBe(1);
    expect(table.totalPot).toBe(70); // 30 + 30 + 10

    table.act("p2", "check");
    table.act("p1", "bet", 50);
    table.act("p2", "call");

    expect(table.street).toBe("turn");
    table.act("p2", "check");
    table.act("p1", "check");

    expect(table.street).toBe("river");
    table.act("p2", "check");
    table.act("p1", "check");

    expect(table.street).toBe("showdown");
    expect(table.showdownResults).toHaveLength(1);
    expect(table.showdownResults![0].winnerIds).toEqual(["p1"]);
    expect(table.showdownResults![0].potAmount).toBe(170);

    // Showdown reveals non-folded hands
    const bobViewAtShowdown = table.toPlayerView("p2");
    expect(bobViewAtShowdown.players[0].holeCards).toEqual(["As", "Ad"]);
    expect(bobViewAtShowdown.players[2].holeCards).toBeUndefined(); // Carol folded!

    // Chip conservation: 1000 * 3 = 3000
    const totalChips = table
      .getOrderedPlayers()
      .reduce((s, p) => s + p.chips, 0);
    expect(totalChips).toBe(3000);
    expect(table.getPlayer("p1")!.chips).toBe(1090);
    expect(table.getPlayer("p2")!.chips).toBe(920);
    expect(table.getPlayer("p3")!.chips).toBe(990);
  });

  it("enforces Heads-Up blind and action order (Dealer = SB, acts 1st preflop, 2nd postflop)", () => {
    const table = new PokerTable("HU01", {
      maxPlayers: 2,
      startingChips: 500,
      smallBlind: 5,
      bigBlind: 10,
    });

    table.addPlayer("p1", "Alice", 0, true);
    table.addPlayer("p2", "Bob", 1);

    const deck = buildRiggedDeck(
      [
        ["Qc", "Qd"], // p2 (BB)
        ["As", "Kc"], // p1 (Dealer/SB)
      ],
      ["2s", "5h", "9d"],
      "Jc",
      "4h",
    );

    table.startHand(deck);

    expect(table.dealerSeat).toBe(0);
    expect(table.sbSeat).toBe(0);
    expect(table.bbSeat).toBe(1);
    // Heads-up preflop: Dealer/SB (seat 0) acts first
    expect(table.activeSeat).toBe(0);

    table.act("p1", "call"); // SB calls 10
    expect(table.activeSeat).toBe(1);
    table.act("p2", "check"); // BB checks option

    // Postflop: BB (seat 1) acts first, Dealer (seat 0) acts second
    expect(table.street).toBe("flop");
    expect(table.activeSeat).toBe(1);
    table.act("p2", "check");
    expect(table.activeSeat).toBe(0);
  });

  it("correctly splits multi-way all-in main pot, side pot, and refunds uncalled excess", () => {
    const table = new PokerTable("SIDE1", {
      maxPlayers: 6,
      startingChips: 1000,
      smallBlind: 5,
      bigBlind: 10,
    });

    const p1 = table.addPlayer("p1", "Short", 0, true); // 100 chips
    const p2 = table.addPlayer("p2", "Mid", 1); // 300 chips
    const p3 = table.addPlayer("p3", "Deep", 2); // 1000 chips
    p1.chips = 100;
    p1.chipsAtHandStart = 100;
    p2.chips = 300;
    p2.chipsAtHandStart = 300;
    p3.chips = 1000;
    p3.chipsAtHandStart = 1000;

    // Dealer = 0 (Short), SB = 1 (Mid, 5), BB = 2 (Deep, 10)
    // Deal order: Mid, Deep, Short
    const deck = buildRiggedDeck(
      [
        ["Ks", "Kd"], // Mid: KK (beats Deep's QQ)
        ["Qs", "Qd"], // Deep: QQ
        ["As", "Ad"], // Short: AA (wins main pot!)
      ],
      ["2c", "7h", "9d"],
      "4s",
      "8c",
    );

    table.startHand(deck);

    // UTG is seat 0 (Short)
    table.act("p1", "raise", 100); // Short all-in 100
    table.act("p2", "raise", 300); // Mid all-in 300
    table.act("p3", "raise", 1000); // Deep all-in 1000 (700 uncalled!)

    expect(table.street).toBe("showdown");
    // Uncalled 700 returned to Deep:
    // Main pot = 100 * 3 = 300 (Short, Mid, Deep) -> Short wins 300 (AA)
    // Side pot = (300 - 100) * 2 = 400 (Mid, Deep) -> Mid wins 400 (KK)
    expect(table.pots).toEqual([
      { amount: 300, eligiblePlayerIds: ["p1", "p2", "p3"] },
      { amount: 400, eligiblePlayerIds: ["p2", "p3"] },
    ]);
    expect(p1.chips).toBe(300);
    expect(p2.chips).toBe(400);
    expect(p3.chips).toBe(700);
    expect(p1.chips + p2.chips + p3.chips).toBe(1400);
  });

  it("splits pot evenly in a 3-way tie when board plays", () => {
    const table = new PokerTable("SPLIT", {
      maxPlayers: 6,
      startingChips: 100,
      smallBlind: 5,
      bigBlind: 10,
    });

    const p1 = table.addPlayer("p1", "DealerP1", 0, true);
    const p2 = table.addPlayer("p2", "LeftOfDealer", 1);
    const p3 = table.addPlayer("p3", "BB", 2);
    p1.chips = 100;
    p2.chips = 100;
    p3.chips = 21;

    // Board makes Royal Flush -> 3-way tie
    const deck = buildRiggedDeck(
      [
        ["2c", "3d"], // p2
        ["4c", "5d"], // p3
        ["6c", "7d"], // p1
      ],
      ["As", "Ks", "Qs"],
      "Js",
      "Ts",
    );

    table.startHand(deck);
    table.act("p1", "call"); // 10
    table.act("p2", "call"); // 10
    table.act("p3", "raise", 21); // all-in 21
    table.act("p1", "call"); // 21
    table.act("p2", "call"); // 21

    // p1 & p2 still have 79 chips each -> check down flop, turn, river
    for (let i = 0; i < 3; i++) {
      table.act("p2", "check");
      table.act("p1", "check");
    }

    expect(table.street).toBe("showdown");
    expect(p1.chips).toBe(100);
    expect(p2.chips).toBe(100);
    expect(p3.chips).toBe(21);
    expect(p1.chips + p2.chips + p3.chips).toBe(221);
  });

  it("awards odd chip left of dealer in a 2-way split pot of odd size", () => {
    const table = new PokerTable("ODD1", {
      maxPlayers: 6,
      startingChips: 100,
      smallBlind: 5,
      bigBlind: 11, // odd BB = 11 -> total pot with fold or limp = odd!
    });
    // Wait: constructor enforces bigBlind >= smallBlind * 2 (22? No, 11 >= 10!)
    table.addPlayer("p1", "Dealer", 0, true);
    table.addPlayer("p2", "SB", 1);
    table.addPlayer("p3", "BB", 2);

    const deck = buildRiggedDeck(
      [
        ["2c", "3d"], // p2 (seat 1, left of dealer!)
        ["4c", "5d"], // p3 (seat 2)
        ["6c", "7d"], // p1 (seat 0, dealer)
      ],
      ["As", "Ks", "Qs"],
      "Js",
      "Ts",
    );

    table.startHand(deck);
    // Dealer=0(p1), SB=1(p2, 5), BB=2(p3, 11)
    table.act("p1", "call"); // p1 puts 11
    table.act("p2", "fold"); // p2 forfeits 5 dead money!
    table.act("p3", "check"); // pot = 11 + 11 + 5 = 27 (odd!) between p1(seat 0) and p3(seat 2)

    // Check-down to showdown
    table.act("p3", "check");
    table.act("p1", "check");
    table.act("p3", "check");
    table.act("p1", "check");
    table.act("p3", "check");
    table.act("p1", "check");

    expect(table.street).toBe("showdown");
    // Pot = 27. Base = 13 each. Remainder = 1 goes clockwise from dealer(0): seat 2 (p3) is closer left of 0 than seat 0 itself!
    // dist(seat 2) = (2 - 0 - 1) = 1; dist(seat 0) = (0 - 0 - 1 + 6) = 5. So p3 gets 14, p1 gets 13!
    expect(table.getPlayer("p3")!.chips).toBe(100 - 11 + 14);
    expect(table.getPlayer("p1")!.chips).toBe(100 - 11 + 13);
    expect(table.getPlayer("p2")!.chips).toBe(95);
  });

  it("does not reopen raising after a short all-in for an already-acted player, but allows unacted player to raise", () => {
    const table = new PokerTable("SHORT", {
      maxPlayers: 6,
      startingChips: 1000,
      smallBlind: 5,
      bigBlind: 10,
    });

    table.addPlayer("p1", "Raiser", 0, true);
    const p2 = table.addPlayer("p2", "ShortAllin", 1);
    table.addPlayer("p3", "Unacted", 2);
    p2.chips = 65;

    table.startHand();
    // Dealer=0, SB=1(5), BB=2(10). UTG=0(p1)
    table.act("p1", "raise", 50); // full raise (increment = 40)
    table.act("p2", "raise", 65); // short all-in (+15 < 40!)

    // Turn is p3 (BB), who has NOT acted since raise to 50 -> CAN raise!
    const p3Avail = table.getAvailableActions("p3")!;
    expect(p3Avail.canRaise).toBe(true);
    expect(p3Avail.minBetOrRaiseTo).toBe(65 + 40);

    // If p3 just calls 65, action returns to p1 who already acted at 50 -> CANNOT re-raise!
    table.act("p3", "call");
    const p1Avail = table.getAvailableActions("p1")!;
    expect(p1Avail.canCall).toBe(true);
    expect(p1Avail.callAmount).toBe(15);
    expect(p1Avail.canRaise).toBe(false);
    expect(() => table.act("p1", "raise", 150)).toThrow();

    table.act("p1", "call");
    expect(table.street).toBe("flop");
  });

  it("handles blind escalation and rebuy rules accurately", () => {
    const table = new PokerTable("REB", {
      maxPlayers: 4,
      startingChips: 100,
      smallBlind: 5,
      bigBlind: 10,
      enableBlindEscalation: true,
      blindEscalationHands: 2,
      allowRebuy: true,
    });

    table.addPlayer("p1", "A", 0, true);
    table.addPlayer("p2", "B", 1);

    // Hand 1: level 1 (5/10)
    table.startHand();
    expect(table.blindLevel).toBe(1);
    expect(table.currentSmallBlind).toBe(5);
    expect(table.currentBigBlind).toBe(10);
    // Cannot rebuy while active in hand
    expect(() => table.rebuy("p1", 100)).toThrow();
    table.act("p1", "fold"); // p2 wins

    // Hand 2: still level 1
    table.startHand();
    expect(table.blindLevel).toBe(1);
    table.act("p2", "fold");

    // Hand 3: escalates to level 2 (1.5x -> 8/16)
    table.startHand();
    expect(table.blindLevel).toBe(2);
    expect(table.currentSmallBlind).toBe(8);
    expect(table.currentBigBlind).toBe(16);
    table.act("p1", "fold");

    // Rebuy works after hand ends
    table.rebuy("p1", 200);
    expect(table.getPlayer("p1")!.totalBuyIn).toBe(300);

    // One-click resetGame restores chips, blinds, and handNumber
    table.resetGame(true);
    expect(table.handNumber).toBe(1);
    expect(table.blindLevel).toBe(1);
    expect(table.currentSmallBlind).toBe(5);
    expect(table.currentBigBlind).toBe(10);
    expect(table.getPlayer("p1")!.totalBuyIn).toBe(100);
    expect(table.getPlayer("p2")!.totalBuyIn).toBe(100);
  });
});
