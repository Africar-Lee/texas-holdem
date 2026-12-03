import type { Card } from "@holdem/shared";

interface SuitStyle {
  hex: string;
  label: string;
}

/**
 * Balatro High Contrast 4-color palette:
 * Spades: deep indigo-slate, Hearts: vivid red, Diamonds: warm amber-orange, Clubs: vibrant blue
 */
const SUIT_PALETTE_BALATRO: Record<string, SuitStyle> = {
  s: { hex: "#2C2847", label: "♠" },
  h: { hex: "#F83B2F", label: "♥" },
  d: { hex: "#E29000", label: "♦" },
  c: { hex: "#008EE6", label: "♣" },
};

const SUIT_PALETTE_CLASSIC: Record<string, SuitStyle> = {
  s: { hex: "#18181B", label: "♠" },
  h: { hex: "#DC2626", label: "♥" },
  d: { hex: "#DC2626", label: "♦" },
  c: { hex: "#18181B", label: "♣" },
};

interface PlayingCardProps {
  card?: Card;
  faceDown?: boolean;
  size?: "xs" | "reveal" | "sm" | "md" | "lg";
  /** Part of the winning five: lifted with a gold ring. */
  highlight?: boolean;
  /** Not part of the winning five: pushed back. */
  dimmed?: boolean;
  /** Delay before highlight/dim take effect (so they land on cue at showdown). */
  emphasisDelayMs?: number;
  fourColor?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<PlayingCardProps["size"]>, string> = {
  xs: "w-9 h-13 sm:w-11 sm:h-15 short:w-7 short:h-10 text-xs rounded-md",
  /** Opponent's hand turned face up: stays compact on phones. */
  reveal: "w-9 h-13 sm:w-14 sm:h-20 short:w-9 short:h-13 text-xs sm:text-base short:text-xs rounded-md sm:rounded-lg short:rounded-md !p-1 sm:!p-2 short:!p-1",
  sm: "w-12 h-17 sm:w-14 sm:h-20 short:w-12 short:h-17 text-sm sm:text-base short:text-sm rounded-lg",
  md: "w-15 h-22 sm:w-20 sm:h-28 short:w-12 short:h-17 text-base sm:text-xl short:text-sm rounded-xl short:rounded-lg",
  lg: "w-18 h-26 sm:w-22 sm:h-31 short:w-12 short:h-17 text-lg sm:text-2xl short:text-sm rounded-xl short:rounded-lg",
};

function SuitSvg({
  suit,
  color,
  className,
  ornateAce = false,
}: {
  suit: string;
  color: string;
  className?: string;
  ornateAce?: boolean;
}) {
  if (suit === "s") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill={color}>
        {ornateAce && (
          <circle
            cx="32"
            cy="32"
            r="29"
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeDasharray="3 3"
            opacity="0.35"
          />
        )}
        <path d="M32 6C21 18 10 27 10 38c0 7.5 5.8 13 12.8 13 3.8 0 6.8-1.8 8.4-4.4-.5 5.5-2.6 9.5-7.2 11.4h16c-4.6-1.9-6.7-5.9-7.2-11.4 1.6 2.6 4.6 4.4 8.4 4.4C48.2 51 54 45.5 54 38 54 27 43 18 32 6z" />
        {ornateAce && (
          <path
            d="M32 19c-4.5 6-9 10.5-9 15.5 0 3 2.2 5.2 5 5.2 1.8 0 3.2-.9 4-2.2.8 1.3 2.2 2.2 4 2.2 2.8 0 5-2.2 5-5.2 0-5-4.5-9.5-9-15.5z"
            fill="#ffffff"
            opacity="0.22"
          />
        )}
      </svg>
    );
  }
  if (suit === "h") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill={color}>
        {ornateAce && (
          <circle
            cx="32"
            cy="32"
            r="29"
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeDasharray="3 3"
            opacity="0.35"
          />
        )}
        <path d="M32 55C32 55 9 40 9 23c0-8.3 6.5-14 13.8-14 4.4 0 8 2.3 9.2 5.8C33.2 11.3 36.8 9 41.2 9 48.5 9 55 14.7 55 23c0 17-23 32-23 32z" />
        {ornateAce && (
          <path
            d="M23 16c-4.2 0-7.5 3.3-7.5 7.5 0 4.8 3.8 10 10 15.6"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.5"
            strokeLinecap="round"
            opacity="0.35"
          />
        )}
      </svg>
    );
  }
  if (suit === "d") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill={color}>
        {ornateAce && (
          <circle
            cx="32"
            cy="32"
            r="29"
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeDasharray="3 3"
            opacity="0.35"
          />
        )}
        <path d="M32 6L55 32 32 58 9 32 32 6z" />
        {ornateAce && (
          <path
            d="M32 17L44 32 32 47 20 32 32 17z"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2"
            opacity="0.35"
          />
        )}
      </svg>
    );
  }
  // Clubs
  return (
    <svg viewBox="0 0 64 64" className={className} fill={color}>
      {ornateAce && (
        <circle
          cx="32"
          cy="32"
          r="29"
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeDasharray="3 3"
          opacity="0.35"
        />
      )}
      <circle cx="32" cy="19" r="11.5" />
      <circle cx="19.5" cy="36" r="11.5" />
      <circle cx="44.5" cy="36" r="11.5" />
      <path d="M27.5 36h9l4 21h-17l4-21z" />
      {ornateAce && (
        <circle cx="32" cy="31" r="4.5" fill="#ffffff" opacity="0.25" />
      )}
    </svg>
  );
}

