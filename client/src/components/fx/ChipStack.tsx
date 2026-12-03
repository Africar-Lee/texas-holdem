/** Chip colour by size relative to the big blind, like casino denominations. */
function chipColor(amount: number, bigBlind: number): string {
  const bb = amount / Math.max(1, bigBlind);
  if (bb < 2) return "#0ea5e9"; // blue
  if (bb < 10) return "#16a34a"; // green
  if (bb < 40) return "#dc2626"; // red
  if (bb < 150) return "#7c3aed"; // purple
  return "#1f2937"; // black
}

function chipCount(amount: number, bigBlind: number): number {
  const bb = amount / Math.max(1, bigBlind);
  return bb < 2 ? 1 : bb < 10 ? 2 : bb < 40 ? 3 : 4;
}

/** A small stack of chips with the amount next to it. */
export function ChipStack({
  amount,
  bigBlind,
  showAmount = true,
}: {
  amount: number;
  bigBlind: number;
  showAmount?: boolean;
}) {
  const n = chipCount(amount, bigBlind);
  const top = chipColor(amount, bigBlind);
  const palette = ["#f59e0b", "#0ea5e9", "#16a34a", top];
  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      <span className="relative inline-block" style={{ width: 16, height: 16 + (n - 1) * 3 }}>
        {Array.from({ length: n }, (_, i) => (
          <span
            key={i}
            className="poker-chip absolute left-0"
            style={{
              bottom: i * 3,
              ["--chip" as string]: i === n - 1 ? top : palette[i % palette.length],
            }}
          />
        ))}
      </span>
      {showAmount && (
        <span className="rounded-full bg-slate-950/85 px-1.5 py-px font-mono text-[11px] sm:text-xs font-bold text-amber-200 shadow">
          {amount}
        </span>
      )}
    </div>
  );
}
