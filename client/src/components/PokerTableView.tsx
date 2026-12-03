import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Coins,
  Copy,
  History,
  LogOut,
  Pause,
  Play,
  Plus,
  ScrollText,
  Settings,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  ActionType,
  RoomConfig,
  RoomLedgerView,
  RoomStateView,
} from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";
import { SeatBadge } from "./SeatBadge";
import { LedgerModal } from "./LedgerModal";
import { SettingsModal } from "./SettingsModal";
import { sfx } from "../utils/sound";

interface PokerTableViewProps {
  state: RoomStateView;
  onStartGame: () => void;
  onTogglePause: () => void;
  onAction: (type: ActionType, amount?: number) => void;
  onRebuy: (amount?: number) => void;
  onUpdateConfig: (
    patch: Partial<Omit<RoomConfig, "hasPassword">> & {
      password?: string | null;
    },
  ) => void;
  onKick: (playerId: string) => void;
  onLeave: () => void;
  onFetchLedger: () => Promise<RoomLedgerView | null>;
}

const STREET_LABELS: Record<RoomStateView["street"], string> = {
  waiting: "等待开局",
  preflop: "翻前 (Pre-Flop)",
  flop: "翻牌圈 (Flop)",
  turn: "转牌圈 (Turn)",
  river: "河牌圈 (River)",
  showdown: "摊牌结算 (Showdown)",
};

