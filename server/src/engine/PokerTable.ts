import type {
  ActionLogEntry,
  ActionType,
  AvailableActions,
  Card,
  PlayerStatus,
  PotView,
  PublicPlayerView,
  RoomConfig,
  RoomStateView,
  ShowdownWinnerView,
  Street,
} from "@holdem/shared";
import { createDeck, shuffleDeck } from "./deck.js";
import { evaluateSevenCards } from "./evaluator.js";
import { calculatePots, distributePotChips } from "./pots.js";

const BLIND_MULTIPLIERS = [1, 1.5, 2, 3, 4, 5, 8, 10, 15, 20, 30, 40, 50];

export interface InternalPlayer {
  playerId: string;
  nickname: string;
  seatIndex: number;
  chips: number;
  currentBet: number;
  totalBetInHand: number;
  status: PlayerStatus;
  connected: boolean;
  isHost: boolean;
  isBot: boolean;
  holeCards: Card[];
  lastAction?: string;
  handName?: string;
  lastActedRaiseVersion: number;
  totalBuyIn: number;
  handsPlayed: number;
  handsWon: number;
  chipsAtHandStart: number;
}

export interface HandFinishedEvent {
  handNumber: number;
  summary: string;
  deltas: Array<{
    playerId: string;
    nickname: string;
    delta: number;
    chipsAfter: number;
  }>;
  winnerIds: string[];
}

export interface TableHooks {
  onHandFinished?: (event: HandFinishedEvent) => void;
  stepByStepRunout?: boolean;
}

export class PokerTable {
  public readonly roomCode: string;
  public config: RoomConfig;
  public phase: "lobby" | "playing" | "paused" = "lobby";
  public street: Street = "waiting";
  public handNumber = 0;
  public blindLevel = 1;
  public currentSmallBlind: number;
  public currentBigBlind: number;

  public dealerSeat: number | null = null;
  public sbSeat: number | null = null;
  public bbSeat: number | null = null;
  public activeSeat: number | null = null;
  public turnDeadline: number | null = null;

  public communityCards: Card[] = [];
  public pots: PotView[] = [];
  public currentHighestBet = 0;
  public lastFullRaiseIncrement: number;
  public streetRaiseVersion = 1;

  public playersBySeat: Map<number, InternalPlayer> = new Map();
  public showdownResults?: ShowdownWinnerView[];
  public logs: ActionLogEntry[] = [];

  private deck: Card[] = [];
  private logSeq = 0;
  private hooks: TableHooks;

  constructor(
    roomCode: string,
    config: Partial<RoomConfig> = {},
    hooks: TableHooks = {},
  ) {
    this.roomCode = roomCode;
    this.config = {
      maxPlayers: clampInt(config.maxPlayers ?? 6, 2, 9),
      startingChips: clampInt(config.startingChips ?? 1000, 100, 10_000_000),
      smallBlind: clampInt(config.smallBlind ?? 5, 1, 100_000),
      bigBlind: clampInt(config.bigBlind ?? 10, 2, 200_000),
      enableBlindEscalation: config.enableBlindEscalation ?? false,
      blindEscalationHands: clampInt(config.blindEscalationHands ?? 10, 2, 100),
      allowRebuy: config.allowRebuy ?? true,
      actionTimeoutSec: clampInt(config.actionTimeoutSec ?? 30, 0, 120),
      hasPassword: config.hasPassword ?? false,
    };
    if (this.config.bigBlind < this.config.smallBlind * 2) {
      this.config.bigBlind = this.config.smallBlind * 2;
    }
    this.currentSmallBlind = this.config.smallBlind;
    this.currentBigBlind = this.config.bigBlind;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.hooks = hooks;
  }

  public get totalPot(): number {
    return this.pots.reduce((s, p) => s + p.amount, 0);
  }

  public addLog(text: string, kind: ActionLogEntry["kind"] = "system"): void {
    this.logSeq += 1;
    this.logs.push({
      id: `${this.handNumber}-${this.logSeq}`,
      timestamp: Date.now(),
      handNumber: this.handNumber,
      text,
      kind,
    });
    if (this.logs.length > 80) {
      this.logs = this.logs.slice(-80);
    }
  }

  public getPlayer(playerId: string): InternalPlayer | undefined {
    for (const p of this.playersBySeat.values()) {
      if (p.playerId === playerId) return p;
    }
    return undefined;
  }

