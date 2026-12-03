import type { CSSProperties } from "react";
import { Bot, Crown, LogOut, WifiOff, UserX } from "lucide-react";
import type { PublicPlayerView } from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";
import { Enter } from "./fx/Enter";
import { RollingNumber } from "./fx/RollingNumber";

export interface SeatMotion {
  /** Cards mounting from now on may animate (false on the very first render of the table). */
  animate: boolean;
  /** Offset from this seat to the dealing point, in px. */
  dealFrom: { x: number; y: number } | null;
  /** Deal delay for this seat's first and second card. */
  dealDelays: [number, number];
  /** Delay before this seat's hand flips face up, if it is revealed in this update. */
  revealDelay: number;
  /** When the winning-hand highlight lands (showdown). */
  emphasisDelay: number;
  /** When this seat's stack starts counting to its new value. */
  chipsDelay: number;
}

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
  motion: SeatMotion;
  /** Your own hand in words ("一对 K · 同花听牌"), shown on your nameplate. */
  handHint?: string;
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
  motion,
  handHint,
  onKick,
}: SeatBadgeProps) {
  if (!player) {
    return (
      <div
        className={`${
          compact ? "w-20 sm:w-28 short:w-20 px-2 py-1.5" : "w-24 sm:w-34 short:w-24 px-3 py-2.5 short:py-1.5"
        } rounded-xl border border-dashed border-emerald-300/30 bg-slate-950/45 text-center text-xs sm:text-sm short:text-xs font-medium text-slate-400 backdrop-blur-xs`}
      >
        空位 {seatIndex + 1}
      </div>
    );
  }

  const isFolded = player.status === "folded" || player.status === "sitting_out";
  const best = isWinner ? player.bestCards : undefined;

  const dealStyle = (idx: number): CSSProperties | undefined =>
    motion.dealFrom
      ? ({
          "--fx": `${motion.dealFrom.x}px`,
          "--fy": `${motion.dealFrom.y}px`,
          animationDelay: `${motion.dealDelays[idx]}ms`,
        } as CSSProperties)
      : undefined;
  const dealFx = motion.animate && motion.dealFrom ? "fx-deal" : null;

  return (
    <div
      className={`relative flex flex-col items-center transition-opacity duration-300 ${
        // Landscape phones: your cards sit beside your nameplate, saving the table's height.
        isSelf ? "short:flex-row short:gap-1.5" : ""
      } ${isFolded ? "opacity-55" : "opacity-100"}`}
    >
      {/* Hole cards */}
      {/* Fixed height (the tallest thing it can hold), so a seat never changes size when cards
          are dealt, folded or turned over: the table layout around it stays put. */}
      <div
        className={`mb-1 flex items-center justify-center gap-1 ${
          isSelf ? "h-26 sm:h-31 short:mb-0 short:h-17" : "h-13 sm:h-20 short:-mb-2 short:h-13"
        }`}
      >
        {player.holeCards && player.holeCards.length > 0 ? (
          player.holeCards.map((c, idx) => (
            <Enter
              key={`${player.playerId}-${handNumber}-card-${idx}`}
              // Your own cards arrive with the deal; anyone else's are being turned over.
              fx={motion.animate ? (isSelf ? dealFx : "fx-flip") : null}
              style={
                isSelf
                  ? dealStyle(idx)
                  : { animationDelay: `${motion.revealDelay + idx * 90}ms` }
              }
            >
              <PlayingCard
                card={c}
                size={isSelf ? "lg" : "reveal"}
                highlight={Boolean(best?.includes(c))}
                dimmed={Boolean(best && !best.includes(c))}
                emphasisDelayMs={motion.emphasisDelay}
                fourColor={fourColor}
              />
            </Enter>
          ))
        ) : player.hasCards ? (
          [0, 1].map((idx) => (
            <Enter
              key={`${player.playerId}-${handNumber}-back-${idx}`}
              fx={dealFx}
              style={dealStyle(idx)}
            >
              <PlayingCard faceDown size="xs" />
            </Enter>
          ))
        ) : null}
      </div>

      {/* Player nameplate */}
      <div
        style={isWinner ? { transitionDelay: `${motion.emphasisDelay}ms` } : undefined}
        className={`relative ${
          compact && !isSelf
            ? "w-24 sm:w-36 short:w-24 px-2 py-1.5"
            : "w-30 sm:w-44 short:w-28 px-3 py-2 short:px-2 short:py-1.5"
        } rounded-2xl border-2 shadow-xl backdrop-blur-md transition duration-300 ${
          isActive
            ? "border-amber-400 bg-slate-900/95 active-turn-glow"
            : isWinner
              ? "border-emerald-400 bg-emerald-950/90 ring-2 ring-emerald-400/75"
              : isSelf
                ? "border-sky-400/70 bg-slate-900/92"
                : "border-slate-700/90 bg-slate-900/90"
        }`}
      >
        {isSelf && handHint && !player.handName && !isFolded && (
          <span
            key={handHint}
            className="fx-fade-up absolute -top-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full border border-emerald-400/60 bg-emerald-950/95 px-2 py-0.5 text-[10px] font-bold text-emerald-200 shadow-lg sm:text-xs"
          >
            {handHint}
          </span>
        )}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            {player.isHost && (
              <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            )}
            {player.isBot && (
              <Bot className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            )}
            <span className="truncate text-xs sm:text-sm short:text-xs font-bold text-white">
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
                // Compact nameplates have no room for it in the row: it sits on the corner.
                className={
                  compact && !isSelf
                    ? "absolute -right-2 -top-2 z-10 rounded-full border border-slate-600 bg-slate-800 p-1 text-slate-300 shadow hover:bg-rose-900 hover:text-rose-200"
                    : "ml-0.5 rounded p-0.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                }
              >
                <UserX className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1 flex items-center justify-between gap-1 text-xs sm:text-sm short:text-xs">
          <RollingNumber
            value={player.chips}
            delayMs={motion.chipsDelay}
            durationMs={isWinner ? 700 : 400}
            className="font-mono text-sm sm:text-base short:text-sm font-extrabold tabular-nums text-amber-300"
          />
          {player.handName ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-bold text-emerald-300">
              {player.handName}
            </span>
          ) : pendingLabel ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-medium italic text-amber-200/80 animate-pulse">
              {pendingLabel}…
            </span>
          ) : player.leaving ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-medium text-slate-400">
              已离开
            </span>
          ) : player.lastAction ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-medium text-slate-200">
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
    </div>
  );
}
