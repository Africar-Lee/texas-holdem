import { Crown, WifiOff, UserX } from "lucide-react";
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
  onKick,
}: SeatBadgeProps) {
  if (!player) {
    return (
      <div className="w-20 sm:w-28 rounded-xl border border-dashed border-emerald-300/20 bg-slate-950/35 px-2 py-2 text-center text-[11px] text-slate-500 backdrop-blur-xs">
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
      <div className="mb-1 flex items-center justify-center gap-1 min-h-[2.6rem] sm:min-h-[3.3rem]">
        {player.holeCards && player.holeCards.length > 0 ? (
          player.holeCards.map((c, idx) => (
            <PlayingCard
              key={`${player.playerId}-card-${idx}`}
              card={c}
              size={isSelf ? "md" : "sm"}
              highlight={isWinner}
            />
          ))
        ) : player.hasCards ? (
          <>
            <PlayingCard faceDown size="xs" />
            <PlayingCard faceDown size="xs" />
          </>
        ) : null}
      </div>

      {/* Player nameplate */}
      <div
        className={`relative w-26 sm:w-36 rounded-xl border px-2 py-1.5 shadow-lg backdrop-blur-md transition ${
          isActive
            ? "border-amber-400 bg-slate-900/95 active-turn-glow"
            : isWinner
              ? "border-emerald-400 bg-emerald-950/90 ring-2 ring-emerald-400/70"
              : isSelf
                ? "border-sky-400/60 bg-slate-900/90"
                : "border-slate-700/80 bg-slate-900/85"
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            {player.isHost && (
              <Crown className="h-3 w-3 shrink-0 text-amber-400" />
            )}
            <span className="truncate text-[11px] sm:text-xs font-semibold text-white">
              {player.nickname}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {!player.connected && (
              <span title="已断线，等待重连">
                <WifiOff className="h-3 w-3 text-rose-400" />
              </span>
            )}
            {isDealer && (
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-[10px] font-extrabold text-slate-950">
                D
              </span>
            )}
            {isSB && (
              <span className="rounded bg-sky-500/25 px-1 text-[9px] font-bold text-sky-300">
                SB
              </span>
            )}
            {isBB && (
              <span className="rounded bg-purple-500/25 px-1 text-[9px] font-bold text-purple-300">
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
                <UserX className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-0.5 flex items-center justify-between text-[11px] sm:text-xs">
          <span className="font-mono font-bold text-amber-300">
            {player.chips}
          </span>
          {player.handName ? (
            <span className="truncate text-[10px] font-semibold text-emerald-300">
              {player.handName}
            </span>
          ) : player.lastAction ? (
            <span className="truncate text-[10px] text-slate-300">
              {player.lastAction}
            </span>
          ) : null}
        </div>

        {/* Turn countdown progress bar */}
        {isActive && countdownProgress !== null && (
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-700">
            <div
              className={`h-full transition-all duration-200 ${
                countdownProgress < 0.25 ? "bg-rose-500" : "bg-amber-400"
              }`}
              style={{ width: `${Math.max(0, Math.min(100, countdownProgress * 100))}%` }}
            />
          </div>
        )}
      </div>

      {/* Current street bet pill */}
      {player.currentBet > 0 && (
        <div className="mt-1 rounded-full border border-amber-400/50 bg-slate-950/85 px-2 py-0.5 text-[10px] sm:text-xs font-mono font-semibold text-amber-300 shadow">
          下注 {player.currentBet}
        </div>
      )}
    </div>
  );
}