  public getOrderedPlayers(): InternalPlayer[] {
    return Array.from(this.playersBySeat.values()).sort(
      (a, b) => a.seatIndex - b.seatIndex,
    );
  }

  public findFirstEmptySeat(): number | null {
    for (let i = 0; i < this.config.maxPlayers; i++) {
      if (!this.playersBySeat.has(i)) return i;
    }
    return null;
  }

  public addPlayer(
    playerId: string,
    nickname: string,
    preferredSeat?: number,
    isHost = false,
    isBot = false,
  ): InternalPlayer {
    if (this.getPlayer(playerId)) {
      throw new Error("玩家已在房间中");
    }

    let seatIndex: number | null = null;
    if (
      preferredSeat !== undefined &&
      preferredSeat >= 0 &&
      preferredSeat < this.config.maxPlayers &&
      !this.playersBySeat.has(preferredSeat)
    ) {
      seatIndex = preferredSeat;
    } else {
      seatIndex = this.findFirstEmptySeat();
    }

    if (seatIndex === null) {
      throw new Error("房间座位已满");
    }

    const player: InternalPlayer = {
      playerId,
      nickname,
      seatIndex,
      chips: this.config.startingChips,
      currentBet: 0,
      totalBetInHand: 0,
      status: "sitting",
      connected: true,
      isHost,
      isBot,
      holeCards: [],
      lastActedRaiseVersion: 0,
      totalBuyIn: this.config.startingChips,
      handsPlayed: 0,
      handsWon: 0,
      chipsAtHandStart: this.config.startingChips,
    };

    this.playersBySeat.set(seatIndex, player);
    this.addLog(`${nickname} 加入了牌桌（座位 ${seatIndex + 1}）`, "system");
    return player;
  }

  public removePlayer(playerId: string): { wasHost: boolean } {
    const player = this.getPlayer(playerId);
    if (!player) return { wasHost: false };

    if (
      this.phase === "playing" &&
      this.street !== "waiting" &&
      this.street !== "showdown" &&
      player.status === "playing"
    ) {
      // Auto-fold if leaving mid-hand
      this.act(playerId, "fold");
    }

    const wasHost = player.isHost;
    this.playersBySeat.delete(player.seatIndex);
    this.addLog(`${player.nickname} 离开了牌桌`, "system");

    if (wasHost) {
      const next = this.getOrderedPlayers().find((p) => !p.isBot);
      if (next) {
        next.isHost = true;
        this.addLog(`${next.nickname} 成为新房主`, "system");
      }
    }

    // If too few players remain during lobby/showdown
    if (this.getOrderedPlayers().length < 2 && this.street === "showdown") {
      this.phase = "lobby";
      this.street = "waiting";
    }

    return { wasHost };
  }

  public rebuy(playerId: string, amount?: number): number {
    if (!this.config.allowRebuy) {
      throw new Error("房主未开启中途补码");
    }
    const player = this.getPlayer(playerId);
    if (!player) {
      throw new Error("玩家不在房间中");
    }
    if (
      this.street !== "waiting" &&
      this.street !== "showdown" &&
      (player.status === "playing" || player.status === "allin")
    ) {
      throw new Error("本局进行中，请在本局结束或弃牌后再补码");
    }

    const addAmount = clampInt(
      amount ?? this.config.startingChips,
      1,
      10_000_000,
    );
    player.chips += addAmount;
    player.totalBuyIn += addAmount;
    if (player.status === "sitting_out") {
      player.status = "sitting";
    }
    this.addLog(`${player.nickname} 补码 +${addAmount}（当前 ${player.chips}）`, "system");
    return addAmount;
  }

  /**
   * Resets the entire table session: restores all seated players to startingChips,
   * resets handNumber/blindLevel/dealer/pots, and optionally starts hand #1 immediately.
   */
  public resetGame(autoStart = true): void {
    this.phase = "lobby";
    this.street = "waiting";
    this.handNumber = 0;
    this.blindLevel = 1;
    this.currentSmallBlind = this.config.smallBlind;
    this.currentBigBlind = this.config.bigBlind;
    this.dealerSeat = null;
    this.sbSeat = null;
    this.bbSeat = null;
    this.activeSeat = null;
    this.turnDeadline = null;
    this.communityCards = [];
    this.pots = [];
    this.showdownResults = undefined;
    this.currentHighestBet = 0;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.streetRaiseVersion = 1;
    this.deck = [];

    for (const p of this.playersBySeat.values()) {
      p.chips = this.config.startingChips;
      p.totalBuyIn = this.config.startingChips;
      p.chipsAtHandStart = this.config.startingChips;
      p.currentBet = 0;
      p.totalBetInHand = 0;
      p.holeCards = [];
      p.lastAction = undefined;
      p.handName = undefined;
      p.lastActedRaiseVersion = 0;
      p.handsPlayed = 0;
      p.handsWon = 0;
      p.status = "sitting";
    }

    this.addLog(
      `房主一键重开牌局，全员筹码重置为 ${this.config.startingChips}`,
      "system",
    );

    if (autoStart && this.getEligibleCount() >= 2) {
      this.startHand();
    }
  }

