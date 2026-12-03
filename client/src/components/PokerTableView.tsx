import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Bot,
  Check,
  Coins,
  Copy,
  Ellipsis,
  History,
  LogOut,
  Palette,
  Pause,
  Play,
  Plus,
  Minus,
  RotateCcw,
  ScrollText,
  Settings,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  ActionType,
  BasicAck,
  PreAction,
  RoomConfig,
  RoomLedgerView,
  RoomStateView,
} from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";
import { chipUnitFor, raiseGrid } from "./betSizing";
import { SeatBadge, type SeatMotion } from "./SeatBadge";
import { Enter } from "./fx/Enter";
import { RollingNumber } from "./fx/RollingNumber";
import {
  TableFx,
  type Point,
  type SeatGeometry,
  type TableGeometry,
} from "./fx/TableFx";
import { FX, computeTransition, dealOrder } from "./fx/timeline";
import { LedgerModal } from "./LedgerModal";
import { SettingsModal } from "./SettingsModal";
import { sfx } from "../utils/sound";
import { buzz, useTurnAlert, useWakeLock } from "../utils/attention";
import { SoundButton, VolumeSlider, useSoundSettings } from "./SoundControl";
import { chipIntensity, useTableSounds } from "./fx/useTableSounds";
import { serverNow } from "../net";

interface PokerTableViewProps {
  state: RoomStateView;
  socketConnected: boolean;
  /** Pings are failing although the socket still looks connected. */
  netDegraded: boolean;
  rttMs: number | null;
  onStartGame: (afterHand: number) => void;
  onRestartGame: () => void;
  onSetPaused: (paused: boolean) => void;
  onAction: (
    type: ActionType,
    amount: number | undefined,
    turnSeq: number,
  ) => Promise<BasicAck | null>;
  onPreAction: (preAction: PreAction | null) => Promise<BasicAck | null>;
  onRebuy: (amount?: number) => void;
  onAddBots: (count: number) => void;
  onRemoveBots: () => void;
  onUpdateConfig: (
    patch: Partial<Omit<RoomConfig, "hasPassword">> & {
      password?: string | null;
    },
  ) => void;
  onKick: (playerId: string) => void;
  onLeave: () => void;
  onFetchLedger: () => Promise<RoomLedgerView | null>;
}

// Hand-tuned ergonomic seat coordinates [xPct, yPct] for 2..9 players
// Index 0 is always the local player anchored at bottom-center; subsequent seats proceed clockwise.
const SEAT_LAYOUTS: Record<number, Array<[number, number]>> = {
  2: [
    [50, 88],
    [50, 11],
  ],
  3: [
    [50, 88],
    [16, 28],
    [84, 28],
  ],
  4: [
    [50, 88],
    [12, 50],
    [50, 11],
    [88, 50],
  ],
  5: [
    [50, 88],
    [13, 64],
    [24, 16],
    [76, 16],
    [87, 64],
  ],
  6: [
    [50, 88],
    [12, 68],
    [12, 29],
    [50, 11],
    [88, 29],
    [88, 68],
  ],
  7: [
    [50, 88],
    [15, 73],
    [10, 39],
    [29, 12],
    [71, 12],
    [90, 39],
    [85, 73],
  ],
  8: [
    [50, 88],
    [16, 76],
    [9, 47],
    [19, 17],
    [50, 10],
    [81, 17],
    [91, 47],
    [84, 76],
  ],
  9: [
    [50, 88],
    [18, 78],
    [9, 53],
    [14, 23],
    [36, 10],
    [64, 10],
    [86, 23],
    [91, 53],
    [82, 78],
  ],
};

const STREET_LABELS: Record<RoomStateView["street"], string> = {
  waiting: "等待开局",
  preflop: "翻前 (Pre-Flop)",
  flop: "翻牌圈 (Flop)",
  turn: "转牌圈 (Turn)",
  river: "河牌圈 (River)",
  showdown: "摊牌结算 (Showdown)",
};

const DECK_COLOR_KEY = "holdem_four_color_v1";

/**
 * Quick sizes. Pot fractions use standard pot-sized-raise maths. "N倍" raises to N times the
 * bet being faced: preflop that is N big blinds (an open), after an open it is the usual 3-bet
 * size; shown only when there is a bet to raise.
 */
type BetPreset =
  | { label: string; kind: "pot"; fraction: number }
  | { label: string; kind: "times"; times: number }
  | { label: string; kind: "allin" };

const BET_PRESETS: BetPreset[] = [
  { label: "1/4池", kind: "pot", fraction: 0.25 },
  { label: "1/3池", kind: "pot", fraction: 1 / 3 },
  { label: "1/2池", kind: "pot", fraction: 0.5 },
  { label: "3/4池", kind: "pot", fraction: 0.75 },
  { label: "满池", kind: "pot", fraction: 1 },
  { label: "2倍", kind: "times", times: 2 },
  { label: "3倍", kind: "times", times: 3 },
  { label: "All-in", kind: "allin" },
];

const PRE_ACTION_LABELS: Record<PreAction["kind"], string> = {
  check_fold: "过牌/弃牌",
  check: "过牌",
  call: "跟注",
  call_any: "跟任何注",
};

type Rect = { x: number; y: number; w: number; h: number };

/** Half the size of a bet on the table (chips + amount), plus a little air. */
const BET_HALF = { w: 28, h: 12 };

function betOverlaps(p: Point, r: Rect): boolean {
  return (
    p.x + BET_HALF.w > r.x &&
    p.x - BET_HALF.w < r.x + r.w &&
    p.y + BET_HALF.h > r.y &&
    p.y - BET_HALF.h < r.y + r.h
  );
}

/**
 * Where a seat's bet sits: just outside the seat block, on the way to the middle of the table.
 * If that lands on the board, the pot row or the host buttons (narrow screens), it moves to the
 * nearest spot that covers neither those nor any seat.
 */
function betSpot(
  seat: Rect,
  deck: Point,
  middle: Rect[],
  seats: Rect[],
  area: { w: number; h: number },
): Point {
  const center = { x: seat.x + seat.w / 2, y: seat.y + seat.h / 2 };
  const dx = deck.x - center.x;
  const dy = deck.y - center.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const exit = Math.min(
    Math.abs(ux) > 1e-6 ? seat.w / 2 / Math.abs(ux) : Infinity,
    Math.abs(uy) > 1e-6 ? seat.h / 2 / Math.abs(uy) : Infinity,
  );
  const along = Math.min(exit + 22, dist * 0.8);
  const spot = { x: center.x + ux * along, y: center.y + uy * along };
  if (!middle.some((r) => betOverlaps(spot, r))) return spot;
  const blocked = [...middle, ...seats];
  let best: Point | null = null;
  let bestD = Infinity;
  for (let gy = -120; gy <= 120; gy += 4) {
    for (let gx = -120; gx <= 120; gx += 4) {
      const d = gx * gx + gy * gy;
      if (d >= bestD) continue;
      const c = { x: spot.x + gx, y: spot.y + gy };
      if (
        c.x >= BET_HALF.w &&
        c.x <= area.w - BET_HALF.w &&
        c.y >= BET_HALF.h &&
        c.y <= area.h - BET_HALF.h &&
        !blocked.some((r) => betOverlaps(c, r))
      ) {
        best = c;
        bestD = d;
      }
    }
  }
  return best ?? spot;
}

