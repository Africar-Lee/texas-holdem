import { describe, expect, it } from "vitest";
import type { Card } from "@holdem/shared";
import { describeLiveHand } from "../evaluator.js";
import { PokerTable } from "../PokerTable.js";

const h = (s: string) => s.split(" ") as Card[];

describe("describeLiveHand", () => {
  it("is silent before the flop", () => {
    expect(describeLiveHand(h("Ah Kh"), [])).toBeNull();
  });

  it.each([
    ["Kh Kd", "2c 7s 9d", "一对 K"],
    ["Ah 7c", "Kd 7s 2h", "一对 7"],
    ["Kh 7c", "Kd 7s 2h", "两对 K 7"],
    ["9h 9c", "9d 4s 2h", "三条 9"],
    ["9h 9c", "9d 9s 2h", "四条 9"],
    ["Ah Qc", "Kd 7s 2h 3c", "高牌 A"],
    ["Ah 2c", "3d 4s 5h", "顺子"],
    ["9h 9c", "9d 4s 4h", "葫芦"],
  ])("%s on %s → %s", (hole, board, want) => {
    expect(describeLiveHand(h(hole), h(board))).toBe(want);
  });

  it("names draws on the flop and turn only", () => {
    expect(describeLiveHand(h("Ah 5h"), h("Kh 9h 2c"))).toBe("高牌 A · 同花听牌");
    expect(describeLiveHand(h("8c 9d"), h("Ts Jh 2c"))).toBe("高牌 J · 顺子听牌"); // 7 or Q
    expect(describeLiveHand(h("8c 9d"), h("Js Qh 2c"))).toBe("高牌 Q · 卡顺听牌"); // T only
    expect(describeLiveHand(h("Ac 2d"), h("3s 4h Kc"))).toBe("高牌 A · 卡顺听牌"); // wheel needs 5
    expect(describeLiveHand(h("Ah 5h"), h("Kh 9h 2c 3d 7s"))).toBe("高牌 A"); // river: no draws
  });

  it("does not credit a draw that lies entirely on the board", () => {
    // 5-6-7-8 on board: the straight draw is everyone's, not yours.
    expect(describeLiveHand(h("Kc 2d"), h("5s 6h 7c 8d"))).toBe("高牌 K");
  });

  it("keeps a flush draw next to a made pair", () => {
    expect(describeLiveHand(h("Ah Kh"), h("Kd 9h 2h"))).toBe("一对 K · 同花听牌");
  });
});

describe("handHint in the player's view", () => {
  it("shows only the viewer's own hand, from the flop", () => {
    const t = new PokerTable(
      "HH",
      { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
      { stepByStepRunout: true },
    );
    t.addPlayer("a", "A", 0, true);
    t.addPlayer("b", "B", 1, false);
    t.startHand();
    expect(t.toPlayerView("a").handHint).toBeUndefined(); // preflop
    // play to the flop
    for (let i = 0; i < 4 && t.street === "preflop"; i++) {
      const p = t.playersBySeat.get(t.activeSeat!)!;
      const avail = t.getAvailableActions(p.playerId)!;
      t.act(p.playerId, avail.canCheck ? "check" : "call");
    }
    expect(t.street).toBe("flop");
    for (const id of ["a", "b"]) {
      const view = t.toPlayerView(id);
      const me = t.getPlayer(id)!;
      expect(view.handHint).toBe(
        // same words the evaluator gives for this player's own cards
        describeLiveHand(me.holeCards, t.communityCards),
      );
    }
  });
});