  public updateConfig(partial: Partial<RoomConfig>): void {
    if (this.street !== "waiting" && this.street !== "showdown") {
      throw new Error("牌局进行中无法修改设置，请在本局结束后修改");
    }
    if (partial.maxPlayers !== undefined) {
      const occupiedMax = Math.max(
        0,
        ...Array.from(this.playersBySeat.keys()).map((s) => s + 1),
      );
      const nextMax = clampInt(partial.maxPlayers, 2, 9);
      if (nextMax < occupiedMax) {
        throw new Error("新的人数上限不能小于当前已入座的最高座位号");
      }
      this.config.maxPlayers = nextMax;
    }
    if (partial.startingChips !== undefined) {
      this.config.startingChips = clampInt(
        partial.startingChips,
        100,
        10_000_000,
      );
    }
    if (partial.smallBlind !== undefined) {
      this.config.smallBlind = clampInt(partial.smallBlind, 1, 100_000);
    }
    if (partial.bigBlind !== undefined) {
      this.config.bigBlind = clampInt(partial.bigBlind, 2, 200_000);
    }
    if (this.config.bigBlind < this.config.smallBlind * 2) {
      this.config.bigBlind = this.config.smallBlind * 2;
    }
    if (partial.enableBlindEscalation !== undefined) {
      this.config.enableBlindEscalation = partial.enableBlindEscalation;
    }
    if (partial.blindEscalationHands !== undefined) {
      this.config.blindEscalationHands = clampInt(
        partial.blindEscalationHands,
        2,
        100,
      );
    }
    if (partial.allowRebuy !== undefined) {
      this.config.allowRebuy = partial.allowRebuy;
    }
    if (partial.actionTimeoutSec !== undefined) {
      this.config.actionTimeoutSec = clampInt(partial.actionTimeoutSec, 0, 120);
    }
    if (partial.hasPassword !== undefined) {
      this.config.hasPassword = partial.hasPassword;
    }

    this.recomputeCurrentBlinds();
    this.addLog("房主更新了房间规则设置", "system");
  }

  private recomputeCurrentBlinds(): void {
    if (!this.config.enableBlindEscalation) {
      this.blindLevel = 1;
      this.currentSmallBlind = this.config.smallBlind;
      this.currentBigBlind = this.config.bigBlind;
      return;
    }
    const handIdx = Math.max(0, this.handNumber - 1);
    const levelIdx = Math.min(
      BLIND_MULTIPLIERS.length - 1,
      Math.floor(handIdx / this.config.blindEscalationHands),
    );
    const mult = BLIND_MULTIPLIERS[levelIdx];
    this.blindLevel = levelIdx + 1;
    this.currentSmallBlind = Math.max(1, Math.round(this.config.smallBlind * mult));
    this.currentBigBlind = Math.max(
      this.currentSmallBlind * 2,
      Math.round(this.config.bigBlind * mult),
    );
  }

  public getEligibleCount(): number {
    return this.getOrderedPlayers().filter(
      (p) => p.chips > 0 && p.status !== "sitting_out",
    ).length;
  }

