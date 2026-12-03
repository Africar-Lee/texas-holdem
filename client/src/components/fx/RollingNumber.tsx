import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "./timeline";

/**
 * A number that counts to its new value instead of jumping. `delayMs` is read when the value
 * changes, so a winner's stack can wait for the chips to land before counting up.
 */
export function RollingNumber({
  value,
  delayMs = 0,
  durationMs = 450,
  className,
}: {
  value: number;
  delayMs?: number;
  durationMs?: number;
  className?: string;
}) {
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);

  useEffect(() => {
    const from = shownRef.current;
    if (from === value) return;
    if (prefersReducedMotion() || document.hidden) {
      shownRef.current = value;
      setShown(value);
      return;
    }
    let raf = 0;
    let start = 0;
    const step = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / durationMs);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = Math.round(from + (value - from) * eased);
      shownRef.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    const timer = window.setTimeout(() => {
      raf = requestAnimationFrame(step);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
    // delayMs/durationMs are sampled at the moment the value changes, on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return <span className={className}>{shown}</span>;
}