export function PokerTableView({
  state,
  onStartGame,
  onTogglePause,
  onAction,
  onRebuy,
  onUpdateConfig,
  onKick,
  onLeave,
  onFetchLedger,
}: PokerTableViewProps) {
  const me = state.players.find((p) => p.playerId === state.myPlayerId);
  const isHost = Boolean(me?.isHost);
  const avail = state.availableActions;

  const [muted, setMuted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const [ledgerData, setLedgerData] = useState<RoomLedgerView | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [raiseAmount, setRaiseAmount] = useState<number>(0);

  const prevTurnRef = useRef<boolean>(false);
  const prevStreetRef = useRef<string>(state.street);

  // Sync default raise amount when available actions change
  useEffect(() => {
    if (avail && (avail.canBet || avail.canRaise)) {
      setRaiseAmount(avail.minBetOrRaiseTo);
    }
  }, [avail?.minBetOrRaiseTo, avail?.canBet, avail?.canRaise, state.handNumber, state.street]);

  // Turn countdown tick
  useEffect(() => {
    if (!state.turnDeadline) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 200);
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
    const max = state.config.maxPlayers;
    const anchorSeat = me?.seatIndex ?? 0;
    const bySeat = new Map(state.players.map((p) => [p.seatIndex, p]));

    const slots: Array<{
      seatIndex: number;
      player: (typeof state.players)[number] | undefined;
      xPct: number;
      yPct: number;
    }> = [];

    for (let offset = 0; offset < max; offset++) {
      const seatIndex = (anchorSeat + offset) % max;
      // theta = PI/2 is bottom center; adding clockwise angle moves bottom -> left -> top -> right
      const theta = Math.PI / 2 + (2 * Math.PI * offset) / max;
      const rx = max <= 2 ? 0 : 41;
      const ry = 40;
      const xPct = 50 + rx * Math.cos(theta);
      const yPct = 50 + ry * Math.sin(theta);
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

  const handlePresetBet = (fraction: number | "allin") => {
    if (!avail) return;
    if (fraction === "allin") {
      setRaiseAmount(avail.maxBetOrRaiseTo);
      return;
    }
    const myCurrent = me?.currentBet ?? 0;
    const toCall = Math.max(0, state.currentHighestBet - myCurrent);
    const effectivePot = Math.max(state.totalPot, state.currentBigBlind) + toCall;
    const target =
      state.currentHighestBet === 0
        ? Math.round(effectivePot * fraction)
        : state.currentHighestBet + Math.round(effectivePot * fraction);
    const clamped = Math.max(
      avail.minBetOrRaiseTo,
      Math.min(avail.maxBetOrRaiseTo, target),
    );
    setRaiseAmount(clamped);
  };

  const handleActionClick = (type: ActionType, amount?: number) => {
    if (type === "fold") sfx.playFold();
    else if (type === "check") sfx.playCheck();
    else sfx.playChip();
    onAction(type, amount);
  };

  const canModifyBetweenHands =
    state.street === "waiting" || state.street === "showdown";
  const canRebuyNow =
    state.config.allowRebuy &&
    me &&
    (canModifyBetweenHands ||
      (me.status !== "playing" && me.status !== "allin"));

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100 select-none">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/90 px-3 py-2 sm:px-5">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1 text-xs sm:text-sm font-mono font-bold text-emerald-300">
            <span>房号 {state.roomCode}</span>
            <button
              type="button"
              onClick={handleCopyInvite}
              title="复制邀请链接"
              className="rounded p-0.5 text-slate-400 hover:text-white"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-300">
            <span className="rounded bg-slate-800 px-2 py-1">
              盲注 {state.currentSmallBlind}/{state.currentBigBlind}
            </span>
            {state.config.enableBlindEscalation && (
              <span className="rounded bg-amber-500/20 px-1.5 py-1 text-[11px] font-semibold text-amber-300">
                Lv.{state.blindLevel}
              </span>
            )}
            {state.handNumber > 0 && (
              <span className="hidden sm:inline text-slate-400">
                第 {state.handNumber} 局
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {canRebuyNow && (
            <button
              type="button"
              onClick={() => onRebuy(state.config.startingChips)}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-500/40 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/30"
            >
              <Plus className="h-3.5 w-3.5" />
              补码 +{state.config.startingChips}
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenLedger}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <History className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">战绩流水</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              showLogs
                ? "bg-emerald-600 text-white"
                : "bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">日志</span>
          </button>

          {isHost && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">设置</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleMute}
            title={muted ? "开启音效" : "静音"}
            className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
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
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">离开</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Table Area */}
        <main className="relative flex-1 flex items-center justify-center p-2 sm:p-6 overflow-hidden">
          <div className="relative w-full max-w-4xl h-full min-h-[430px] max-h-[620px]">
            {/* Felt Oval */}
            <div className="poker-rail absolute inset-x-[7%] inset-y-[12%] rounded-[999px] p-2.5 sm:p-4">
              <div className="poker-felt relative h-full w-full rounded-[999px] border border-emerald-300/20 flex flex-col items-center justify-center px-4 text-center">
                {/* Street & Pot Header */}
                <div className="mb-2 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="rounded-full bg-black/35 px-3 py-0.5 text-[11px] font-medium text-emerald-200/90">
                    {STREET_LABELS[state.street]}
                  </span>
                  {state.totalPot > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-400/40 px-3 py-0.5 text-xs font-mono font-bold text-amber-300">
                      <Coins className="h-3.5 w-3.5" />
                      总底池 {state.totalPot}
                    </span>
                  )}
                </div>

                {/* Side pots breakdown when > 1 pot */}
                {state.pots.length > 1 && (
                  <div className="mb-2 flex flex-wrap justify-center gap-1.5">
                    {state.pots.map((pot, idx) => (
                      <span
                        key={`pot-${idx}`}
                        className="rounded bg-black/40 px-2 py-0.5 text-[10px] font-mono text-amber-200"
                      >
                        {idx === 0 ? "主池" : `边池${idx}`} {pot.amount}
                      </span>
                    ))}
                  </div>
                )}

                {/* Community Cards */}
                <div className="my-1.5 flex items-center justify-center gap-1.5 sm:gap-2.5 min-h-[4.5rem] sm:min-h-[5.2rem]">
                  {state.communityCards.length > 0 ? (
                    state.communityCards.map((card, i) => (
                      <PlayingCard
                        key={`board-${i}-${card}`}
                        card={card}
                        size="md"
                      />
                    ))
                  ) : state.street === "waiting" ? (
                    <div className="text-xs sm:text-sm text-emerald-100/70">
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
                  <div className="mt-2 max-w-md rounded-xl border border-emerald-400/40 bg-black/55 px-3 py-1.5 text-xs text-emerald-200">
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
                  <div className="mt-2.5 flex items-center gap-2">
                    {canModifyBetweenHands && (
                      <button
                        type="button"
                        disabled={
                          state.players.filter(
                            (p) => p.chips > 0 && p.status !== "sitting_out",
                          ).length < 2
                        }
                        onClick={onStartGame}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-1.5 text-xs sm:text-sm font-bold text-slate-950 shadow-lg hover:bg-amber-400 disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        {state.handNumber === 0 ? "开始发牌" : "立即下一局"}
                      </button>
                    )}

                    {state.handNumber > 0 && (
                      <button
                        type="button"
                        onClick={onTogglePause}
                        className="inline-flex items-center gap-1 rounded-xl bg-black/45 border border-white/15 px-3 py-1.5 text-xs text-slate-200 hover:bg-black/65"
                      >
                        {state.phase === "paused" ? (
                          <>
                            <Play className="h-3.5 w-3.5" />
                            恢复自动下一局
                          </>
                        ) : (
                          <>
                            <Pause className="h-3.5 w-3.5" />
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
                  onKick={onKick}
                />
              </div>
            ))}
          </div>
        </main>

        {/* Action Log Side Panel / Mobile Overlay */}
        {showLogs && (
          <aside className="absolute right-0 top-0 bottom-0 z-30 w-72 sm:static sm:w-72 border-l border-slate-800 bg-slate-900/95 backdrop-blur-md flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5 text-xs font-semibold text-slate-300">
              <span>牌局操作日志</span>
              <button
                type="button"
                onClick={() => setShowLogs(false)}
                className="sm:hidden text-slate-400 hover:text-white"
              >
                关闭
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5 text-xs">
              {[...state.logs].reverse().map((log) => (
                <div
                  key={log.id}
                  className={`rounded-lg px-2.5 py-1.5 ${
                    log.kind === "win"
                      ? "bg-emerald-500/15 text-emerald-300 font-medium"
                      : log.kind === "street"
                        ? "bg-slate-800/80 text-amber-300 font-medium"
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
      <footer className="border-t border-slate-800/80 bg-slate-900/95 px-3 py-2.5 sm:px-6">
        {avail ? (
          <div className="mx-auto max-w-3xl space-y-2.5">
            {(avail.canBet || avail.canRaise) && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handlePresetBet(0.5)}
                    className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    1/2 池
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePresetBet(0.75)}
                    className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    3/4 池
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePresetBet(1)}
                    className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    满池
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePresetBet("allin")}
                    className="rounded-lg bg-rose-600/25 border border-rose-500/40 px-2.5 py-1 text-xs font-semibold text-rose-200 hover:bg-rose-600/40"
                  >
                    All-in
                  </button>
                </div>

                <div className="flex flex-1 min-w-[170px] items-center gap-2">
                  <input
                    type="range"
                    min={avail.minBetOrRaiseTo}
                    max={avail.maxBetOrRaiseTo}
                    step={1}
                    value={raiseAmount}
                    onChange={(e) => setRaiseAmount(Number(e.target.value))}
                    className="flex-1 accent-amber-400"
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
                    className="w-20 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-center font-mono text-xs text-amber-300"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => handleActionClick("fold")}
                className="rounded-xl bg-slate-800 py-2.5 text-sm font-semibold text-rose-300 hover:bg-rose-950/60 border border-slate-700 active:scale-[0.98]"
              >
                弃牌 {remainSec !== null ? `(${remainSec}s)` : ""}
              </button>

              {avail.canCheck ? (
                <button
                  type="button"
                  onClick={() => handleActionClick("check")}
                  className="rounded-xl bg-sky-600 py-2.5 text-sm font-semibold text-white hover:bg-sky-500 active:scale-[0.98]"
                >
                  过牌
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleActionClick("call")}
                  className="rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 active:scale-[0.98]"
                >
                  {avail.isAllInCall
                    ? `跟注 All-in (${avail.callAmount})`
                    : `跟注 ${avail.callAmount}`}
                </button>
              )}

              {avail.canBet || avail.canRaise ? (
                <button
                  type="button"
                  onClick={() =>
                    handleActionClick(
                      avail.canBet ? "bet" : "raise",
                      Math.max(
                        avail.minBetOrRaiseTo,
                        Math.min(avail.maxBetOrRaiseTo, raiseAmount),
                      ),
                    )
                  }
                  className="rounded-xl bg-amber-500 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400 active:scale-[0.98]"
                >
                  {raiseAmount >= avail.maxBetOrRaiseTo
                    ? `All-in ${avail.maxBetOrRaiseTo}`
                    : avail.canBet
                      ? `下注 ${raiseAmount}`
                      : `加注至 ${raiseAmount}`}
                </button>
              ) : (
                <div className="flex items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 text-xs text-slate-500">
                  不可加注
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="py-1.5 text-center text-xs text-slate-400">
            {state.street === "waiting"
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