  /**
   * Starts a new hand. Accepts an optional predetermined deck (top card at index 0) for deterministic unit tests.
   */
  public startHand(customDeck?: Card[]): void {
    if (
      this.street !== "waiting" &&
      this.street !== "showdown"
    ) {
      throw new Error("当前牌局尚未结束");
    }

    for (const p of this.playersBySeat.values()) {
      p.currentBet = 0;
      p.totalBetInHand = 0;
      p.holeCards = [];
      p.lastAction = undefined;
      p.handName = undefined;
      p.lastActedRaiseVersion = 0;
      if (p.chips <= 0) {
        p.status = "sitting_out";
      } else if (p.status !== "sitting_out") {
        p.status = "sitting";
      }
    }

    const eligible = this.getOrderedPlayers().filter(
      (p) => p.chips > 0 && p.status !== "sitting_out",
    );
    if (eligible.length < 2) {
      this.phase = "lobby";
      this.street = "waiting";
      this.activeSeat = null;
      throw new Error("至少需要 2 名有筹码的玩家才能开始");
    }

    this.phase = "playing";
    this.handNumber += 1;
    this.recomputeCurrentBlinds();

    this.street = "preflop";
    this.communityCards = [];
    this.pots = [];
    this.showdownResults = undefined;
    this.currentHighestBet = 0;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.streetRaiseVersion = 1;

    this.deck = customDeck ? [...customDeck] : shuffleDeck(createDeck());

    // Mark active participants
    for (const p of eligible) {
      p.status = "playing";
      p.handsPlayed += 1;
      p.chipsAtHandStart = p.chips;
    }

    // Rotate dealer button clockwise among eligible seats
    const eligibleSeats = eligible.map((p) => p.seatIndex);
    if (this.dealerSeat === null) {
      this.dealerSeat = eligibleSeats[0];
    } else {
      this.dealerSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
    }

    // Assign SB / BB (Heads-up: Dealer = SB, other = BB)
    if (eligibleSeats.length === 2) {
      this.sbSeat = this.dealerSeat;
      this.bbSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
    } else {
      this.sbSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
      this.bbSeat = this.findNextSeatInList(this.sbSeat, eligibleSeats);
    }

    const sbPlayer = this.playersBySeat.get(this.sbSeat)!;
    const bbPlayer = this.playersBySeat.get(this.bbSeat)!;

    const sbPosted = this.postBlind(sbPlayer, this.currentSmallBlind, "小盲");
    const bbPosted = this.postBlind(bbPlayer, this.currentBigBlind, "大盲");

    this.currentHighestBet = Math.max(sbPosted, bbPosted);
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.updatePotsSnapshot();

    // Deal 2 hole cards to each eligible player starting left of dealer
    const firstDealSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
    const dealOrder = this.rotateSeatsStartingAt(eligibleSeats, firstDealSeat);
    for (let round = 0; round < 2; round++) {
      for (const s of dealOrder) {
        const card = this.deck.shift();
        if (!card) throw new Error("牌堆不足");
        this.playersBySeat.get(s)!.holeCards.push(card);
      }
    }

    this.addLog(
      `--- 第 ${this.handNumber} 局开始（盲注 ${this.currentSmallBlind}/${this.currentBigBlind}） ---`,
      "street",
    );

    // Determine first actor pre-flop:
    // Heads-up: SB (Dealer) acts first; 3+ players: UTG (next after BB)
    const startSearchFrom =
      eligibleSeats.length === 2 ? this.dealerSeat : this.bbSeat;
    // Wait: in Heads-Up, we want dealerSeat itself if still 'playing'
    const firstActor =
      eligibleSeats.length === 2
        ? sbPlayer.status === "playing"
          ? sbPlayer.seatIndex
          : this.findNextActingSeat(sbPlayer.seatIndex)
        : this.findNextActingSeat(startSearchFrom);

    this.activeSeat = firstActor;

    // Check if betting is already closed (e.g. both blinds all-in or 1 playing player already covering)
    if (this.isBettingRoundComplete()) {
      this.finishBettingRound(this.hooks.stepByStepRunout ?? false);
    }
  }

  private postBlind(
    player: InternalPlayer,
    blindAmount: number,
    label: string,
  ): number {
    const posted = Math.min(player.chips, blindAmount);
    player.chips -= posted;
    player.currentBet += posted;
    player.totalBetInHand += posted;
    if (player.chips === 0) {
      player.status = "allin";
      player.lastAction = `${label} All-in ${posted}`;
    } else {
      player.lastAction = `${label} ${posted}`;
    }
    return posted;
  }

