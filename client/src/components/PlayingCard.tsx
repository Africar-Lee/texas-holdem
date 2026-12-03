import type { Card } from "@holdem/shared";

const SUIT_META_FOUR_COLOR: Record<
  string,
  { symbol: string; colorClass: string; bgTint: string }
> = {
  s: { symbol: "♠", colorClass: "text-slate-950", bgTint: "bg-white" },
  h: { symbol: "♥", colorClass: "text-red-600", bgTint: "bg-red-50/40" },
  d: { symbol: "♦", colorClass: "text-blue-600", bgTint: "bg-blue-50/45" },
  c: { symbol: "♣", colorClass: "text-emerald-700", bgTint: "bg-emerald-50/40" },
};

const SUIT_META_CLASSIC: Record<
  string,
  { symbol: string; colorClass: string; bgTint: string }
> = {
  s: { symbol: "♠", colorClass: "text-slate-950", bgTint: "bg-white" },
  h: { symbol: "♥", colorClass: "text-red-600", bgTint: "bg-white" },
  d: { symbol: "♦", colorClass: "text-red-600", bgTint: "bg-white" },
  c: { symbol: "♣", colorClass: "text-slate-950", bgTint: "bg-white" },
};

interface PlayingCardProps {
  card?: Card;
  faceDown?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  highlight?: boolean;
  fourColor?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<PlayingCardProps["size"]>, string> = {
  xs: "w-9 h-13 sm:w-11 sm:h-15 text-xs rounded-md",
  sm: "w-12 h-17 sm:w-14 sm:h-20 text-sm sm:text-base rounded-lg",
  md: "w-15 h-22 sm:w-20 sm:h-28 text-lg sm:text-2xl rounded-xl",
  lg: "w-18 h-26 sm:w-22 sm:h-31 text-xl sm:text-2xl rounded-xl",
};

export function PlayingCard({
  card,
  faceDown = false,
  size = "md",
  highlight = false,
  fourColor = true,
}: PlayingCardProps) {
  const sizeCls = SIZE_CLASSES[size];

  if (faceDown || !card) {
    return (
      <div
        className={`${sizeCls} relative select-none border-2 border-indigo-300/60 bg-gradient-to-br from-indigo-700 via-blue-900 to-slate-950 shadow-lg flex items-center justify-center overflow-hidden animate-deal`}
      >
        <div className="w-[78%] h-[80%] rounded border border-amber-300/40 bg-[radial-gradient(#a5b4fc_1.2px,transparent_1.2px)] [background-size:6px_6px] opacity-90" />
      </div>
    );
  }

  const rank = card[0] === "T" ? "10" : card[0];
  const suit = card[1];
  const palette = fourColor ? SUIT_META_FOUR_COLOR : SUIT_META_CLASSIC;
  const meta = palette[suit] ?? palette.s;

  return (
    <div
      className={`${sizeCls} ${meta.bgTint} relative select-none border-2 ${
        highlight
          ? "border-amber-400 ring-3 ring-amber-400/80 -translate-y-1.5"
          : "border-slate-300"
      } shadow-xl flex flex-col justify-between p-1.5 font-black leading-none animate-deal ${meta.colorClass}`}
    >
      <div className="flex items-center gap-0.5 leading-none">
        <span className="tracking-tighter">{rank}</span>
        <span className="text-[0.82em]">{meta.symbol}</span>
      </div>
      <div className="self-center text-[1.65em] leading-none drop-shadow-xs">
        {meta.symbol}
      </div>
      <div className="flex items-center justify-end gap-0.5 leading-none rotate-180 opacity-85">
        <span className="tracking-tighter text-[0.78em]">{rank}</span>
      </div>
    </div>
  );
}
