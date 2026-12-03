import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  Coins,
  Copy,
  History,
  LogOut,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScrollText,
  Settings,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  ActionType,
  BasicAck,
  PreAction,
  RoomConfig,
  RoomLedgerView,
  RoomStateView,
} from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";
import { SeatBadge } from "./SeatBadge";
import { LedgerModal } from "./LedgerModal";
import { SettingsModal } from "./SettingsModal";
import { sfx } from "../utils/sound";
import { serverNow } from "../net";

interface PokerTableViewProps {
  state: RoomStateView;
  socketConnected: boolean;
  /** Pings are failing although the socket still looks connected. */
  netDegraded: boolean;
  rttMs: number | null;
  onStartGame: (afterHand: number) => void;
  onRestartGame: () => void;
  onSetPaused: (paused: boolean) => void;
  onAction: (
    type: ActionType,
    amount: number | undefined,
    turnSeq: number,
  ) => Promise<BasicAck | null>;
  onPreAction: (preAction: PreAction | null) => Promise<BasicAck | null>;
  onRebuy: (amount?: number) => void;
  onAddBots: (count: number) => void;
  onRemoveBots: () => void;
  onUpdateConfig: (
    patch: Partial<Omit<RoomConfig, "hasPassword">> & {
      password?: string | null;
    },
  ) => void;
  onKick: (playerId: string) => void;
  onLeave: () => void;
  onFetchLedger: () => Promise<RoomLedgerView | null>;
}

// Hand-tuned ergonomic seat coordinates [xPct, yPct] for 2..9 players
// Index 0 is always the local player anchored at bottom-center; subsequent seats proceed clockwise.
const SEAT_LAYOUTS: Record<number, Array<[number, number]>> = {
  2: [
    [50, 88],
    [50, 11],
  ],
  3: [
    [50, 88],
    [16, 28],
    [84, 28],
  ],
  4: [
    [50, 88],
    [12, 50],
    [50, 11],
    [88, 50],
  ],
  5: [
    [50, 88],
    [13, 64],
    [24, 16],
    [76, 16],
    [87, 64],
  ],
  6: [
    [50, 88],
    [12, 68],
    [12, 29],
    [50, 11],
    [88, 29],
    [88, 68],
  ],
  7: [
    [50, 88],
    [15, 73],
    [10, 39],
    [29, 12],
    [71, 12],
    [90, 39],
    [85, 73],
  ],
  8: [
    [50, 88],
    [16, 76],
    [9, 47],
    [19, 17],
    [50, 10],
    [81, 17],
    [91, 47],
    [84, 76],
  ],
  9: [
    [50, 88],
    [18, 78],
    [9, 53],
    [14, 23],
    [36, 10],
    [64, 10],
    [86, 23],
    [91, 53],
    [82, 78],
  ],
};

const STREET_LABELS: Record<RoomStateView["street"], string> = {
  waiting: "等待开局",
  preflop: "翻前 (Pre-Flop)",
  flop: "翻牌圈 (Flop)",
  turn: "转牌圈 (Turn)",
  river: "河牌圈 (River)",
  showdown: "摊牌结算 (Showdown)",
};

const DECK_COLOR_KEY = "holdem_four_color_v1";

/** Quick bet sizes as a fraction of the pot after calling (standard "pot-sized raise" maths). */
const BET_PRESETS: Array<{ label: string; fraction: number | "allin" }> = [
  { label: "1/4池", fraction: 0.25 },
  { label: "1/3池", fraction: 1 / 3 },
  { label: "1/2池", fraction: 0.5 },
  { label: "3/4池", fraction: 0.75 },
  { label: "满池", fraction: 1 },
  { label: "All-in", fraction: "allin" },
];

const PRE_ACTION_LABELS: Record<PreAction["kind"], string> = {
  check_fold: "过牌/弃牌",
  check: "过牌",
  call: "跟注",
  call_any: "跟任何注",
};