export function PlayingCard({
  card,
  faceDown = false,
  size = "md",
  highlight = false,
  dimmed = false,
  emphasisDelayMs = 0,
  fourColor = true,
}: PlayingCardProps) {
  const sizeCls = SIZE_CLASSES[size];

  if (faceDown || !card) {
    return (
      <div
        className={`${sizeCls} relative select-none border-2 border-indigo-300/60 bg-gradient-to-br from-indigo-700 via-blue-900 to-slate-950 shadow-lg flex items-center justify-center overflow-hidden`}
      >
        <div className="w-[78%] h-[80%] rounded border border-amber-300/40 bg-[radial-gradient(#a5b4fc_1.2px,transparent_1.2px)] [background-size:6px_6px] opacity-90" />
      </div>
    );
  }

  const rank = card[0] === "T" ? "10" : card[0];
  const suit = card[1];
  const isAce = rank === "A";
  const palette = fourColor ? SUIT_PALETTE_BALATRO : SUIT_PALETTE_CLASSIC;
  const meta = palette[suit] ?? palette.s;

  return (
    <div
      style={{ color: meta.hex, transitionDelay: `${emphasisDelayMs}ms` }}
      className={`${sizeCls} bg-white relative select-none border-2 transition-[translate,opacity,filter,box-shadow,border-color] duration-300 ${
        highlight
          ? "border-amber-400 ring-3 ring-amber-400/80 -translate-y-1.5 shadow-[0_0_18px_rgba(251,191,36,0.55)]"
          : isAce
            ? "border-slate-300 shadow-2xl"
            : "border-slate-200 shadow-xl"
      } ${dimmed ? "opacity-45 brightness-75 saturate-50" : ""} flex flex-col justify-between p-2 font-black leading-none overflow-hidden`}
    >
      {/* Subtle decorative inner frame for Aces */}
      {isAce && (
        <div
          style={{ borderColor: meta.hex }}
          className="pointer-events-none absolute inset-[3px] rounded-[inherit] border opacity-20"
        />
      )}

      {/* Top-left rank only */}
      <div className="self-start leading-[0.82] tracking-tighter z-10">
        {rank}
      </div>

      {/* Center suit icon (enlarged ornate emblem for Ace) */}
      <div className="self-center flex items-center justify-center z-10">
        <SuitSvg
          suit={suit}
          color={meta.hex}
          ornateAce={isAce}
          className={
            isAce
              ? "w-[2em] h-[2em] drop-shadow-xs"
              : "w-[1.5em] h-[1.5em]"
          }
        />
      </div>

      {/* Bottom-right rotated rank only */}
      <div className="self-end rotate-180 leading-[0.82] tracking-tighter z-10">
        {rank}
      </div>
    </div>
  );
}