  public getAvailableActions(playerId: string): AvailableActions | undefined {
    if (
      this.street === "waiting" ||
      this.street === "showdown" ||
      this.activeSeat === null
    ) {
      return undefined;
    }
    const player = this.playersBySeat.get(this.activeSeat);
    if (!player || player.playerId !== playerId || player.status !== "playing") {
      return undefined;
    }

    const toCall = Math.max(0, this.currentHighestBet - player.currentBet);
    const callAmount = Math.min(player.chips, toCall);
    const maxBetOrRaiseTo = player.currentBet + player.chips;
    const hasReopenRight = player.lastActedRaiseVersion < this.streetRaiseVersion;

    const canCheck = toCall === 0;
    const canCall = toCall > 0;
    const isOpeningBet = this.currentHighestBet === 0;
    const canBet = isOpeningBet && player.chips > 0;
    const canRaise = !isOpeningBet && player.chips > toCall && hasReopenRight;

    let minBetOrRaiseTo = maxBetOrRaiseTo;
    if (canBet) {
      minBetOrRaiseTo = Math.min(maxBetOrRaiseTo, this.currentBigBlind);
    } else if (canRaise) {
      minBetOrRaiseTo = Math.min(
        maxBetOrRaiseTo,
        this.currentHighestBet + this.lastFullRaiseIncrement,
      );
    }

    return {
      canFold: true,
      canCheck,
      canCall,
      callAmount,
      canBet,
      canRaise,
      minBetOrRaiseTo,
      maxBetOrRaiseTo,
      isAllInCall: canCall && player.chips <= toCall,
    };
  }

  public act(playerId: string, type: ActionType, amount?: number): void {
    if (
      this.street === "waiting" ||
      this.street === "showdown" ||
      this.activeSeat === null
    ) {
      throw new Error("当前不在可操作阶段");
    }

    const player = this.playersBySeat.get(this.activeSeat);
    if (!player || player.playerId !== playerId) {
      throw new Error("还没轮到你操作");
    }

    const avail = this.getAvailableActions(playerId);
    if (!avail) {
      throw new Error("当前无法执行操作");
    }

    switch (type) {
      case "fold": {
        player.status = "folded";
        player.lastAction = "弃牌";
        this.addLog(`${player.nickname} 弃牌`, "action");

        const nonFolded = this.getOrderedPlayers().filter(
          (p) => p.status === "playing" || p.status === "allin",
        );
        if (nonFolded.length === 1) {
          this.resolveAllFolded(nonFolded[0]);
          return;
        }
        break;
      }

      case "check": {
        if (!avail.canCheck) {
          throw new Error("当前不能过牌，需要跟注或弃牌");
        }
        player.lastActedRaiseVersion = this.streetRaiseVersion;
        player.lastAction = "过牌";
        this.addLog(`${player.nickname} 过牌`, "action");
        break;
      }

      case "call": {
        if (!avail.canCall) {
          throw new Error("当前无需跟注，请过牌");
        }
        const paid = avail.callAmount;
        player.chips -= paid;
        player.currentBet += paid;
        player.totalBetInHand += paid;
        player.lastActedRaiseVersion = this.streetRaiseVersion;

        if (player.chips === 0) {
          player.status = "allin";
          player.lastAction = `All-in ${player.currentBet}`;
          this.addLog(
            `${player.nickname} 跟注 All-in (${player.currentBet})`,
            "action",
          );
        } else {
          player.lastAction = `跟注 ${player.currentBet}`;
          this.addLog(`${player.nickname} 跟注 ${player.currentBet}`, "action");
        }
        break;
      }

      case "bet":
      case "raise": {
        if (type === "bet" && !avail.canBet) {
          throw new Error("当前已存在下注，应使用加注");
        }
        if (type === "raise" && !avail.canRaise) {
          throw new Error("当前无法加注");
        }
        if (amount === undefined || !Number.isInteger(amount)) {
          throw new Error("加注金额必须为整数");
        }
        if (amount < avail.minBetOrRaiseTo || amount > avail.maxBetOrRaiseTo) {
          throw new Error(
            `加注目标需在 ${avail.minBetOrRaiseTo} 至 ${avail.maxBetOrRaiseTo} 之间`,
          );
        }

        const added = amount - player.currentBet;
        const prevHighest = this.currentHighestBet;
        const increment = amount - prevHighest;
        const isFullRaise =
          prevHighest === 0
            ? amount >= this.currentBigBlind
            : increment >= this.lastFullRaiseIncrement;

        player.chips -= added;
        player.currentBet = amount;
        player.totalBetInHand += added;

        if (amount > this.currentHighestBet) {
          this.currentHighestBet = amount;
          if (isFullRaise) {
            this.lastFullRaiseIncrement =
              prevHighest === 0 ? amount : increment;
            this.streetRaiseVersion += 1;
          }
        }
        player.lastActedRaiseVersion = this.streetRaiseVersion;

        if (player.chips === 0) {
          player.status = "allin";
          player.lastAction = `All-in ${amount}`;
          this.addLog(`${player.nickname} All-in 至 ${amount}`, "action");
        } else if (type === "bet") {
          player.lastAction = `下注 ${amount}`;
          this.addLog(`${player.nickname} 下注 ${amount}`, "action");
        } else {
          player.lastAction = `加注至 ${amount}`;
          this.addLog(`${player.nickname} 加注至 ${amount}`, "action");
        }
        break;
      }
    }

    this.updatePotsSnapshot();

    if (this.isBettingRoundComplete()) {
      this.finishBettingRound(this.hooks.stepByStepRunout ?? false);
    } else {
      this.activeSeat = this.findNextActingSeat(player.seatIndex);
    }
  }

