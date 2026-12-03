import { useState, type CSSProperties, type ReactNode } from "react";

/**
 * Wraps an element that may play an entrance animation. Whether it animates (and with which
 * delay/offsets) is decided once, when it first mounts: later renders never restart it, and
 * things already on the table when the page loads or reconnects simply appear.
 */
export function Enter({
  fx,
  style,
  className = "",
  children,
}: {
  /** Animation class, or null/undefined for none. */
  fx?: string | null;
  style?: CSSProperties;
  className?: string;
  children: ReactNode;
}) {
  const [frozen] = useState(() => (fx ? { fx, style } : null));
  return (
    <div className={`${className} ${frozen?.fx ?? ""}`} style={frozen?.style}>
      {children}
    </div>
  );
}