export function PokerTableView({
  state,
  socketConnected,
  netDegraded,
  rttMs,
  onStartGame,
  onRestartGame,
  onSetPaused,
  onAction,
  onPreAction,
  onRebuy,
  onAddBots,
  onRemoveBots,
  onUpdateConfig,
  onKick,
  onLeave,
  onFetchLedger,
}: PokerTableViewProps) {
  const me = state.players.find((p) => p.playerId === state.myPlayerId);
  const isHost = Boolean(me?.isHost);
  const avail = state.availableActions;

  const [muted, setMuted] = useState(false);
  const [fourColor, setFourColor] = useState(() => {
    try {
      const saved = localStorage.getItem(DECK_COLOR_KEY);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const [copied, setCopied] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const [ledgerData, setLedgerData] = useState<RoomLedgerView | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [nowMs, setNowMs] = useState(() => serverNow());
  const [raiseAmount, setRaiseAmount] = useState<number>(0);
  /**
   * Action sent but not yet reflected by the server. On a ~400ms link this gives instant
   * feedback and blocks double clicks; it clears as soon as the table's turnSeq moves on.
   */
  const [pending, setPending] = useState<{
    label: string;
    turnSeq: number;
    type: ActionType;
  } | null>(
    null,
  );
  /** Optimistic pre-action selection while the request is in flight (undefined = use server's). */
  const [localPreAction, setLocalPreAction] = useState<PreAction | null | undefined>(
    undefined,
  );
  const preActionReqRef = useRef(0);

  const prevTurnRef = useRef<boolean>(false);
  const prevStreetRef = useRef<string>(state.street);

  useEffect(() => {
    if (pending && pending.turnSeq !== state.turnSeq) setPending(null);
  }, [state.turnSeq, pending]);

  // If the link drops with a request in flight we can't know whether it landed. Unlock right
  // away; a repeated click is safe because the server rejects a stale turnSeq.
  useEffect(() => {
    if (!socketConnected) setPending(null);
  }, [socketConnected]);

  // Sync default raise amount when available actions change
  useEffect(() => {
    if (avail && (avail.canBet || avail.canRaise)) {
      setRaiseAmount(avail.minBetOrRaiseTo);
    }
  }, [avail?.minBetOrRaiseTo, avail?.canBet, avail?.canRaise, state.handNumber, state.street]);

  // Turn countdown tick — measured on the server's clock (synced via net:ping), so a wrong
  // device clock no longer shifts the countdown.
  useEffect(() => {
    if (!state.turnDeadline) return;
    setNowMs(serverNow());
    const id = setInterval(() => setNowMs(serverNow()), 200);
    return () => clearInterval(id);
  }, [state.turnDeadline]);

  // Sound cues
  useEffect(() => {
    const isMyTurn = Boolean(avail);
    if (isMyTurn && !prevTurnRef.current) {
      sfx.playTurn();
    }
    prevTurnRef.current = isMyTurn;
  }, [avail]);

  useEffect(() => {
    if (state.street === "showdown" && prevStreetRef.current !== "showdown") {
      sfx.playWin();
    }
    prevStreetRef.current = state.street;
  }, [state.street]);

  const countdownProgress = useMemo(() => {
    if (!state.turnDeadline || state.config.actionTimeoutSec <= 0) return null;
    const remainMs = Math.max(0, state.turnDeadline - nowMs);
    return remainMs / (state.config.actionTimeoutSec * 1000);
  }, [state.turnDeadline, state.config.actionTimeoutSec, nowMs]);

  const remainSec = useMemo(() => {
    if (!state.turnDeadline) return null;
    return Math.max(0, Math.ceil((state.turnDeadline - nowMs) / 1000));
  }, [state.turnDeadline, nowMs]);

  // Build clockwise seat list rotated so `me` is at index 0 (bottom center)
  const seatSlots = useMemo(() => {
    const max = Math.max(2, Math.min(9, state.config.maxPlayers));
    const anchorSeat = me?.seatIndex ?? 0;
    const bySeat = new Map(state.players.map((p) => [p.seatIndex, p]));
    const preset = SEAT_LAYOUTS[max];

    const slots: Array<{
      seatIndex: number;
      player: (typeof state.players)[number] | undefined;
      xPct: number;
      yPct: number;
    }> = [];

    for (let offset = 0; offset < max; offset++) {
      const seatIndex = (anchorSeat + offset) % max;
      const [xPct, yPct] = preset?.[offset] ?? [50, 50];
      slots.push({
        seatIndex,
        player: bySeat.get(seatIndex),
        xPct,
        yPct,
      });
    }
    return slots;
  }, [state.config.maxPlayers, state.players, me?.seatIndex]);

  const winnerIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const r of state.showdownResults ?? []) {
      for (const id of r.winnerIds) s.add(id);
    }
    return s;
  }, [state.showdownResults]);

  const handleCopyInvite = async () => {
    const url = `${window.location.origin}/?room=${state.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("复制以下链接发给好友：", url);
    }
  };

  const handleOpenLedger = async () => {
    setShowLedger(true);
    setLedgerLoading(true);
    const data = await onFetchLedger();
    setLedgerData(data);
    setLedgerLoading(false);
  };

  const toggleMute = () => {
    const next = !muted;
    sfx.muted = next;
    setMuted(next);
  };

  const toggleFourColor = () => {
    const next = !fourColor;
    setFourColor(next);
    try {
      localStorage.setItem(DECK_COLOR_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const handleRestartClick = () => {
    if (
      window.confirm(
        `确定要一键重开吗？全员筹码将重置为 ${state.config.startingChips}，并清空当前局记录重新开始。`,
      )
    ) {
      onRestartGame();
    }
  };

  /**
   * Bet/raise-to amount for a pot fraction: the bet is that fraction of the pot after calling,
   * on top of the call. Clamped to the legal range, so a small fraction of a small pot shows
   * (and uses) the minimum raise.
   */
  const presetAmount = (fraction: number | "allin"): number => {
    if (!avail) return 0;
    if (fraction === "allin") return avail.maxBetOrRaiseTo;
    const myCurrent = me?.currentBet ?? 0;
    const toCall = Math.max(0, state.currentHighestBet - myCurrent);
    const effectivePot = Math.max(state.totalPot, state.currentBigBlind) + toCall;
    const target =
      state.currentHighestBet === 0
        ? Math.round(effectivePot * fraction)
        : state.currentHighestBet + Math.round(effectivePot * fraction);
    return Math.max(avail.minBetOrRaiseTo, Math.min(avail.maxBetOrRaiseTo, target));
  };

  const describeAction = (type: ActionType, amount?: number): string => {
    switch (type) {
      case "fold":
        return "弃牌";
      case "check":
        return "过牌";
      case "call":
        return avail?.isAllInCall
          ? `跟注 All-in ${avail.callAmount}`
          : `跟注 ${avail?.callAmount ?? ""}`;
      case "bet":
      case "raise":
        if (avail && amount !== undefined && amount >= avail.maxBetOrRaiseTo) {
          return `All-in ${amount}`;
        }
        return type === "bet" ? `下注 ${amount}` : `加注至 ${amount}`;
    }
  };

  const handleActionClick = (type: ActionType, amount?: number) => {
    if (pending || !socketConnected) return;
    if (type === "fold") sfx.playFold();
    else if (type === "check") sfx.playCheck();
    else sfx.playChip();

    const seq = state.turnSeq;
    setPending({ label: describeAction(type, amount), turnSeq: seq, type });
    void onAction(type, amount, seq).then((res) => {
      // On success the pending marker clears when the new turnSeq arrives (the server sends the
      // state before the ack). On failure, give the buttons back.
      if (!res?.ok) {
        setPending((p) => (p && p.turnSeq === seq ? null : p));
      }
    });
  };

  const canModifyBetweenHands =
    state.street === "waiting" || state.street === "showdown";

  // ---- Pre-actions (预选操作): chosen while waiting, executed by the server on your turn ----
  const myToCall = me
    ? Math.min(me.chips, Math.max(0, state.currentHighestBet - me.currentBet))
    : 0;
  const canPreAct = Boolean(
    me &&
      me.status === "playing" &&
      !canModifyBetweenHands &&
      state.activeSeat !== null &&
      state.activeSeat !== me.seatIndex,
  );
  const shownPreAction =
    localPreAction !== undefined ? localPreAction : (state.myPreAction ?? null);

  const isSamePreAction = (a: PreAction | null, b: PreAction) =>
    Boolean(a && a.kind === b.kind && (b.kind !== "call" || a.amount === b.amount));

  const togglePreAction = (pre: PreAction) => {
    const next = isSamePreAction(shownPreAction, pre) ? null : pre;
    const reqId = ++preActionReqRef.current;
    setLocalPreAction(next);
    void onPreAction(next).then(() => {
      // The server pushes our updated view before acking; drop the optimistic value only if no
      // newer toggle is in flight.
      if (preActionReqRef.current === reqId) setLocalPreAction(undefined);
    });
  };

  // A new street or hand invalidates pre-actions server-side; forget any optimistic value.
  useEffect(() => {
    setLocalPreAction(undefined);
  }, [state.street, state.handNumber]);

  const actionsLocked = Boolean(pending) || !socketConnected;
  /** It's our turn and the server is about to run our pre-action: keep showing the pre-action row. */
  const preActionExecuting = Boolean(avail && state.myPreAction);
  /** Highlight on the button whose request is in flight. */
  const pendingRing = (...types: ActionType[]) =>
    pending && types.includes(pending.type)
      ? " !opacity-100 ring-2 ring-white/80 animate-pulse"
      : "";
  const emptySeatCount = Math.max(0, state.config.maxPlayers - state.players.length);
  const hasBots = state.players.some((p) => p.isBot);
  const canRebuyNow =
    state.config.allowRebuy &&
    me &&
    (canModifyBetweenHands ||
      (me.status !== "playing" && me.status !== "allin"));

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100 select-none">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/95 px-3 py-2.5 sm:px-5">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 text-sm sm:text-base font-mono font-bold text-emerald-300">
            <span>房号 {state.roomCode}</span>
            <button
              type="button"
              onClick={handleCopyInvite}
              title="复制邀请链接"
              className="rounded p-0.5 text-slate-400 hover:text-white"
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-200">
            <span className="rounded-lg bg-slate-800 px-2.5 py-1 font-medium">
              盲注 {state.currentSmallBlind}/{state.currentBigBlind}
            </span>
            {state.config.enableBlindEscalation && (
              <span className="rounded-lg bg-amber-500/20 px-2 py-1 text-xs font-bold text-amber-300">
                Lv.{state.blindLevel}
              </span>
            )}
            {state.handNumber > 0 && (
              <span
                key={`hand-no-${state.handNumber}`}
                className="text-slate-400 font-medium animate-deal"
              >
                <span className="sm:hidden">#{state.handNumber}</span>
                <span className="hidden sm:inline">第 {state.handNumber} 局</span>
              </span>
            )}
            {!socketConnected ? (
              <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 border border-rose-500/40 px-2 py-1 text-xs font-semibold text-rose-200 animate-pulse">
                <WifiOff className="h-3.5 w-3.5" />
                重连中...
              </span>
            ) : rttMs !== null ? (
              <span
                title="当前到服务器往返延迟 (RTT)"
                className={`inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs font-mono ${
                  rttMs < 120
                    ? "text-emerald-300"
                    : rttMs < 280
                      ? "text-amber-300"
                      : "text-rose-300"
                }`}
              >
                <Wifi className="h-3.5 w-3.5" />
                {rttMs}ms
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {canRebuyNow && (
            <button
              type="button"
              onClick={() => onRebuy(state.config.startingChips)}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-500/20 border border-amber-500/45 px-3 py-1.5 text-xs sm:text-sm font-semibold text-amber-200 hover:bg-amber-500/30"
            >
              <Plus className="h-4 w-4" />
              补码 +{state.config.startingChips}
            </button>
          )}

          {isHost && emptySeatCount > 0 && (
            <>
              <button
                type="button"
                onClick={() => onAddBots(1)}
                title="添加 1 个陪练 Bot"
                className="inline-flex items-center gap-1 rounded-xl bg-cyan-500/20 border border-cyan-400/40 px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-cyan-200 hover:bg-cyan-500/30"
              >
                <Bot className="h-4 w-4" />
                <span>+Bot</span>
              </button>
              {emptySeatCount > 1 && (
                <button
                  type="button"
                  onClick={() => onAddBots(emptySeatCount)}
                  title="用 Bot 填满所有空位"
                  className="inline-flex items-center gap-1 rounded-xl bg-cyan-600/30 border border-cyan-400/45 px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-cyan-100 hover:bg-cyan-600/45"
                >
                  <span>填满({emptySeatCount})</span>
                </button>
              )}
            </>
          )}

          {isHost && hasBots && canModifyBetweenHands && (
            <button
              type="button"
              onClick={onRemoveBots}
              title="清空全部 Bot"
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-xs sm:text-sm font-medium text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden lg:inline">清空Bot</span>
            </button>
          )}

          {isHost && state.handNumber > 0 && (
            <button
              type="button"
              onClick={handleRestartClick}
              title="重置全员筹码并重新开始"
              className="inline-flex items-center gap-1 rounded-xl bg-rose-500/20 border border-rose-500/40 px-3 py-1.5 text-xs sm:text-sm font-semibold text-rose-200 hover:bg-rose-500/30"
            >
              <RotateCcw className="h-4 w-4" />
              <span>一键重开</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleFourColor}
            title="切换四色牌 / 经典双色牌"
            className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-medium transition ${
              fourColor
                ? "bg-indigo-600/30 border border-indigo-400/40 text-indigo-200 hover:bg-indigo-600/40"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            <Palette className="h-4 w-4" />
            <span className="hidden md:inline">
              {fourColor ? "四色牌" : "双色牌"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleOpenLedger}
            className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            <History className="h-4 w-4 text-emerald-400" />
            <span className="hidden sm:inline">战绩流水</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-medium transition ${
              showLogs
                ? "bg-emerald-600 text-white"
                : "bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            <ScrollText className="h-4 w-4" />
            <span className="hidden sm:inline">日志</span>
          </button>

          {isHost && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-200 hover:bg-slate-700"
            >
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">设置</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleMute}
            title={muted ? "开启音效" : "静音"}
            className="rounded-xl bg-slate-800 p-2 text-slate-300 hover:bg-slate-700"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-rose-400" />
            ) : (
              <Volume2 className="h-4 w-4 text-emerald-400" />
            )}
          </button>

          <button
            type="button"
            onClick={onLeave}
            title="离开房间"
            className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs sm:text-sm font-medium text-rose-300 hover:bg-rose-500/20"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">离开</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Table Area */}
        <main className="relative flex-1 flex items-center justify-center p-2 sm:p-5 overflow-hidden">
          {(!socketConnected || netDegraded) && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-3">
              {!socketConnected ? (
                <div className="flex items-center gap-2 rounded-full border border-rose-500/50 bg-rose-950/95 px-4 py-1.5 text-xs sm:text-sm font-semibold text-rose-100 shadow-xl">
                  <WifiOff className="h-4 w-4 shrink-0 animate-pulse" />
                  网络已断开，正在自动重连…（轮到你时倒计时仍在进行）
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-full border border-amber-500/50 bg-amber-950/95 px-4 py-1.5 text-xs sm:text-sm font-medium text-amber-100 shadow-xl">
                  <Wifi className="h-4 w-4 shrink-0 animate-pulse" />
                  网络不稳定，正在检测连接…
                </div>
              )}
            </div>
          )}
          <div className="relative w-full max-w-5xl h-full min-h-[470px] sm:min-h-[540px] max-h-[760px]">
            {/* Felt Oval */}
            <div className="poker-rail absolute inset-x-[7%] inset-y-[14%] rounded-[999px] p-3 sm:p-5">
              <div className="poker-felt relative h-full w-full rounded-[999px] border border-emerald-300/25 flex flex-col items-center justify-center px-6 text-center">
                {/* Street & Pot Header */}
                <div className="mb-2.5 flex flex-wrap items-center justify-center gap-2">
                  <span className="rounded-full bg-black/40 px-3.5 py-1 text-xs sm:text-sm font-semibold text-emerald-200">
                    {STREET_LABELS[state.street]}
                  </span>
                  {state.totalPot > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/25 border border-amber-400/50 px-4 py-1 text-sm sm:text-base font-mono font-extrabold text-amber-300 shadow">
                      <Coins className="h-4 w-4" />
                      总底池 {state.totalPot}
                    </span>
                  )}
                </div>

                {/* Side pots breakdown when > 1 pot */}
                {state.pots.length > 1 && (
                  <div className="mb-2.5 flex flex-wrap justify-center gap-2">
                    {state.pots.map((pot, idx) => (
                      <span
                        key={`pot-${idx}`}
                        className="rounded-lg bg-black/45 px-2.5 py-0.5 text-xs sm:text-sm font-mono font-semibold text-amber-200"
                      >
                        {idx === 0 ? "主池" : `边池${idx}`} {pot.amount}
                      </span>
                    ))}
                  </div>
                )}

                {/* Community Cards */}
                <div className="my-2 flex items-center justify-center gap-2 sm:gap-3 min-h-[5.8rem] sm:min-h-[7.2rem]">
                  {state.communityCards.length > 0 ? (
                    state.communityCards.map((card, i) => (
                      <PlayingCard
                        key={`board-${state.handNumber}-${i}-${card}`}
                        card={card}
                        size="md"
                        fourColor={fourColor}
                      />
                    ))
                  ) : state.street === "waiting" ? (
                    <div className="text-sm sm:text-base font-medium text-emerald-100/80">
                      {state.players.length < 2
                        ? "等待更多好友加入（至少 2 人可开局）..."
                        : isHost
                          ? "全员就绪，点击下方“开始发牌”"
                          : "等待房主开始游戏..."}
                    </div>
                  ) : null}
                </div>

                {/* Showdown Summary Banner */}
                {state.street === "showdown" && state.showdownResults && (
                  <div className="mt-2.5 max-w-lg rounded-xl border border-emerald-400/50 bg-black/65 px-4 py-2 text-xs sm:text-sm text-emerald-100 shadow-lg">
                    {state.showdownResults.map((res, idx) => {
                      const names = res.winnerIds
                        .map(
                          (id) =>
                            state.players.find((p) => p.playerId === id)
                              ?.nickname ?? id,
                        )
                        .join("、");
                      return (
                        <div key={`res-${idx}`}>
                          {state.showdownResults!.length > 1
                            ? idx === 0
                              ? "主池："
                              : `边池${idx}：`
                            : "本局获胜："}
                          <span className="font-bold text-amber-300">
                            {names}
                          </span>{" "}
                          (+{res.potAmount})
                          {res.winningHandName
                            ? ` · ${res.winningHandName}`
                            : ""}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Host Start / Next / Pause Buttons */}
                {isHost && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
                    {canModifyBetweenHands && (
                      <button
                        type="button"
                        disabled={
                          state.players.filter(
                            (p) =>
                              p.chips > 0 && p.status !== "sitting_out" && !p.leaving,
                          ).length < 2
                        }
                        onClick={() => onStartGame(state.handNumber)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2 text-sm sm:text-base font-bold text-slate-950 shadow-lg hover:bg-amber-400 disabled:opacity-40"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        {state.handNumber === 0 ? "开始发牌" : "立即下一局"}
                      </button>
                    )}

                    {state.handNumber > 0 && (
                      <button
                        type="button"
                        onClick={() => onSetPaused(state.phase !== "paused")}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-black/50 border border-white/20 px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-100 hover:bg-black/70"
                      >
                        {state.phase === "paused" ? (
                          <>
                            <Play className="h-4 w-4" />
                            恢复自动下一局
                          </>
                        ) : (
                          <>
                            <Pause className="h-4 w-4" />
                            暂停自动开局
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Seated Players */}
            {seatSlots.map((slot) => (
              <div
                key={`seat-${slot.seatIndex}`}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-10"
                style={{ left: `${slot.xPct}%`, top: `${slot.yPct}%` }}
              >
                <SeatBadge
                  player={slot.player}
                  seatIndex={slot.seatIndex}
                  isSelf={slot.player?.playerId === state.myPlayerId}
                  isDealer={state.dealerSeat === slot.seatIndex}
                  isSB={state.sbSeat === slot.seatIndex}
                  isBB={state.bbSeat === slot.seatIndex}
                  isActive={state.activeSeat === slot.seatIndex}
                  isWinner={
                    slot.player ? winnerIdSet.has(slot.player.playerId) : false
                  }
                  countdownProgress={
                    state.activeSeat === slot.seatIndex
                      ? countdownProgress
                      : null
                  }
                  canKick={
                    Boolean(isHost) &&
                    canModifyBetweenHands &&
                    Boolean(slot.player) &&
                    slot.player?.playerId !== state.myPlayerId
                  }
                  fourColor={fourColor}
                  compact={state.config.maxPlayers >= 7}
                  handNumber={state.handNumber}
                  pendingLabel={
                    slot.player?.playerId === state.myPlayerId
                      ? pending?.label
                      : undefined
                  }
                  onKick={onKick}
                />
              </div>
            ))}
          </div>
        </main>

        {/* Action Log Side Panel / Mobile Overlay */}
        {showLogs && (
          <aside className="absolute right-0 top-0 bottom-0 z-30 w-76 sm:static sm:w-80 border-l border-slate-800 bg-slate-900/95 backdrop-blur-md flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 text-sm font-semibold text-slate-200">
              <span>牌局操作日志</span>
              <button
                type="button"
                onClick={() => setShowLogs(false)}
                className="sm:hidden text-slate-400 hover:text-white"
              >
                关闭
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs sm:text-sm">
              {[...state.logs].reverse().map((log) => (
                <div
                  key={log.id}
                  className={`rounded-xl px-3 py-2 ${
                    log.kind === "win"
                      ? "bg-emerald-500/15 text-emerald-300 font-semibold"
                      : log.kind === "street"
                        ? "bg-slate-800/80 text-amber-300 font-semibold"
                        : log.kind === "system"
                          ? "text-slate-400"
                          : "bg-slate-950/60 text-slate-200"
                  }`}
                >
                  {log.text}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Action Bar */}
      <footer className="border-t border-slate-800/80 bg-slate-900/95 px-3 py-3 sm:px-6 sm:py-3.5">
        {avail && !preActionExecuting ? (
          <div className="mx-auto max-w-4xl space-y-3">
            {(avail.canBet || avail.canRaise) && (
              <div
                className={`flex flex-wrap items-center gap-2.5 ${
                  actionsLocked ? "pointer-events-none opacity-50" : ""
                }`}
              >
                <div className="grid w-full grid-cols-6 gap-1.5 sm:flex sm:w-auto sm:gap-2">
                  {BET_PRESETS.map((preset) => {
                    const amount = presetAmount(preset.fraction);
                    const isAllIn = preset.fraction === "allin";
                    const selected = amount === raiseAmount;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setRaiseAmount(amount)}
                        title={`${avail.canBet ? "下注" : "加注至"} ${amount}`}
                        className={`flex min-w-0 flex-col items-center rounded-xl border px-1 py-1 leading-tight transition sm:min-w-[3.6rem] sm:px-2.5 ${
                          selected
                            ? "border-amber-400 bg-amber-500/20 text-amber-100 shadow-[0_0_10px_rgba(251,191,36,0.35)]"
                            : isAllIn
                              ? "border-rose-500/45 bg-rose-600/25 text-rose-200 hover:bg-rose-600/40"
                              : "border-transparent bg-slate-800 text-slate-200 hover:bg-slate-700"
                        }`}
                      >
                        <span className="text-[11px] font-bold sm:text-sm">{preset.label}</span>
                        <span
                          className={`font-mono text-[10px] sm:text-xs ${
                            selected ? "text-amber-300" : "text-slate-400"
                          }`}
                        >
                          {amount}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-1 min-w-[190px] items-center gap-2.5">
                  <input
                    type="range"
                    min={avail.minBetOrRaiseTo}
                    max={avail.maxBetOrRaiseTo}
                    step={1}
                    value={raiseAmount}
                    onChange={(e) => setRaiseAmount(Number(e.target.value))}
                    className="h-2.5 flex-1 cursor-pointer accent-amber-400"
                  />
                  <input
                    type="number"
                    min={avail.minBetOrRaiseTo}
                    max={avail.maxBetOrRaiseTo}
                    value={raiseAmount}
                    onChange={(e) => {
                      const v = Math.floor(Number(e.target.value));
                      setRaiseAmount(Number.isNaN(v) ? avail.minBetOrRaiseTo : v);
                    }}
                    className="w-24 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-center font-mono text-sm font-bold text-amber-300"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
              <button
                type="button"
                disabled={actionsLocked}
                onClick={() => handleActionClick("fold")}
                className={`rounded-2xl bg-slate-800 py-3 sm:py-3.5 text-sm sm:text-base font-bold text-rose-300 hover:bg-rose-950/60 border border-slate-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50${pendingRing("fold")}`}
              >
                {pending?.type === "fold"
                  ? "弃牌…"
                  : `弃牌 ${remainSec !== null ? `(${remainSec}s)` : ""}`}
              </button>

              {avail.canCheck ? (
                <button
                  type="button"
                  disabled={actionsLocked}
                  onClick={() => handleActionClick("check")}
                  className={`rounded-2xl bg-sky-600 py-3 sm:py-3.5 text-sm sm:text-base font-bold text-white hover:bg-sky-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50${pendingRing("check")}`}
                >
                  {pending?.type === "check" ? "过牌…" : "过牌"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={actionsLocked}
                  onClick={() => handleActionClick("call")}
                  className={`rounded-2xl bg-emerald-600 py-3 sm:py-3.5 text-sm sm:text-base font-bold text-white hover:bg-emerald-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50${pendingRing("call")}`}
                >
                  {avail.isAllInCall
                    ? `跟注 All-in (${avail.callAmount})`
                    : `跟注 ${avail.callAmount}`}
                  {pending?.type === "call" ? "…" : ""}
                </button>
              )}

              {avail.canBet || avail.canRaise ? (
                <button
                  type="button"
                  disabled={actionsLocked}
                  onClick={() =>
                    handleActionClick(
                      avail.canBet ? "bet" : "raise",
                      Math.max(
                        avail.minBetOrRaiseTo,
                        Math.min(avail.maxBetOrRaiseTo, raiseAmount),
                      ),
                    )
                  }
                  className={`rounded-2xl bg-amber-500 py-3 sm:py-3.5 text-sm sm:text-base font-extrabold text-slate-950 hover:bg-amber-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50${pendingRing("bet", "raise")}`}
                >
                  {pending && (pending.type === "bet" || pending.type === "raise")
                    ? `${pending.label}…`
                    : raiseAmount >= avail.maxBetOrRaiseTo
                      ? `All-in ${avail.maxBetOrRaiseTo}`
                      : avail.canBet
                        ? `下注 ${raiseAmount}`
                        : `加注至 ${raiseAmount}`}
                </button>
              ) : (
                <div className="flex items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/60 text-sm text-slate-500">
                  不可加注
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-4xl flex-col items-center gap-2.5 sm:flex-row sm:gap-4">
            <div className="py-1 text-center text-sm text-slate-400 sm:shrink-0 sm:text-left">
              {preActionExecuting
                ? "轮到你了，正在执行预选操作…"
                : state.street === "waiting"
                ? "等待牌局开始..."
                : state.street === "showdown"
                  ? state.phase === "paused"
                    ? "已暂停自动开局，等待房主点击下一局"
                    : "本局结束，即将自动开始下一局..."
                  : state.activeSeat !== null
                    ? `等待 ${
                        state.players.find(
                          (p) => p.seatIndex === state.activeSeat,
                        )?.nickname ?? "玩家"
                      } 行动${remainSec !== null ? ` (${remainSec}s)` : ""}...`
                    : "正在亮出公共牌..."}
            </div>

            {(canPreAct || preActionExecuting) && (
              <div className="grid w-full grid-cols-3 gap-2 sm:flex-1 sm:gap-3">
                {(
                  [
                    { kind: "check_fold" },
                    myToCall === 0
                      ? { kind: "check" }
                      : { kind: "call", amount: myToCall },
                    { kind: "call_any" },
                  ] as PreAction[]
                ).map((pre) => {
                  const selected = isSamePreAction(
                    preActionExecuting ? (state.myPreAction ?? null) : shownPreAction,
                    pre,
                  );
                  return (
                    <button
                      key={pre.kind}
                      type="button"
                      disabled={!socketConnected || preActionExecuting}
                      onClick={() => togglePreAction(pre)}
                      title="预选操作：轮到你时由服务器立即执行，省去一次网络往返"
                      className={`flex items-center justify-center gap-2 rounded-xl border px-2 py-2 text-xs sm:text-sm font-semibold transition disabled:opacity-50 ${
                        selected
                          ? "border-sky-400 bg-sky-600/35 text-sky-100"
                          : "border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          selected ? "border-sky-300 bg-sky-400 text-slate-950" : "border-slate-500"
                        }`}
                      >
                        {selected && <Check className="h-3 w-3" />}
                      </span>
                      {PRE_ACTION_LABELS[pre.kind]}
                      {pre.kind === "call" ? ` ${pre.amount}` : ""}
                      {selected && preActionExecuting ? " · 执行中…" : ""}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </footer>

      {showLedger && (
        <LedgerModal
          ledger={ledgerData}
          loading={ledgerLoading}
          onClose={() => setShowLedger(false)}
        />
      )}

      {showSettings && (
        <SettingsModal
          config={state.config}
          canEdit={canModifyBetweenHands}
          onSave={(patch) => {
            onUpdateConfig(patch);
            setShowSettings(false);
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