  public isBettingRoundComplete(): boolean {
    const playing = this.getOrderedPlayers().filter(
      (p) => p.status === "playing",
    );
    const nonFolded = this.getOrderedPlayers().filter(
      (p) => p.status === "playing" || p.status === "allin",
    );

    if (nonFolded.length <= 1) return true;

    // If <= 1 playing player remains and they already matched or exceeded the highest bet, no further action possible
    if (playing.length === 0) return true;
    if (playing.length === 1 && playing[0].currentBet >= this.currentHighestBet) {
      return true;
    }

    return playing.every(
      (p) =>
        p.currentBet === this.currentHighestBet &&
        p.lastActedRaiseVersion === this.streetRaiseVersion,
    );
  }

  /**
   * Closes the current street, refunds any uncalled excess bet, and either deals the next street
   * or proceeds to showdown.
   * When `stepByStepRunout` is true and an all-in runout occurs, stops after dealing the next street
   * with `activeSeat = null` so the server can animate Flop/Turn/River delays.
   */
  public finishBettingRound(stepByStepRunout = false): void {
    this.refundUncalledBet();
    this.updatePotsSnapshot();

    for (const p of this.playersBySeat.values()) {
      p.currentBet = 0;
      p.lastActedRaiseVersion = 0;
      if (p.status === "playing") {
        p.lastAction = undefined;
      }
    }
    this.currentHighestBet = 0;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.streetRaiseVersion = 1;

    if (this.street === "river") {
      this.resolveShowdown();
      return;
    }

    this.dealNextStreet();

    const playing = this.getOrderedPlayers().filter(
      (p) => p.status === "playing",
    );
    if (playing.length <= 1) {
      this.activeSeat = null;
      if (!stepByStepRunout) {
        while ((this.street as Street) !== "showdown") {
          if ((this.street as Street) === "river") {
            this.resolveShowdown();
          } else {
            this.dealNextStreet();
          }
        }
      }
    } else {
      this.activeSeat =
        this.dealerSeat !== null
          ? this.findNextActingSeat(this.dealerSeat)
          : playing[0].seatIndex;
    }
  }

  /**
   * Advances one street during an all-in runout (used by room timer for dramatic reveal).
   */
  public advanceRunoutStreet(): void {
    if (this.street === "waiting" || this.street === "showdown") return;
    if (this.activeSeat !== null) return;

    if (this.street === "river") {
      this.resolveShowdown();
    } else {
      this.dealNextStreet();
    }
  }

  private dealNextStreet(): void {
    if (this.street === "preflop") {
      this.street = "flop";
      this.burnCard();
      this.communityCards.push(
        this.drawCard(),
        this.drawCard(),
        this.drawCard(),
      );
      this.addLog(`翻牌圈：${this.communityCards.join(" ")}`, "street");
    } else if (this.street === "flop") {
      this.street = "turn";
      this.burnCard();
      this.communityCards.push(this.drawCard());
      this.addLog(`转牌圈：${this.communityCards[3]}`, "street");
    } else if (this.street === "turn") {
      this.street = "river";
      this.burnCard();
      this.communityCards.push(this.drawCard());
      this.addLog(`河牌圈：${this.communityCards[4]}`, "street");
    }
  }

  private burnCard(): void {
    this.deck.shift();
  }

  private drawCard(): Card {
    const c = this.deck.shift();
    if (!c) throw new Error("牌堆已空");
    return c;
  }

