import type { Card } from "@holdem/shared";

const SUIT_META: Record<string, { symbol: string; colorClass: string }> = {
  s: { symbol: "♠", colorClass: "text-slate-900" },
  h: { symbol: "♥", colorClass: "text-rose-600" },
  d: { symbol: "♦", colorClass: "text-rose-600" },
  c: { symbol: "♣", colorClass: "text-slate-900" },
};

interface PlayingCardProps {
  card?: Card;
  faceDown?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  highlight?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<PlayingCardProps["size"]>, string> = {
  xs: "w-7 h-10 text-[11px] rounded",
  sm: "w-9 h-13 text-xs rounded-md",
  md: "w-12 h-17 sm:w-14 sm:h-20 text-sm sm:text-base rounded-lg",
  lg: "w-14 h-20 sm:w-16 sm:h-23 text-base sm:text-lg rounded-lg",
};

export function PlayingCard({
  card,
  faceDown = false,
  size = "md",
  highlight = false,
}: PlayingCardProps) {
  const sizeCls = SIZE_CLASSES[size];

  if (faceDown || !card) {
    return (
      <div
        className={`${sizeCls} relative select-none border border-indigo-300/40 bg-gradient-to-br from-indigo-700 via-blue-900 to-slate-900 shadow-md flex items-center justify-center overflow-hidden animate-deal`}
      >
        <div className="w-[76%] h-[78%] rounded-sm border border-indigo-300/35 bg-[radial-gradient(#818cf8_1px,transparent_1px)] [background-size:5px_5px] opacity-80" />
      </div>
    );
  }

  const rank = card[0] === "T" ? "10" : card[0];
  const suit = card[1];
  const meta = SUIT_META[suit] ?? SUIT_META.s;

  return (
    <div
      className={`${sizeCls} relative select-none bg-white border ${
        highlight
          ? "border-amber-400 ring-2 ring-amber-400/80 -translate-y-1"
          : "border-slate-300"
      } shadow-md flex flex-col justify-between p-1 font-bold leading-none animate-deal ${meta.colorClass}`}
    >
      <div className="flex flex-col items-start leading-none">
        <span className="tracking-tighter">{rank}</span>
        <span className="text-[0.78em]">{meta.symbol}</span>
      </div>
      <div className="self-center text-[1.35em] leading-none opacity-90">
        {meta.symbol}
      </div>
      <div className="flex flex-col items-end leading-none rotate-180">
        <span className="tracking-tighter">{rank}</span>
      </div>
    </div>
  );
}
