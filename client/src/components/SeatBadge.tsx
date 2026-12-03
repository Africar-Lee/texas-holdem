import { Bot, Crown, LogOut, WifiOff, UserX } from "lucide-react";
import type { PublicPlayerView } from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";

interface SeatBadgeProps {
  player?: PublicPlayerView;
  seatIndex: number;
  isSelf: boolean;
  isDealer: boolean;
  isSB: boolean;
  isBB: boolean;
  isActive: boolean;
  isWinner: boolean;
  countdownProgress: number | null; // 0..1
  canKick: boolean;
  fourColor: boolean;
  compact?: boolean;
  /** Part of the card keys so a fresh deal re-mounts (and re-animates) the cards. */
  handNumber: number;
  /** Own action sent but not yet confirmed by the server (shown optimistically). */
  pendingLabel?: string;
  onKick?: (playerId: string) => void;
}

export function SeatBadge({
  player,
  seatIndex,
  isSelf,
  isDealer,
  isSB,
  isBB,
  isActive,
  isWinner,
  countdownProgress,
  canKick,
  fourColor,
  compact = false,
  handNumber,
  pendingLabel,
  onKick,
}: SeatBadgeProps) {
  if (!player) {
    return (
      <div
        className={`${
          compact ? "w-20 sm:w-28 px-2 py-1.5" : "w-24 sm:w-34 px-3 py-2.5"
        } rounded-xl border border-dashed border-emerald-300/30 bg-slate-950/45 text-center text-xs sm:text-sm font-medium text-slate-400 backdrop-blur-xs`}
      >
        空位 {seatIndex + 1}
      </div>
    );
  }

  const isFolded = player.status === "folded" || player.status === "sitting_out";

  return (
    <div
      className={`relative flex flex-col items-center transition-opacity ${
        isFolded ? "opacity-55" : "opacity-100"
      }`}
    >
      {/* Hole cards */}
      <div
        className={`mb-1 flex items-center justify-center gap-1 ${
          compact
            ? "min-h-[2.6rem] sm:min-h-[3.4rem]"
            : "min-h-[3.2rem] sm:min-h-[4.2rem]"
        }`}
      >
        {player.holeCards && player.holeCards.length > 0 ? (
          player.holeCards.map((c, idx) => (
            <PlayingCard
              key={`${player.playerId}-${handNumber}-card-${idx}`}
              card={c}
              size={isSelf ? "lg" : "sm"}
              highlight={isWinner}
              fourColor={fourColor}
            />
          ))
        ) : player.hasCards ? (
          <>
            <PlayingCard key={`${player.playerId}-${handNumber}-back-0`} faceDown size="xs" />
            <PlayingCard key={`${player.playerId}-${handNumber}-back-1`} faceDown size="xs" />
          </>
        ) : null}
      </div>

      {/* Player nameplate */}
      <div
        className={`relative ${
          compact && !isSelf
            ? "w-24 sm:w-36 px-2 py-1.5"
            : "w-30 sm:w-44 px-3 py-2"
        } rounded-2xl border-2 shadow-xl backdrop-blur-md transition ${
          isActive
            ? "border-amber-400 bg-slate-900/95 active-turn-glow"
            : isWinner
              ? "border-emerald-400 bg-emerald-950/90 ring-2 ring-emerald-400/75"
              : isSelf
                ? "border-sky-400/70 bg-slate-900/92"
                : "border-slate-700/90 bg-slate-900/90"
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            {player.isHost && (
              <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            )}
            {player.isBot && (
              <Bot className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            )}
            <span className="truncate text-xs sm:text-sm font-bold text-white">
              {player.nickname}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {player.leaving ? (
              <span title="已离开，本局结束后离座">
                <LogOut className="h-3.5 w-3.5 text-slate-400" />
              </span>
            ) : (
              !player.connected && (
                <span title="已断线，等待重连">
                  <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                </span>
              )
            )}
            {isDealer && (
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[11px] font-black text-slate-950 shadow">
                D
              </span>
            )}
            {isSB && (
              <span className="rounded bg-sky-500/30 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                SB
              </span>
            )}
            {isBB && (
              <span className="rounded bg-purple-500/30 px-1.5 py-0.5 text-[10px] font-bold text-purple-200">
                BB
              </span>
            )}
            {canKick && onKick && (
              <button
                type="button"
                title="移出房间"
                onClick={() => onKick(player.playerId)}
                className="ml-0.5 rounded p-0.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
              >
                <UserX className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1 flex items-center justify-between gap-1 text-xs sm:text-sm">
          <span className="font-mono text-sm sm:text-base font-extrabold text-amber-300">
            {player.chips}
          </span>
          {player.handName ? (
            <span className="truncate text-[10px] sm:text-xs font-bold text-emerald-300">
              {player.handName}
            </span>
          ) : pendingLabel ? (
            <span className="truncate text-[10px] sm:text-xs font-medium italic text-amber-200/80 animate-pulse">
              {pendingLabel}…
            </span>
          ) : player.leaving ? (
            <span className="truncate text-[10px] sm:text-xs font-medium text-slate-400">
              已离开
            </span>
          ) : player.lastAction ? (
            <span className="truncate text-[10px] sm:text-xs font-medium text-slate-200">
              {player.lastAction}
            </span>
          ) : null}
        </div>

        {/* Turn countdown progress bar */}
        {isActive && countdownProgress !== null && (
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
            <div
              className={`h-full transition-all duration-200 ${
                countdownProgress < 0.25 ? "bg-rose-500" : "bg-amber-400"
              }`}
              style={{
                width: `${Math.max(0, Math.min(100, countdownProgress * 100))}%`,
              }}
            />
          </div>
        )}
      </div>

      {/* Current street bet pill */}
      {player.currentBet > 0 && (
        <div className="mt-1 rounded-full border border-amber-400/60 bg-slate-950/90 px-2.5 py-0.5 text-[11px] sm:text-xs font-mono font-bold text-amber-300 shadow-md">
          下注 {player.currentBet}
        </div>
      )}
    </div>
  );
}