  private refundUncalledBet(): void {
    const contributors = this.getOrderedPlayers().filter(
      (p) => p.currentBet > 0,
    );
    if (contributors.length === 0) return;

    const sorted = [...contributors].sort(
      (a, b) => b.currentBet - a.currentBet,
    );
    const highest = sorted[0];
    const secondHighestBet = sorted[1]?.currentBet ?? 0;

    if (highest.currentBet > secondHighestBet) {
      const excess = highest.currentBet - secondHighestBet;
      highest.currentBet -= excess;
      highest.totalBetInHand -= excess;
      highest.chips += excess;
    }
  }

  private updatePotsSnapshot(): void {
    const contributors = this.getOrderedPlayers()
      .filter((p) => p.totalBetInHand > 0)
      .map((p) => ({
        playerId: p.playerId,
        seatIndex: p.seatIndex,
        totalBetInHand: p.totalBetInHand,
        folded: p.status === "folded" || p.status === "sitting_out",
        isAllIn: p.status === "allin",
      }));
    this.pots = calculatePots(contributors);
  }

  private resolveAllFolded(survivor: InternalPlayer): void {
    this.refundUncalledBet();
    this.updatePotsSnapshot();

    const totalPot = this.pots.reduce((s, p) => s + p.amount, 0);
    survivor.chips += totalPot;
    survivor.handsWon += 1;

    this.street = "showdown";
    this.activeSeat = null;
    this.turnDeadline = null;
    this.showdownResults = [
      {
        potIndex: 0,
        potAmount: totalPot,
        winnerIds: [survivor.playerId],
        payouts: { [survivor.playerId]: totalPot },
      },
    ];

    this.addLog(
      `${survivor.nickname} 独赢底池 ${totalPot}（其余玩家弃牌）`,
      "win",
    );
    this.emitHandFinished([survivor.playerId], `${survivor.nickname} 独赢底池 ${totalPot}`);
  }

  private resolveShowdown(): void {
    this.refundUncalledBet();
    this.updatePotsSnapshot();

    const nonFolded = this.getOrderedPlayers().filter(
      (p) => p.status === "playing" || p.status === "allin",
    );

    const evalByPlayerId = new Map<
      string,
      { score: number; handName: string }
    >();
    for (const p of nonFolded) {
      const res = evaluateSevenCards(p.holeCards, this.communityCards);
      p.handName = res.handName;
      evalByPlayerId.set(p.playerId, {
        score: res.score,
        handName: res.handName,
      });
    }

    const seatMap = new Map<string, number>();
    for (const p of this.playersBySeat.values()) {
      seatMap.set(p.playerId, p.seatIndex);
    }

    const results: ShowdownWinnerView[] = [];
    const allWinnerIds = new Set<string>();

    this.pots.forEach((pot, idx) => {
      if (pot.amount <= 0) return;

      const eligible = pot.eligiblePlayerIds.filter((id) =>
        evalByPlayerId.has(id),
      );
      if (eligible.length === 0) return;

      let bestScore = Infinity;
      for (const id of eligible) {
        const s = evalByPlayerId.get(id)!.score;
        if (s < bestScore) bestScore = s;
      }

      const winnerIds = eligible.filter(
        (id) => evalByPlayerId.get(id)!.score === bestScore,
      );
      const payouts = distributePotChips(
        pot.amount,
        winnerIds,
        seatMap,
        this.dealerSeat ?? 0,
        this.config.maxPlayers,
      );

      for (const wId of winnerIds) {
        allWinnerIds.add(wId);
        const player = this.getPlayer(wId);
        if (player) {
          player.chips += payouts[wId] ?? 0;
        }
      }

      const winningHandName = evalByPlayerId.get(winnerIds[0])?.handName;
      results.push({
        potIndex: idx,
        potAmount: pot.amount,
        winnerIds,
        winningHandName,
        payouts,
      });

      const potLabel = idx === 0 ? "主池" : `边池 ${idx}`;
      const names = winnerIds
        .map((id) => {
          const p = this.getPlayer(id);
          return `${p?.nickname ?? id}(+${payouts[id] ?? 0})`;
        })
        .join("、");
      this.addLog(
        `摊牌 ${potLabel}(${pot.amount})：${names} · ${winningHandName ?? ""}`,
        "win",
      );
    });

    for (const wId of allWinnerIds) {
      const p = this.getPlayer(wId);
      if (p) p.handsWon += 1;
    }

    this.street = "showdown";
    this.activeSeat = null;
    this.turnDeadline = null;
    this.showdownResults = results;

    const summaryText = results
      .map((r, i) => {
        const names = r.winnerIds
          .map((id) => this.getPlayer(id)?.nickname ?? id)
          .join("/");
        return `${i === 0 ? "主池" : `边池${i}`}:${names}(${r.potAmount})`;
      })
      .join(" | ");

    this.emitHandFinished(Array.from(allWinnerIds), summaryText);
  }

