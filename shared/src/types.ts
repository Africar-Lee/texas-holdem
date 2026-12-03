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
  totalBuyIn: number;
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
  turnDeadline: number | null;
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

export interface BasicAck {
  ok: boolean;
  error?: string;
}