/** Empty board slot, same box as a card of that size. */
const BOARD_SLOT = { sm: "w-12 h-17 sm:w-14 sm:h-20", md: "w-15 h-22 sm:w-20 sm:h-28" } as const;

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Shift (vertically) and, if needed, shrink the pot row + board so it covers no seat: on a
 * narrow phone the board fits in the gap between the upper and lower side seats. Prefers full
 * size and the smallest shift; if nothing is clear, the least overlap.
 */
function fitCenter(
  parts: Rect[],
  cx: number,
  cy: number,
  seats: Rect[],
): { s: number; dy: number } {
  const margin = 6;
  const dys = [0];
  for (let d = 6; d <= 96; d += 6) dys.push(-d, d);
  let best = { s: 1, dy: 0, o: Infinity };
  for (let k = 0; k <= 8; k++) {
    const s = 1 - k * 0.05;
    for (const dy of dys) {
      let o = 0;
      for (const p of parts) {
        const r = {
          x: cx + p.x * s - margin,
          y: cy + dy + p.y * s - margin,
          w: p.w * s + 2 * margin,
          h: p.h * s + 2 * margin,
        };
        for (const q of seats) o += overlapArea(r, q);
      }
      if (o === 0) return { s: Math.round(s * 100) / 100, dy };
      if (o < best.o) best = { s, dy, o };
    }
  }
  return { s: Math.round(best.s * 100) / 100, dy: best.dy };
}

/** Keyboard hint on a button, shown only where there is a mouse/trackpad. */
function Kbd({ k }: { k: string }) {
  return (
    <kbd className="ml-1.5 hidden rounded border border-current/35 px-1 py-px align-middle font-mono text-[10px] leading-none opacity-70 pointer-fine:inline-block">
      {k}
    </kbd>
  );
}

function sameGeometry(a: TableGeometry | null, b: TableGeometry): boolean {
  if (!a) return false;
  const r = (v: number) => Math.round(v);
  const pt = (p: Point, q: Point) => r(p.x) === r(q.x) && r(p.y) === r(q.y);
  const ka = Object.keys(a.seats);
  if (ka.length !== Object.keys(b.seats).length) return false;
  for (const k of ka) {
    const sa = a.seats[Number(k)];
    const sb = b.seats[Number(k)];
    if (
      !sb ||
      !pt(sa.center, sb.center) ||
      !pt(sa.bet, sb.bet) ||
      r(sa.width) !== r(sb.width) ||
      r(sa.height) !== r(sb.height)
    )
      return false;
  }
  return (
    r(a.width) === r(b.width) && r(a.height) === r(b.height) && pt(a.pot, b.pot) && pt(a.deck, b.deck)
  );
}