  private emitHandFinished(winnerIds: string[], summary: string): void {
    if (!this.hooks.onHandFinished) return;
    const participants = this.getOrderedPlayers().filter(
      (p) => p.totalBetInHand > 0 || p.chips !== p.chipsAtHandStart,
    );
    const deltas = participants.map((p) => ({
      playerId: p.playerId,
      nickname: p.nickname,
      delta: p.chips - p.chipsAtHandStart,
      chipsAfter: p.chips,
    }));
    this.hooks.onHandFinished({
      handNumber: this.handNumber,
      summary,
      deltas,
      winnerIds,
    });
  }

  /**
   * Builds a strictly sanitized, anti-cheat RoomStateView for a specific viewer.
   * Opponent hole cards are NEVER included unless the hand reached showdown with multiple non-folded players.
   */
  public toPlayerView(viewerPlayerId: string): RoomStateView {
    const isMultiShowdown =
      this.street === "showdown" &&
      this.getOrderedPlayers().filter(
        (p) => p.status === "playing" || p.status === "allin",
      ).length >= 2;

    const players: PublicPlayerView[] = this.getOrderedPlayers().map((p) => {
      const isSelf = p.playerId === viewerPlayerId;
      const shouldRevealAtShowdown =
        isMultiShowdown && (p.status === "playing" || p.status === "allin");
      const canSeeCards = isSelf || shouldRevealAtShowdown;

      return {
        playerId: p.playerId,
        nickname: p.nickname,
        seatIndex: p.seatIndex,
        chips: p.chips,
        currentBet: p.currentBet,
        totalBetInHand: p.totalBetInHand,
        status: p.status,
        connected: p.connected,
        isHost: p.isHost,
        isBot: p.isBot,
        hasCards: p.holeCards.length > 0 && p.status !== "folded",
        holeCards: canSeeCards && p.holeCards.length > 0 ? [...p.holeCards] : undefined,
        lastAction: p.lastAction,
        handName: shouldRevealAtShowdown ? p.handName : undefined,
        totalBuyIn: p.totalBuyIn,
      };
    });

    const totalPot = this.pots.reduce((s, p) => s + p.amount, 0);
    const minRaiseTo =
      this.currentHighestBet === 0
        ? this.currentBigBlind
        : this.currentHighestBet + this.lastFullRaiseIncrement;

    return {
      roomCode: this.roomCode,
      config: { ...this.config },
      phase: this.phase,
      street: this.street,
      handNumber: this.handNumber,
      blindLevel: this.blindLevel,
      currentSmallBlind: this.currentSmallBlind,
      currentBigBlind: this.currentBigBlind,
      dealerSeat: this.dealerSeat,
      sbSeat: this.sbSeat,
      bbSeat: this.bbSeat,
      activeSeat: this.activeSeat,
      turnDeadline: this.turnDeadline,
      communityCards: [...this.communityCards],
      pots: this.pots.map((p) => ({
        amount: p.amount,
        eligiblePlayerIds: [...p.eligiblePlayerIds],
      })),
      totalPot,
      currentHighestBet: this.currentHighestBet,
      minRaiseTo,
      players,
      showdownResults: this.showdownResults,
      logs: [...this.logs],
      myPlayerId: viewerPlayerId,
      availableActions: this.getAvailableActions(viewerPlayerId),
    };
  }

  private findNextSeatInList(currentSeat: number, seats: number[]): number {
    for (const s of seats) {
      if (s > currentSeat) return s;
    }
    return seats[0];
  }

  private rotateSeatsStartingAt(seats: number[], startSeat: number): number[] {
    const idx = seats.indexOf(startSeat);
    if (idx <= 0) return [...seats];
    return [...seats.slice(idx), ...seats.slice(0, idx)];
  }

  private findNextActingSeat(fromSeat: number): number | null {
    const max = this.config.maxPlayers;
    for (let offset = 1; offset <= max; offset++) {
      const seat = (fromSeat + offset) % max;
      const p = this.playersBySeat.get(seat);
      if (p && p.status === "playing") {
        return seat;
      }
    }
    return null;
  }
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.floor(val);
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, n));
}
