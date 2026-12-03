export type Suit = "s" | "h" | "d" | "c";
export type Rank =
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "T"
  | "J"
  | "Q"
  | "K"
  | "A";

export type Card = `${Rank}${Suit}`;

export type Street =
  | "waiting"
  | "preflop"
  | "flop"
  | "turn"
  | "river"
  | "showdown";

export type PlayerStatus =
  | "sitting"
  | "playing"
  | "folded"
  | "allin"
  | "sitting_out";

export type ActionType = "fold" | "check" | "call" | "bet" | "raise";

export interface RoomConfig {
  maxPlayers: number; // 2..9
  startingChips: number;
  smallBlind: number;
  bigBlind: number;
  enableBlindEscalation: boolean;
  blindEscalationHands: number; // escalate every N hands
  allowRebuy: boolean;
  actionTimeoutSec: number; // 0 = disabled
  hasPassword: boolean;
}

export interface CreateRoomPayload {
  nickname: string;
  password?: string;
  config?: Partial<Omit<RoomConfig, "hasPassword">>;
}

export interface JoinRoomPayload {
  roomCode: string;
  nickname: string;
  password?: string;
  seatIndex?: number;
}

export interface ReconnectPayload {
  roomCode: string;
  sessionToken: string;
}

export interface PlayerActionPayload {
  type: ActionType;
  amount?: number; // total street bet target for bet/raise
  /**
   * The `turnSeq` of the state the client was looking at when it chose this action.
   * The server rejects the action with code "STALE" if the table has moved on since,
   * so a late or duplicated click can never land on a later decision.
   */
  turnSeq?: number;
}

/**
 * Pre-selected actions ("预选操作") the server executes the moment the turn reaches you,
 * saving a full network round trip on every turn.
 * - check_fold: check if possible, otherwise fold
 * - check: check only; cancelled if someone bets
 * - call: call exactly `amount`; cancelled if the amount to call changes
 * - call_any: call any amount (or check if nothing to call)
 */
export type PreActionKind = "check_fold" | "check" | "call" | "call_any";

export interface PreAction {
  kind: PreActionKind;
  amount?: number;
}

export interface PreActionPayload {
  /** null clears the pre-action */
  preAction: PreAction | null;
}

export interface StartGamePayload {
  /**
   * The hand number the client saw when the host clicked start. If the server has already
   * started a later hand (e.g. the auto-next-hand timer won the race) the request is a no-op.
   */
  afterHand?: number;
}

export interface TogglePausePayload {
  /** Desired paused state. Idempotent, unlike a blind toggle. */
  paused?: boolean;
}

export interface PingAck {
  /** Server wall-clock time (ms) when the ping was handled; used for clock-offset estimation. */
  t: number;
}

export interface RebuyPayload {
  amount?: number; // defaults to startingChips
}

export interface UpdateConfigPayload {
  config: Partial<Omit<RoomConfig, "hasPassword">> & { password?: string | null };
}

export interface AvailableActions {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number; // additional chips needed to call
  canBet: boolean;
  canRaise: boolean;
  minBetOrRaiseTo: number; // total street bet target
  maxBetOrRaiseTo: number; // player's currentBet + player's remaining chips (All-in target)
  isAllInCall: boolean;
}

export interface PublicPlayerView {
  playerId: string;
  nickname: string;
  seatIndex: number;
  chips: number;
  currentBet: number;
  totalBetInHand: number;
  status: PlayerStatus;
  connected: boolean;
  isHost: boolean;
  isBot?: boolean;
  hasCards: boolean;
  holeCards?: Card[]; // strictly filtered: only self, or showdown revealed players
  lastAction?: string;
  handName?: string;
  /** At showdown: the five cards forming this player's best hand (subset of hole + board). */
  bestCards?: Card[];
  totalBuyIn: number;
  /** Left the room during a hand; seat is freed when the hand ends. */
  leaving?: boolean;
}

export interface PotView {
  amount: number;
  eligiblePlayerIds: string[];
}

export interface ShowdownWinnerView {
  potIndex: number;
  potAmount: number;
  winnerIds: string[];
  winningHandName?: string;
  payouts: Record<string, number>;
}

export interface ActionLogEntry {
  id: string;
  timestamp: number;
  handNumber: number;
  text: string;
  kind: "system" | "action" | "street" | "win";
}

export interface RoomStateView {
  roomCode: string;
  config: RoomConfig;
  phase: "lobby" | "playing" | "paused";
  street: Street;
  handNumber: number;
  blindLevel: number;
  currentSmallBlind: number;
  currentBigBlind: number;
  dealerSeat: number | null;
  sbSeat: number | null;
  bbSeat: number | null;
  activeSeat: number | null;
  /** Server wall-clock deadline (ms). Compare against the synced server clock, not Date.now(). */
  turnDeadline: number | null;
  /** Increments every time the decision point changes (any action, new street, new hand). */
  turnSeq: number;
  communityCards: Card[];
  pots: PotView[];
  totalPot: number;
  currentHighestBet: number;
  minRaiseTo: number;
  players: PublicPlayerView[];
  showdownResults?: ShowdownWinnerView[];
  logs: ActionLogEntry[];
  myPlayerId: string;
  availableActions?: AvailableActions;
  /** The viewer's own pending pre-action, as the server holds it. */
  myPreAction?: PreAction;
  /** The viewer's own hand in words while in a hand, from the flop: "一对 K · 同花听牌". */
  handHint?: string;
}

export interface LedgerDelta {
  playerId: string;
  nickname: string;
  delta: number;
  chipsAfter: number;
}

export interface LedgerEntry {
  id: string;
  timestamp: number;
  type: "buyin" | "rebuy" | "hand_result";
  handNumber?: number;
  summary: string;
  deltas: LedgerDelta[];
}

export interface PlayerLedgerSummary {
  playerId: string;
  nickname: string;
  totalBuyIn: number;
  currentChips: number;
  netProfit: number;
  handsPlayed: number;
  handsWon: number;
}

export interface RoomLedgerView {
  roomCode: string;
  entries: LedgerEntry[];
  summary: PlayerLedgerSummary[];
}

export interface AuthSessionAck {
  ok: boolean;
  error?: string;
  roomCode?: string;
  playerId?: string;
  sessionToken?: string;
}

export type AckCode =
  /** The request was based on an outdated view of the table; the client should just wait for the next state. */
  | "STALE"
  /** The request was already satisfied (e.g. hand already started); nothing to do. */
  | "NOOP";

export interface BasicAck {
  ok: boolean;
  error?: string;
  code?: AckCode;
}
