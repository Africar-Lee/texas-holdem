import { promises as fs } from "node:fs";
import path from "node:path";
import type {
  LedgerDelta,
  LedgerEntry,
  PlayerLedgerSummary,
  RoomLedgerView,
} from "@holdem/shared";
import type { InternalPlayer } from "../engine/PokerTable.js";

const MAX_ENTRIES_PER_ROOM = 200;

export class RoomLedgerStore {
  private readonly dir: string;
  private cache: Map<string, LedgerEntry[]> = new Map();
  private writeQueue: Map<string, Promise<void>> = new Map();

  constructor(dataDir?: string) {
    this.dir = path.resolve(
      dataDir ?? process.env.DATA_DIR ?? path.join(process.cwd(), "data"),
    );
  }

  public async init(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  private filePath(roomCode: string): string {
    const safe = roomCode.replace(/[^A-Za-z0-9_-]/g, "");
    return path.join(this.dir, `ledger-${safe}.json`);
  }

  public async loadRoom(roomCode: string): Promise<LedgerEntry[]> {
    const cached = this.cache.get(roomCode);
    if (cached) return cached;

    try {
      const raw = await fs.readFile(this.filePath(roomCode), "utf8");
      const parsed = JSON.parse(raw) as LedgerEntry[];
      if (Array.isArray(parsed)) {
        this.cache.set(roomCode, parsed);
        return parsed;
      }
    } catch {
      // File doesn't exist yet
    }
    const empty: LedgerEntry[] = [];
    this.cache.set(roomCode, empty);
    return empty;
  }

  public appendEntry(
    roomCode: string,
    entry: Omit<LedgerEntry, "id" | "timestamp">,
  ): LedgerEntry {
    const list = this.cache.get(roomCode) ?? [];
    const full: LedgerEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
    };
    list.push(full);
    if (list.length > MAX_ENTRIES_PER_ROOM) {
      list.splice(0, list.length - MAX_ENTRIES_PER_ROOM);
    }
    this.cache.set(roomCode, list);
    this.scheduleFlush(roomCode, list);
    return full;
  }

  public recordBuyIn(
    roomCode: string,
    playerId: string,
    nickname: string,
    amount: number,
    type: "buyin" | "rebuy",
    chipsAfter: number,
  ): void {
    const delta: LedgerDelta = {
      playerId,
      nickname,
      delta: amount,
      chipsAfter,
    };
    this.appendEntry(roomCode, {
      type,
      summary:
        type === "buyin"
          ? `${nickname} 初始带入 ${amount}`
          : `${nickname} 中途补码 +${amount}`,
      deltas: [delta],
    });
  }

  public resetRoom(roomCode: string, players: InternalPlayer[]): void {
    const fresh: LedgerEntry[] = players.map((p, idx) => ({
      id: `${Date.now()}-reset-${idx}`,
      timestamp: Date.now(),
      type: "buyin",
      summary: `重开带入：${p.nickname} ${p.chips}`,
      deltas: [
        {
          playerId: p.playerId,
          nickname: p.nickname,
          delta: p.chips,
          chipsAfter: p.chips,
        },
      ],
    }));
    this.cache.set(roomCode, fresh);
    this.scheduleFlush(roomCode, fresh);
  }

  public buildView(
    roomCode: string,
    players: InternalPlayer[],
  ): RoomLedgerView {
    const entries = [...(this.cache.get(roomCode) ?? [])].reverse();
    const summary: PlayerLedgerSummary[] = players
      .map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        totalBuyIn: p.totalBuyIn,
        currentChips: p.chips,
        netProfit: p.chips - p.totalBuyIn,
        handsPlayed: p.handsPlayed,
        handsWon: p.handsWon,
      }))
      .sort((a, b) => b.netProfit - a.netProfit);

    return {
      roomCode,
      entries,
      summary,
    };
  }

  public async flushAll(): Promise<void> {
    await Promise.allSettled(this.writeQueue.values());
  }

  private scheduleFlush(roomCode: string, entries: LedgerEntry[]): void {
    const snapshot = JSON.stringify(entries);
    const prev = this.writeQueue.get(roomCode) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(this.dir, { recursive: true });
        const target = this.filePath(roomCode);
        const tmp = `${target}.tmp`;
        await fs.writeFile(tmp, snapshot, "utf8");
        await fs.rename(tmp, target);
      })
      .catch((err) => {
        console.error(`[Ledger] Failed writing ${roomCode}:`, err);
      });
    this.writeQueue.set(roomCode, next);
  }
}