export function PokerTableView({
  state,
  socketConnected,
  netDegraded,
  rttMs,
  onStartGame,
  onRestartGame,
  onSetPaused,
  onAction,
  onPreAction,
  onRebuy,
  onAddBots,
  onRemoveBots,
  onUpdateConfig,
  onKick,
  onLeave,
  onFetchLedger,
}: PokerTableViewProps) {
  const me = state.players.find((p) => p.playerId === state.myPlayerId);
  const isHost = Boolean(me?.isHost);
  const avail = state.availableActions;

  const sound = useSoundSettings();
  const [fourColor, setFourColor] = useState(() => {
    try {
      const saved = localStorage.getItem(DECK_COLOR_KEY);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const [copied, setCopied] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const [ledgerData, setLedgerData] = useState<RoomLedgerView | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [nowMs, setNowMs] = useState(() => serverNow());
  const [raiseAmount, setRaiseAmount] = useState<number>(0);
  /** Quick size the player picked (highlighted while the amount still matches it). */
  const [presetPick, setPresetPick] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  /**
   * Action sent but not yet reflected by the server. On a ~400ms link this gives instant
   * feedback and blocks double clicks; it clears as soon as the table's turnSeq moves on.
   */
  const [pending, setPending] = useState<{
    label: string;
    turnSeq: number;
    type: ActionType;
  } | null>(
    null,
  );
  /** Optimistic pre-action selection while the request is in flight (undefined = use server's). */
  const [localPreAction, setLocalPreAction] = useState<PreAction | null | undefined>(
    undefined,
  );
  const preActionReqRef = useRef(0);

  const prevTurnRef = useRef<boolean>(false);
  /** When you last clicked an action (its sound already played; skip the echo from the log). */
  const localActionAt = useRef(0);

  useEffect(() => {
    if (pending && pending.turnSeq !== state.turnSeq) setPending(null);
  }, [state.turnSeq, pending]);

  // If the link drops with a request in flight we can't know whether it landed. Unlock right
  // away; a repeated click is safe because the server rejects a stale turnSeq.
  useEffect(() => {
    if (!socketConnected) setPending(null);
  }, [socketConnected]);

  // Sync default raise amount when available actions change
  useEffect(() => {
    if (avail && (avail.canBet || avail.canRaise)) {
      setRaiseAmount(avail.minBetOrRaiseTo);
      setPresetPick(null);
    }
  }, [avail?.minBetOrRaiseTo, avail?.canBet, avail?.canRaise, state.handNumber, state.street]);

  // Turn countdown tick — measured on the server's clock (synced via net:ping), so a wrong
  // device clock no longer shifts the countdown.
  useEffect(() => {
    if (!state.turnDeadline) return;
    setNowMs(serverNow());
    const id = setInterval(() => setNowMs(serverNow()), 200);
    return () => clearInterval(id);
  }, [state.turnDeadline]);

  // Your turn: a chime (also in the background), a buzz on phones, the tab title flashes
  // while you are away; and the screen stays on while you are seated.
  const isMyTurn = Boolean(avail) && !state.myPreAction;
  useEffect(() => {
    if (isMyTurn && !prevTurnRef.current) sfx.play("turn", { evenHidden: true });
    prevTurnRef.current = isMyTurn;
  }, [isMyTurn]);
  useTurnAlert(isMyTurn);
  useWakeLock(Boolean(me));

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
    const max = Math.max(2, Math.min(9, state.config.maxPlayers));
    const anchorSeat = me?.seatIndex ?? 0;
    const bySeat = new Map(state.players.map((p) => [p.seatIndex, p]));
    const preset = SEAT_LAYOUTS[max];

    const slots: Array<{
      seatIndex: number;
      player: (typeof state.players)[number] | undefined;
      xPct: number;
      yPct: number;
    }> = [];

    for (let offset = 0; offset < max; offset++) {
      const seatIndex = (anchorSeat + offset) % max;
      const [xPct, yPct] = preset?.[offset] ?? [50, 50];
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

  // ---- Table motion ----
  // The previous state actually shown, to tell what changed (bets swept, cards revealed...).
  const prevStateRef = useRef<RoomStateView | null>(null);
  const transition = useMemo(
    () => computeTransition(prevStateRef.current, state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state],
  );
  useLayoutEffect(() => {
    prevStateRef.current = state;
  }, [state]);
  // Nothing animates until the table has been laid out once: a page load or rejoin shows the
  // table as it is, and only later changes move.
  const hasRenderedRef = useRef(false);
  const animate = hasRenderedRef.current;
  useTableSounds({ state, transition, animate, localActionAt });

  // Positions of seats and pot inside the table area, for chips and cards that travel.
  const tableRef = useRef<HTMLDivElement>(null);
  const potRef = useRef<HTMLSpanElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const [centerFit, setCenterFit] = useState({ s: 1, dy: 0 });
  const seatEls = useRef(new Map<number, HTMLDivElement>());
  const [geom, setGeom] = useState<TableGeometry | null>(null);
  const [, setResizeTick] = useState(0);
  useEffect(() => {
    const el = tableRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const deck = { x: box.width / 2, y: box.height / 2 };
    const local = (r: DOMRect): Rect => ({
      x: r.left - box.left,
      y: r.top - box.top,
      w: r.width,
      h: r.height,
    });
    // Things in the middle of the felt that bets must not cover.
    const middle = [...el.querySelectorAll<HTMLElement>("[data-fx-avoid]")]
      .map((n) => local(n.getBoundingClientRect()))
      .filter((r) => r.w > 0 && r.h > 0);
    const seatRects = [...seatEls.current].map(
      ([seat, node]) => [seat, local(node.getBoundingClientRect())] as const,
    );
    const area = { w: box.width, h: box.height };

    // Fit the pot row + board between the seats. Natural (untransformed) layout is used, so
    // the current shift/scale never feeds back into the measurement.
    const c = centerRef.current;
    const felt = c?.offsetParent as HTMLElement | null;
    if (c && felt) {
      const fr = felt.getBoundingClientRect();
      const W = c.offsetWidth;
      const H = c.offsetHeight;
      const cx = fr.left - box.left + felt.clientLeft + c.offsetLeft + W / 2;
      const cy = fr.top - box.top + felt.clientTop + c.offsetTop + H / 2;
      const parts = [...c.querySelectorAll<HTMLElement>("[data-fit]")].map((n) => ({
        x: n.offsetLeft - W / 2,
        y: n.offsetTop - H / 2,
        w: n.offsetWidth,
        h: n.offsetHeight,
      }));
      const fit = fitCenter(parts, cx, cy, seatRects.map(([, r]) => r));
      if (fit.s !== centerFit.s || fit.dy !== centerFit.dy) setCenterFit(fit);
    }
    const seats: Record<number, SeatGeometry> = {};
    for (const [seat, r] of seatRects) {
      seats[seat] = {
        center: { x: r.x + r.w / 2, y: r.y + r.h / 2 },
        width: r.w,
        height: r.h,
        bet: betSpot(
          r,
          deck,
          middle,
          seatRects.map(([, q]) => q),
          area,
        ),
      };
    }
    let pot = { x: deck.x, y: box.height * 0.42 };
    if (potRef.current) {
      const r = potRef.current.getBoundingClientRect();
      pot = { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
    }
    const next: TableGeometry = { width: box.width, height: box.height, seats, pot, deck };
    setGeom((prev) => (sameGeometry(prev, next) ? prev : next));
  });
  useEffect(() => {
    if (geom) hasRenderedRef.current = true;
  });

  const order = useMemo(() => dealOrder(state), [state]);
  const motionFor = (seatIndex: number, playerId?: string): SeatMotion => {
    const g = geom?.seats[seatIndex];
    const n = order.length;
    const k = order.indexOf(seatIndex);
    const revealIdx = transition?.revealSeats.indexOf(seatIndex) ?? -1;
    const won = Boolean(playerId && winnerIdSet.has(playerId));
    return {
      animate,
      dealFrom: g && geom ? { x: geom.deck.x - g.center.x, y: geom.deck.y - g.center.y } : null,
      dealDelays: k >= 0 ? [k * FX.dealStagger, (n + k) * FX.dealStagger] : [0, 0],
      revealDelay: (transition?.revealDelay ?? 0) + Math.max(0, revealIdx) * FX.revealStagger,
      emphasisDelay: transition?.showdownNew ? transition.highlightAt : 0,
      chipsDelay:
        transition?.showdownNew && won ? transition.payoutAt + FX.payoutMs - 60 : 0,
    };
  };

  const narrowTable = (geom?.width ?? window.innerWidth) < 560;
  const boardSize = narrowTable ? "sm" : "md";
  const handInProgress =
    state.street === "preflop" ||
    state.street === "flop" ||
    state.street === "turn" ||
    state.street === "river";
  const seatHalfWidth = (seatIndex: number) =>
    Math.ceil((geom?.seats[seatIndex]?.width ?? 120) / 2) + 4;

  // At showdown, the main pot winner's five cards light up on the board.
  const boardBest = useMemo(() => {
    if (state.street !== "showdown") return undefined;
    const ids = state.showdownResults?.[0]?.winnerIds ?? [];
    for (const id of ids) {
      const best = state.players.find((p) => p.playerId === id)?.bestCards;
      if (best?.length) return best;
    }
    return undefined;
  }, [state.street, state.showdownResults, state.players]);
  const emphasisDelay = transition?.showdownNew ? transition.highlightAt : 0;
  const prevBoardCount = transition?.sameHand ? transition.prev.communityCards.length : 0;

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

  const toggleFourColor = () => {
    const next = !fourColor;
    setFourColor(next);
    try {
      localStorage.setItem(DECK_COLOR_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const handleRestartClick = () => {
    if (
      window.confirm(
        `确定要一键重开吗？全员筹码将重置为 ${state.config.startingChips}，并清空当前局记录重新开始。`,
      )
    ) {
      onRestartGame();
    }
  };

  // Bet amounts move in the smallest chip in play (5 at 5/10, 25 at 25/50...), like at a live
  // table; the minimum raise and all-in stay exact.
  const chipUnit = chipUnitFor(state.currentSmallBlind);
  const grid = raiseGrid(avail?.minBetOrRaiseTo ?? 0, avail?.maxBetOrRaiseTo ?? 0, chipUnit);
  /** What the bet button sends: a typed amount is used as is, within the legal range. */
  const raiseTo = avail
    ? Math.max(avail.minBetOrRaiseTo, Math.min(avail.maxBetOrRaiseTo, raiseAmount))
    : raiseAmount;
  const stepRaise = (dir: 1 | -1) => {
    let i = grid.indexOf(raiseTo);
    if (dir > 0 && grid.at(i) <= raiseTo) i += 1;
    if (dir < 0 && grid.at(i) >= raiseTo) i -= 1;
    setRaiseAmount(grid.at(Math.max(0, Math.min(grid.last, i))));
    setPresetPick(null);
  };

  /**
   * Bet/raise-to amount for a quick size. Pot fraction: that fraction of the pot after calling,
   * on top of the call. "N倍": N times the current bet. Rounded to the chip unit and kept in the
   * legal range, so a small size shows (and uses) the minimum raise.
   */
  const presetAmount = (preset: BetPreset): number => {
    if (!avail) return 0;
    if (preset.kind === "allin") return avail.maxBetOrRaiseTo;
    let target: number;
    if (preset.kind === "times") {
      target = state.currentHighestBet * preset.times;
    } else {
      const myCurrent = me?.currentBet ?? 0;
      const toCall = Math.max(0, state.currentHighestBet - myCurrent);
      const effectivePot = Math.max(state.totalPot, state.currentBigBlind) + toCall;
      target =
        state.currentHighestBet === 0
          ? Math.round(effectivePot * preset.fraction)
          : state.currentHighestBet + Math.round(effectivePot * preset.fraction);
    }
    return grid.snap(target);
  };
  // Multiples only make sense against a bet (always true preflop: the big blind).
  const presets = BET_PRESETS.filter(
    (pr) => pr.kind !== "times" || state.currentHighestBet > 0,
  );

  const describeAction = (type: ActionType, amount?: number): string => {
    switch (type) {
      case "fold":
        return "弃牌";
      case "check":
        return "过牌";
      case "call":
        return avail?.isAllInCall
          ? `跟注 All-in ${avail.callAmount}`
          : `跟注 ${avail?.callAmount ?? ""}`;
      case "bet":
      case "raise":
        if (avail && amount !== undefined && amount >= avail.maxBetOrRaiseTo) {
          return `All-in ${amount}`;
        }
        return type === "bet" ? `下注 ${amount}` : `加注至 ${amount}`;
    }
  };

  const handleActionClick = (type: ActionType, amount?: number) => {
    if (pending || !socketConnected) return;
    // Sound right away: the server's answer is a round trip (~400ms) later.
    localActionAt.current = performance.now();
    const allIn =
      (type === "call" && avail?.isAllInCall) ||
      ((type === "bet" || type === "raise") &&
        avail !== undefined &&
        amount !== undefined &&
        amount >= avail.maxBetOrRaiseTo);
    if (type === "fold") sfx.play("fold");
    else if (type === "check") sfx.play("check");
    else if (allIn) sfx.play("allin");
    else
      sfx.play("chips", {
        intensity: chipIntensity(
          type === "call" ? (avail?.callAmount ?? 0) : (amount ?? 0),
          state.currentBigBlind,
        ),
      });

    const seq = state.turnSeq;
    setPending({ label: describeAction(type, amount), turnSeq: seq, type });
    void onAction(type, amount, seq).then((res) => {
      // On success the pending marker clears when the new turnSeq arrives (the server sends the
      // state before the ack). On failure, give the buttons back.
      if (!res?.ok) {
        setPending((p) => (p && p.turnSeq === seq ? null : p));
      }
    });
  };

  const canModifyBetweenHands =
    state.street === "waiting" || state.street === "showdown";

  // ---- Pre-actions (预选操作): chosen while waiting, executed by the server on your turn ----
  const myToCall = me
    ? Math.min(me.chips, Math.max(0, state.currentHighestBet - me.currentBet))
    : 0;
  const canPreAct = Boolean(
    me &&
      me.status === "playing" &&
      !canModifyBetweenHands &&
      state.activeSeat !== null &&
      state.activeSeat !== me.seatIndex,
  );
  const shownPreAction =
    localPreAction !== undefined ? localPreAction : (state.myPreAction ?? null);

  const isSamePreAction = (a: PreAction | null, b: PreAction) =>
    Boolean(a && a.kind === b.kind && (b.kind !== "call" || a.amount === b.amount));

  const togglePreAction = (pre: PreAction) => {
    const next = isSamePreAction(shownPreAction, pre) ? null : pre;
    const reqId = ++preActionReqRef.current;
    setLocalPreAction(next);
    void onPreAction(next).then(() => {
      // The server pushes our updated view before acking; drop the optimistic value only if no
      // newer toggle is in flight.
      if (preActionReqRef.current === reqId) setLocalPreAction(undefined);
    });
  };

  // A new street or hand invalidates pre-actions server-side; forget any optimistic value.
  useEffect(() => {
    setLocalPreAction(undefined);
  }, [state.street, state.handNumber]);

  const actionsLocked = Boolean(pending) || !socketConnected;
  /** It's our turn and the server is about to run our pre-action: keep showing the pre-action row. */
  const preActionExecuting = Boolean(avail && state.myPreAction);
  const showSizing = Boolean(avail && !preActionExecuting && (avail.canBet || avail.canRaise));
  const resultLines = state.showdownResults?.map((res, idx) => {
    const names = res.winnerIds
      .map((id) => state.players.find((p) => p.playerId === id)?.nickname ?? id)
      .join("、");
    return (
      <div key={`res-${idx}`}>
        {state.showdownResults!.length > 1 ? (idx === 0 ? "主池：" : `边池${idx}：`) : "本局获胜："}
        <span className="font-bold text-amber-300">{names}</span> (+{res.potAmount})
        {res.winningHandName ? ` · ${res.winningHandName}` : ""}
      </div>
    );
  });

  const statusText = preActionExecuting
    ? "轮到你了，正在执行预选操作…"
    : avail
      ? `轮到你行动${remainSec !== null ? ` · 剩 ${remainSec}s` : ""}`
      : state.street === "waiting"
        ? "等待牌局开始…"
        : state.street === "showdown"
          ? state.phase === "paused"
            ? "已暂停自动开局，等待房主点击下一局"
            : "本局结束，即将自动开始下一局…"
          : state.activeSeat !== null
            ? `等待 ${
                state.players.find((p) => p.seatIndex === state.activeSeat)?.nickname ?? "玩家"
              } 行动${remainSec !== null ? ` (${remainSec}s)` : ""}…`
            : me && me.status === "folded"
              ? "你已弃牌，等待本局结束…"
              : "正在亮出公共牌…";

  // Last seconds of your turn: a tick per second, sharper (and a buzz) for the final three.
  const lastTickRef = useRef<number | null>(null);
  useEffect(() => {
    if (!avail || pending || state.myPreAction || remainSec === null || remainSec > 5 || remainSec <= 0) {
      lastTickRef.current = null;
      return;
    }
    if (lastTickRef.current === remainSec) return;
    lastTickRef.current = remainSec;
    sfx.play(remainSec <= 3 ? "tickUrgent" : "tick", { evenHidden: true });
    if (remainSec <= 3) buzz(35);
  }, [remainSec, avail, pending, state.myPreAction]);

  // Keyboard: F fold, C check/call, R bet/raise, 1–8 quick sizes, ↑/↓ adjust the amount.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const typing =
        (tag === "INPUT" && (el as HTMLInputElement).type !== "range") ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean(el?.isContentEditable);
      if (typing || showSettings || showLedger) return;
      if (!avail || preActionExecuting || actionsLocked) return;
      const key = e.key.toLowerCase();
      const canSize = avail.canBet || avail.canRaise;
      if (key === "f") {
        e.preventDefault();
        handleActionClick("fold");
      } else if (key === "c") {
        e.preventDefault();
        if (avail.canCheck) handleActionClick("check");
        else if (avail.canCall) handleActionClick("call");
      } else if ((key === "r" || key === "b") && canSize) {
        e.preventDefault();
        handleActionClick(avail.canBet ? "bet" : "raise", raiseTo);
      } else if (/^[1-8]$/.test(key) && canSize) {
        const preset = presets[Number(key) - 1];
        if (!preset) return;
        e.preventDefault();
        setRaiseAmount(presetAmount(preset));
        setPresetPick(preset.label);
      } else if ((key === "arrowup" || key === "arrowdown") && canSize && tag !== "INPUT") {
        e.preventDefault();
        stepRaise(key === "arrowup" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Highlight on the button whose request is in flight. */
  const pendingRing = (...types: ActionType[]) =>
    pending && types.includes(pending.type)
      ? " !opacity-100 ring-2 ring-white/80 animate-pulse"
      : "";
  const emptySeatCount = Math.max(0, state.config.maxPlayers - state.players.length);
  const hasBots = state.players.some((p) => p.isBot);
  const canRebuyNow =
    state.config.allowRebuy &&
    me &&
    (canModifyBetweenHands ||
      (me.status !== "playing" && me.status !== "allin"));

  return (
    <div className="grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] bg-slate-950 text-slate-100 select-none dock:grid-cols-[minmax(0,1fr)_auto] dock:grid-rows-[auto_minmax(0,1fr)]">
      {/* Top Bar */}
      <header className="relative z-30 col-span-full flex items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/95 px-3 py-2 sm:py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-800 px-2.5 py-1.5 text-sm sm:px-3 sm:text-base font-mono font-bold text-emerald-300">
            <span>
              <span className="hidden sm:inline">房号 </span>
              {state.roomCode}
            </span>
            <button
              type="button"
              onClick={handleCopyInvite}
              title="复制邀请链接"
              className="rounded p-0.5 text-slate-400 hover:text-white"
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 text-xs sm:text-sm text-slate-200">
            <span className="shrink-0 rounded-lg bg-slate-800 px-2 sm:px-2.5 py-1 font-medium">
              <span className="hidden sm:inline">盲注 </span>
              {state.currentSmallBlind}/{state.currentBigBlind}
            </span>
            {state.config.enableBlindEscalation && (
              <span className="rounded-lg bg-amber-500/20 px-2 py-1 text-xs font-bold text-amber-300">
                Lv.{state.blindLevel}
              </span>
            )}
            {state.handNumber > 0 && (
              <span
                key={`hand-no-${state.handNumber}`}
                className="text-slate-400 font-medium animate-deal"
              >
                <span className="sm:hidden">#{state.handNumber}</span>
                <span className="hidden sm:inline">第 {state.handNumber} 局</span>
              </span>
            )}
            {!socketConnected ? (
              <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 border border-rose-500/40 px-2 py-1 text-xs font-semibold text-rose-200 animate-pulse">
                <WifiOff className="h-3.5 w-3.5" />
                重连中...
              </span>
            ) : rttMs !== null ? (
              <span
                title="当前到服务器往返延迟 (RTT)"
                className={`inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs font-mono ${
                  rttMs < 120
                    ? "text-emerald-300"
                    : rttMs < 280
                      ? "text-amber-300"
                      : "text-rose-300"
                }`}
              >
                <Wifi className="h-3.5 w-3.5" />
                {rttMs}ms
              </span>
            ) : null}
          </div>
        </div>

        {/* Wide screens: all buttons, on one row (the header never wraps: it would push the table) */}
        <div className="hidden shrink-0 items-center gap-2 xl:flex short:hidden">
          {canRebuyNow && (
            <button
              type="button"
              onClick={() => onRebuy(state.config.startingChips)}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-500/20 border border-amber-500/45 px-3 py-1.5 text-xs sm:text-sm font-semibold text-amber-200 hover:bg-amber-500/30"
            >
              <Plus className="h-4 w-4" />
              补码 +{state.config.startingChips}
            </button>
          )}

          {isHost && emptySeatCount > 0 && (
            <>
              <button
                type="button"
                onClick={() => onAddBots(1)}
                title="添加 1 个陪练 Bot"
                className="inline-flex items-center gap-1 rounded-xl bg-cyan-500/20 border border-cyan-400/40 px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-cyan-200 hover:bg-cyan-500/30"
              >
                <Bot className="h-4 w-4" />
                <span>+Bot</span>
              </button>
              {emptySeatCount > 1 && (
                <button
                  type="button"
                  onClick={() => onAddBots(emptySeatCount)}
                  title="用 Bot 填满所有空位"
                  className="inline-flex items-center gap-1 rounded-xl bg-cyan-600/30 border border-cyan-400/45 px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-cyan-100 hover:bg-cyan-600/45"
                >
                  <span>填满({emptySeatCount})</span>
                </button>
              )}
            </>
          )}

          {isHost && hasBots && canModifyBetweenHands && (
            <button
              type="button"
              onClick={onRemoveBots}
              title="清空全部 Bot"
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-xs sm:text-sm font-medium text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden 2xl:inline">清空Bot</span>
            </button>
          )}

          {isHost && state.handNumber > 0 && (
            <button
              type="button"
              onClick={handleRestartClick}
              title="重置全员筹码并重新开始"
              className="inline-flex items-center gap-1 rounded-xl bg-rose-500/20 border border-rose-500/40 px-3 py-1.5 text-xs sm:text-sm font-semibold text-rose-200 hover:bg-rose-500/30"
            >
              <RotateCcw className="h-4 w-4" />
              <span>一键重开</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleFourColor}
            title="切换四色牌 / 经典双色牌"
            className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-medium transition ${
              fourColor
                ? "bg-indigo-600/30 border border-indigo-400/40 text-indigo-200 hover:bg-indigo-600/40"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            <Palette className="h-4 w-4" />
            <span className="hidden 2xl:inline">
              {fourColor ? "四色牌" : "双色牌"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleOpenLedger}
            className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            <History className="h-4 w-4 text-emerald-400" />
            <span className="hidden 2xl:inline">战绩流水</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-medium transition ${
              showLogs
                ? "bg-emerald-600 text-white"
                : "bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            <ScrollText className="h-4 w-4" />
            <span className="hidden 2xl:inline">日志</span>
          </button>

          {isHost && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-200 hover:bg-slate-700"
            >
              <Settings className="h-4 w-4" />
              <span className="hidden 2xl:inline">设置</span>
            </button>
          )}

          <SoundButton s={sound} />

          <button
            type="button"
            onClick={onLeave}
            title="离开房间"
            className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs sm:text-sm font-medium text-rose-300 hover:bg-rose-500/20"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">离开</span>
          </button>
        </div>

        {/* Narrower screens: one row; everything else lives in the menu */}
        <div className="flex shrink-0 items-center gap-1.5 xl:hidden short:flex">
          {canRebuyNow && (
            <button
              type="button"
              onClick={() => onRebuy(state.config.startingChips)}
              className="inline-flex items-center gap-0.5 rounded-xl border border-amber-500/45 bg-amber-500/20 px-2 py-1.5 text-xs font-semibold text-amber-200"
            >
              <Plus className="h-3.5 w-3.5" />
              补码
            </button>
          )}
          <button
            type="button"
            aria-label="更多操作"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className={`rounded-xl p-2 ${menuOpen ? "bg-slate-700 text-white" : "bg-slate-800 text-slate-200"}`}
          >
            <Ellipsis className="h-4 w-4" />
          </button>
        </div>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40 xl:hidden short:block" onClick={() => setMenuOpen(false)} />
            <div className="fx-fade-up absolute right-2 top-full z-50 mt-1.5 max-h-[80dvh] w-56 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl xl:hidden short:block">
              {[
                isHost && emptySeatCount > 0
                  ? { key: "bot", icon: Bot, label: "添加 1 个 Bot", run: () => onAddBots(1) }
                  : null,
                isHost && emptySeatCount > 1
                  ? {
                      key: "fill",
                      icon: Bot,
                      label: `用 Bot 填满（${emptySeatCount}）`,
                      run: () => onAddBots(emptySeatCount),
                    }
                  : null,
                isHost && hasBots && canModifyBetweenHands
                  ? { key: "clear", icon: Trash2, label: "清空 Bot", run: onRemoveBots }
                  : null,
                isHost && state.handNumber > 0
                  ? { key: "restart", icon: RotateCcw, label: "一键重开", run: handleRestartClick, danger: true }
                  : null,
                isHost && state.handNumber > 0
                  ? {
                      key: "pause",
                      icon: state.phase === "paused" ? Play : Pause,
                      label: state.phase === "paused" ? "恢复自动下一局" : "暂停自动开局",
                      run: () => onSetPaused(state.phase !== "paused"),
                    }
                  : null,
                isHost
                  ? { key: "settings", icon: Settings, label: "房间设置", run: () => setShowSettings(true) }
                  : null,
                {
                  key: "deck",
                  icon: Palette,
                  label: fourColor ? "改用双色牌" : "改用四色牌",
                  run: toggleFourColor,
                },
                { key: "ledger", icon: History, label: "战绩流水", run: handleOpenLedger },
                {
                  key: "logs",
                  icon: ScrollText,
                  label: showLogs ? "关闭牌局日志" : "牌局日志",
                  run: () => setShowLogs((v) => !v),
                },
                { key: "leave", icon: LogOut, label: "离开房间", run: onLeave, danger: true },
              ]
                .filter((x): x is NonNullable<typeof x> => Boolean(x))
                .map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void item.run();
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium hover:bg-slate-800 ${
                      "danger" in item && item.danger ? "text-rose-300" : "text-slate-200"
                    }`}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                ))}
              <div className="mt-1 border-t border-slate-800 px-1.5 pb-1 pt-2">
                <VolumeSlider s={sound} />
              </div>
            </div>
          </>
        )}
      </header>

      {/* Main Content */}
      <div className="relative col-start-1 row-start-2 flex min-h-0 min-w-0 overflow-hidden">
        {/* Table Area */}
        <main className="relative flex-1 min-w-0 flex items-center justify-center p-2 sm:p-4 md:p-5 overflow-hidden">
          {(!socketConnected || netDegraded) && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-3">
              {!socketConnected ? (
                <div className="flex items-center gap-2 rounded-full border border-rose-500/50 bg-rose-950/95 px-4 py-1.5 text-xs sm:text-sm font-semibold text-rose-100 shadow-xl">
                  <WifiOff className="h-4 w-4 shrink-0 animate-pulse" />
                  网络已断开，正在自动重连…（轮到你时倒计时仍在进行）
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-full border border-amber-500/50 bg-amber-950/95 px-4 py-1.5 text-xs sm:text-sm font-medium text-amber-100 shadow-xl">
                  <Wifi className="h-4 w-4 shrink-0 animate-pulse" />
                  网络不稳定，正在检测连接…
                </div>
              )}
            </div>
          )}
          <div
            ref={tableRef}
            className="relative w-full max-w-5xl h-full min-h-[440px] sm:min-h-[520px] max-h-[820px] short:min-h-0"
          >
            {/* Felt Oval */}
            <div className="poker-rail absolute inset-x-[7%] inset-y-[14%] rounded-[999px] p-3 sm:p-5">
              <div className="poker-felt relative h-full w-full rounded-[999px] border border-emerald-300/25 flex flex-col items-center justify-center px-6 lg:pb-14 text-center">
                {/* Pot row + board. Only these take space, and their size is fixed for the whole
                    hand; the column is shifted/scaled to clear the seats (see fitCenter). */}
                <div
                  ref={centerRef}
                  className="relative flex flex-col items-center"
                  style={{ transform: `translateY(${centerFit.dy}px) scale(${centerFit.s})` }}
                >
                {/* Street & Pot Header */}
                <div data-fx-avoid data-fit className="mb-2.5 flex flex-wrap items-center justify-center gap-2">
                  <span className="rounded-full bg-black/40 px-3.5 py-1 text-xs sm:text-sm font-semibold text-emerald-200">
                    {/* Phones: just "翻前"; the English name joins on wider screens */}
                    {STREET_LABELS[state.street].split(" (")[0]}
                    {STREET_LABELS[state.street].includes(" (") && (
                      <span className="hidden sm:inline">
                        {" ("}
                        {STREET_LABELS[state.street].split(" (")[1]}
                      </span>
                    )}
                  </span>
                  {state.totalPot > 0 && (
                    <span
                      ref={potRef}
                      style={
                        state.street === "showdown"
                          ? { transitionDelay: `${transition?.showdownNew ? transition.payoutAt + 200 : 0}ms` }
                          : undefined
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full bg-amber-500/25 border border-amber-400/50 px-4 py-1 text-sm sm:text-base font-mono font-extrabold text-amber-300 shadow transition-opacity duration-500 ${
                        state.street === "showdown" ? "opacity-40" : ""
                      }`}
                    >
                      <Coins className="h-4 w-4" />
                      总底池{" "}
                      <RollingNumber
                        key={state.handNumber}
                        value={state.totalPot}
                        durationMs={350}
                        className="tabular-nums"
                      />
                    </span>
                  )}
                  {/* Host: auto-next toggle. On phones it moves to the menu while a hand is on. */}
                  {isHost && state.handNumber > 0 && (!narrowTable || !handInProgress) && (
                    <button
                      type="button"
                      onClick={() => onSetPaused(state.phase !== "paused")}
                      className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs sm:text-sm font-medium transition ${
                        state.phase === "paused"
                          ? "border-amber-400/60 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30"
                          : "border-white/15 bg-black/40 text-slate-200 hover:bg-black/60"
                      }`}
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

                {/* Community cards: five fixed slots, filled from the left like a real board */}
                <div data-fx-avoid data-fit className="relative flex items-center justify-center gap-2 sm:gap-3">
                  {Array.from({ length: 5 }, (_, i) => {
                    const card = state.communityCards[i];
                    return card ? (
                      <Enter
                        key={`board-${state.handNumber}-${i}-${card}`}
                        fx={animate ? "fx-flip" : null}
                        style={{
                          animationDelay: `${
                            (transition?.boardDelay ?? 0) +
                            Math.max(0, i - prevBoardCount) * FX.boardStagger
                          }ms`,
                        }}
                      >
                        <PlayingCard
                          card={card}
                          size={boardSize}
                          fourColor={fourColor}
                          highlight={Boolean(boardBest?.includes(card))}
                          dimmed={Boolean(boardBest && !boardBest.includes(card))}
                          emphasisDelayMs={emphasisDelay}
                        />
                      </Enter>
                    ) : (
                      <div
                        key={`slot-${i}`}
                        className={`${BOARD_SLOT[boardSize]} rounded-xl border border-dashed border-emerald-100/15 ${
                          state.street === "waiting" ? "invisible" : ""
                        }`}
                      />
                    );
                  })}
                  {state.street === "waiting" && (
                    <div className="absolute inset-0 flex items-center justify-center px-2 text-center text-sm font-medium text-emerald-100/85 sm:text-base">
                      {state.players.length < 2
                        ? "等待更多好友加入（至少 2 人可开局）..."
                        : isHost
                          ? "全员就绪，点击“开始发牌”"
                          : "等待房主开始游戏..."}
                    </div>
                  )}
                </div>

                {/* Under the board, drawn over the felt (never pushes it): the result, or side pots */}
                <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-2.5 flex w-max max-w-[min(32rem,92vw)] -translate-x-1/2 flex-col items-center">
                  {state.street !== "showdown" && state.pots.length > 1 && (
                    <div className="flex flex-wrap justify-center gap-2">
                      {state.pots.map((pot, idx) => (
                        <span
                          key={`pot-${idx}`}
                          className="rounded-lg bg-black/55 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-200 sm:text-sm"
                        >
                          {idx === 0 ? "主池" : `边池${idx}`} {pot.amount}
                        </span>
                      ))}
                    </div>
                  )}
                {/* Showdown Summary Banner */}
                {state.street === "showdown" && state.showdownResults && (
                  <Enter
                    key={`result-${state.handNumber}`}
                    fx={animate ? "fx-fade-up" : null}
                    style={
                      {
                        "--delay": `${transition?.showdownNew ? (boardBest ? transition.highlightAt : transition.payoutAt) : 0}ms`,
                      } as CSSProperties
                    }
                    className="relative z-20 max-w-lg rounded-xl border border-emerald-400/50 bg-black/80 short:hidden px-4 py-2 text-xs sm:text-sm text-emerald-100 shadow-lg backdrop-blur-sm"
                  >
                    {resultLines}
                  </Enter>
                )}
                </div>
                </div>
              </div>
            </div>

            {/* Seated Players */}
            {seatSlots.map((slot) => (
              <div
                key={`seat-${slot.seatIndex}`}
                ref={(el) => {
                  if (el) seatEls.current.set(slot.seatIndex, el);
                  else seatEls.current.delete(slot.seatIndex);
                }}
                className={`absolute -translate-x-1/2 z-10 ${
                  slot.seatIndex === me?.seatIndex ? "" : "-translate-y-1/2"
                }`}
                style={{
                  // Keep side seats fully on screen on narrow phones.
                  left: `clamp(${seatHalfWidth(slot.seatIndex)}px, ${slot.xPct}%, calc(100% - ${seatHalfWidth(slot.seatIndex)}px))`,
                  // Your own seat sits on the bottom edge: it is the tallest block (big cards).
                  ...(slot.seatIndex === me?.seatIndex
                    ? { bottom: "0.5%" }
                    : { top: `${slot.yPct}%` }),
                }}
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
                  fourColor={fourColor}
                  compact={state.config.maxPlayers >= 7 || (narrowTable && state.config.maxPlayers >= 5)}
                  handNumber={state.handNumber}
                  motion={motionFor(slot.seatIndex, slot.player?.playerId)}
                  handHint={slot.seatIndex === me?.seatIndex ? state.handHint : undefined}
                  pendingLabel={
                    slot.player?.playerId === state.myPlayerId
                      ? pending?.label
                      : undefined
                  }
                  onKick={onKick}
                />
              </div>
            ))}

            <TableFx state={state} transition={transition} geom={geom} animate={animate} />
          </div>
        </main>

        {/* Action Log Side Panel / Mobile Overlay */}
        {showLogs && (
          <aside className="absolute right-0 top-0 bottom-0 z-40 w-80 max-w-[90vw] border-l border-slate-800 bg-slate-900/95 backdrop-blur-md flex flex-col shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 text-sm font-semibold text-slate-200">
              <span>牌局操作日志</span>
              <button
                type="button"
                onClick={() => setShowLogs(false)}
                className="rounded-lg px-2 py-0.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                关闭
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs sm:text-sm">
              {[...state.logs].reverse().map((log) => (
                <div
                  key={log.id}
                  className={`rounded-xl px-3 py-2 ${
                    log.kind === "win"
                      ? "bg-emerald-500/15 text-emerald-300 font-semibold"
                      : log.kind === "street"
                        ? "bg-slate-800/80 text-amber-300 font-semibold"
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

      {/* Action panel: a bar under the table (portrait) or a column beside it (wide screens,
          landscape phones). Its size never depends on the game state, so the table never moves:
          only what is inside the panel changes. */}
      <footer className="col-start-1 row-start-3 h-[172px] border-t border-slate-800/80 bg-slate-900/95 px-3 py-3 sm:px-6 dock:col-start-2 dock:row-start-2 dock:h-auto dock:w-72 dock:overflow-y-auto dock:border-l dock:border-t-0 dock:px-3.5 dock:py-3.5 xl:w-80">
        <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-2 dock:max-w-none dock:gap-2.5">
          {/* Status. In the bar it takes the sizing rows' place when there is nothing to size. */}
          <div
            className={`${showSizing ? "hidden dock:flex" : "flex"} min-h-0 flex-1 items-center justify-center rounded-xl px-2 text-center text-sm dock:flex-none dock:justify-start dock:bg-slate-800/50 dock:px-3 dock:py-2.5 dock:text-left ${
              isMyTurn ? "font-semibold text-amber-200" : "text-slate-400"
            }`}
          >
            <div className="min-w-0">
              {statusText}
              {/* Landscape phones: the result goes here instead of under the board */}
              {state.street === "showdown" && state.showdownResults && (
                <div className="mt-2 hidden space-y-0.5 text-xs leading-relaxed text-emerald-100 short:block">
                  {resultLines}
                </div>
              )}
            </div>
          </div>

          {showSizing && avail && (
            <div
              className={`flex h-[92px] shrink-0 flex-col gap-2 dock:mt-auto dock:h-auto ${
                actionsLocked ? "pointer-events-none opacity-50" : ""
              }`}
            >
              <div
                className={`grid h-11 ${
                  presets.length > 6 ? "grid-cols-8 gap-1" : "grid-cols-6 gap-1.5"
                } sm:gap-2 dock:h-auto dock:auto-rows-[2.75rem] dock:grid-cols-4 dock:gap-1.5`}
              >
                  {presets.map((preset, idx) => {
                    const amount = presetAmount(preset);
                    const isAllIn = preset.kind === "allin";
                    const isTimes = preset.kind === "times";
                    const selected = presetPick === preset.label && amount === raiseTo;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setRaiseAmount(amount);
                          setPresetPick(preset.label);
                        }}
                        aria-pressed={selected}
                        aria-label={`${preset.label} ${amount}`}
                        title={
                          isTimes
                            ? `加注至 ${amount}（当前注 ${state.currentHighestBet} 的 ${preset.times} 倍）`
                            : `${avail.canBet ? "下注" : "加注至"} ${amount}`
                        }
                        className={`relative flex h-full min-w-0 flex-col items-center justify-center rounded-xl border px-0.5 leading-tight transition sm:px-2 ${
                          selected
                            ? "border-amber-400 bg-amber-500/20 text-amber-100 shadow-[0_0_10px_rgba(251,191,36,0.35)]"
                            : isAllIn
                              ? "border-rose-500/45 bg-rose-600/25 text-rose-200 hover:bg-rose-600/40"
                              : isTimes
                                ? "border-sky-500/35 bg-sky-900/45 text-sky-100 hover:bg-sky-800/60"
                                : "border-transparent bg-slate-800 text-slate-200 hover:bg-slate-700"
                        }`}
                      >
                        <span className="pointer-events-none absolute right-1 top-0.5 hidden font-mono text-[9px] text-slate-500 pointer-fine:inline">
                          {idx + 1}
                        </span>
                        <span className="text-[11px] font-bold sm:text-sm">{preset.label}</span>
                        <span
                          className={`font-mono text-[10px] sm:text-xs ${
                            selected ? "text-amber-300" : "text-slate-400"
                          }`}
                        >
                          {amount}
                        </span>
                      </button>
                    );
                  })}
              </div>
              <div className="flex h-10 shrink-0 items-center gap-2">
                  {/* Slider stops: minimum raise, each chip unit, all-in */}
                  <input
                    type="range"
                    min={0}
                    max={grid.last}
                    step={1}
                    value={grid.indexOf(raiseTo)}
                    onChange={(e) => {
                      setRaiseAmount(grid.at(Number(e.target.value)));
                      setPresetPick(null);
                    }}
                    aria-label="下注金额"
                    aria-valuetext={String(raiseTo)}
                    className="h-2.5 min-w-0 flex-1 cursor-pointer accent-amber-400"
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => stepRaise(-1)}
                      disabled={raiseTo <= avail.minBetOrRaiseTo}
                      aria-label={`减少 ${chipUnit}`}
                      title={`减少 ${chipUnit}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={avail.minBetOrRaiseTo}
                      max={avail.maxBetOrRaiseTo}
                      value={raiseAmount}
                      onChange={(e) => {
                        const v = Math.floor(Number(e.target.value));
                        setRaiseAmount(Number.isNaN(v) ? avail.minBetOrRaiseTo : v);
                        setPresetPick(null);
                      }}
                      onBlur={() => setRaiseAmount(raiseTo)}
                      aria-label="下注金额（可直接输入）"
                      className="w-20 sm:w-24 rounded-xl border border-slate-700 bg-slate-800 px-2 py-1.5 text-center font-mono text-sm font-bold text-amber-300"
                    />
                    <button
                      type="button"
                      onClick={() => stepRaise(1)}
                      disabled={raiseTo >= avail.maxBetOrRaiseTo}
                      aria-label={`增加 ${chipUnit}`}
                      title={`增加 ${chipUnit}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
              </div>
            </div>
          )}
          {!showSizing && <div className="hidden dock:block dock:flex-1" />}

          {/* Buttons: your actions on your turn, pre-actions while you wait. Same place either way. */}
          <div className="grid h-12 shrink-0 grid-cols-3 gap-2 sm:gap-3 dock:h-auto dock:grid-cols-2 dock:gap-2">
            {isMyTurn && avail ? (
              <>
                <button
                  type="button"
                  disabled={actionsLocked}
                  onClick={() => handleActionClick("fold")}
                  className={`rounded-2xl border border-slate-700 bg-slate-800 text-sm font-bold text-rose-300 hover:bg-rose-950/60 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-base dock:h-12${pendingRing("fold")}`}
                >
                  {pending?.type === "fold"
                    ? "弃牌…"
                    : `弃牌${remainSec !== null ? ` (${remainSec}s)` : ""}`}
                  <Kbd k="F" />
                </button>
                {avail.canCheck ? (
                  <button
                    type="button"
                    disabled={actionsLocked}
                    onClick={() => handleActionClick("check")}
                    className={`rounded-2xl bg-sky-600 text-sm font-bold text-white hover:bg-sky-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-base dock:h-12${pendingRing("check")}`}
                  >
                    {pending?.type === "check" ? "过牌…" : "过牌"}
                    <Kbd k="C" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={actionsLocked}
                    onClick={() => handleActionClick("call")}
                    className={`rounded-2xl bg-emerald-600 px-1 text-sm font-bold text-white hover:bg-emerald-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-base dock:h-12${pendingRing("call")}`}
                  >
                    {avail.isAllInCall
                      ? `跟注 All-in (${avail.callAmount})`
                      : `跟注 ${avail.callAmount}`}
                    {pending?.type === "call" ? "…" : ""}
                    <Kbd k="C" />
                  </button>
                )}
                {avail.canBet || avail.canRaise ? (
                  <button
                    type="button"
                    disabled={actionsLocked}
                    onClick={() => handleActionClick(avail.canBet ? "bet" : "raise", raiseTo)}
                    className={`rounded-2xl bg-amber-500 px-1 text-sm font-extrabold text-slate-950 hover:bg-amber-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-base dock:col-span-2 dock:h-12${pendingRing("bet", "raise")}`}
                  >
                    {pending && (pending.type === "bet" || pending.type === "raise")
                      ? `${pending.label}…`
                      : raiseTo >= avail.maxBetOrRaiseTo
                        ? `All-in ${avail.maxBetOrRaiseTo}`
                        : avail.canBet
                          ? `下注 ${raiseTo}`
                          : `加注至 ${raiseTo}`}
                    <Kbd k="R" />
                  </button>
                ) : (
                  <div className="flex items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/60 text-sm text-slate-500 dock:col-span-2 dock:h-12">
                    不可加注
                  </div>
                )}
              </>
            ) : isHost && canModifyBetweenHands ? (
              <button
                type="button"
                disabled={
                  state.players.filter(
                    (p) => p.chips > 0 && p.status !== "sitting_out" && !p.leaving,
                  ).length < 2
                }
                onClick={() => onStartGame(state.handNumber)}
                className="col-span-3 inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-500 text-sm font-bold text-slate-950 shadow-lg hover:bg-amber-400 active:scale-[0.98] disabled:opacity-40 sm:text-base dock:col-span-2 dock:h-12"
              >
                <Play className="h-4 w-4 fill-current" />
                {state.handNumber === 0 ? "开始发牌" : "立即下一局"}
              </button>
            ) : canPreAct || preActionExecuting ? (
              (
                [
                  { kind: "check_fold" },
                  myToCall === 0 ? { kind: "check" } : { kind: "call", amount: myToCall },
                  { kind: "call_any" },
                ] as PreAction[]
              ).map((pre) => {
                const selected = isSamePreAction(
                  preActionExecuting ? (state.myPreAction ?? null) : shownPreAction,
                  pre,
                );
                return (
                  <button
                    key={pre.kind}
                    type="button"
                    disabled={!socketConnected || preActionExecuting}
                    onClick={() => togglePreAction(pre)}
                    title="预选操作：轮到你时由服务器立即执行，省去一次网络往返"
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-1.5 text-xs font-semibold transition disabled:opacity-50 sm:gap-2 sm:text-sm dock:h-11 ${
                      pre.kind === "call_any" ? "dock:col-span-2" : ""
                    } ${
                      selected
                        ? "border-sky-400 bg-sky-600/35 text-sky-100"
                        : "border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        selected ? "border-sky-300 bg-sky-400 text-slate-950" : "border-slate-500"
                      }`}
                    >
                      {selected && <Check className="h-3 w-3" />}
                    </span>
                    {PRE_ACTION_LABELS[pre.kind]}
                    {pre.kind === "call" ? ` ${pre.amount}` : ""}
                    {selected && preActionExecuting ? " · 执行中…" : ""}
                  </button>
                );
              })
            ) : null}
          </div>
        </div>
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
