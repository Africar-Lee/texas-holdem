import { randomBytes, randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import type {
  AuthSessionAck,
  BasicAck,
  CreateRoomPayload,
  JoinRoomPayload,
  PlayerActionPayload,
  PreActionPayload,
  RebuyPayload,
  ReconnectPayload,
  RoomLedgerView,
  StartGamePayload,
  TogglePausePayload,
  UpdateConfigPayload,
} from "@holdem/shared";
import { GameError } from "../engine/errors.js";
import { PokerTable } from "../engine/PokerTable.js";
import type { RoomLedgerStore } from "../storage/ledger.js";
import { decideBotAction } from "./BotPlayer.js";

const BOT_NAMES = [
  "BOT-老咩",
  "BOT-汰渍",
  "BOT-绷绷",
  "BOT-牢咔",
  "BOT-村叔",
  "BOT-猫入",
  "BOT-梅叔",
  "BOT-牢字",
  "BOT-泊位",
];

interface RoomContext {
  table: PokerTable;
  password?: string;
  /** sessionToken -> playerId */
  sessions: Map<string, string>;
  /** playerId -> current socketId */
  playerSockets: Map<string, string>;
  turnTimer?: NodeJS.Timeout;
  /** Bot decision or server-side pre-action execution for the active seat. */
  autoActTimer?: NodeJS.Timeout;
  runoutTimer?: NodeJS.Timeout;
  nextHandTimer?: NodeJS.Timeout;
  /**
   * Identifies the table situation the current timers were scheduled for. Re-syncing with an
   * unchanged key is a no-op, so unrelated events (someone joins, leaves, rebuys) no longer
   * restart the active player's countdown.
   */
  timerKey?: string;
  lastActivityAt: number;
}

interface SocketData {
  roomCode?: string;
  playerId?: string;
}

export interface RoomManagerOptions {
  /** Fixed bot "thinking" delay (tests). Defaults to 500–850ms. */
  botDelayMs?: number;
  /**
   * Extra time the server waits past the displayed turn deadline before auto-acting, so a click
   * made on the last second from a far-away client still counts. Default 1500ms.
   */
  turnGraceMs?: number;
  /** Delay before executing a pre-selected action, so others see the turn pass. Default 250ms. */
  preActionDelayMs?: number;
}

const RUNOUT_STEP_MS = 950;
const AUTO_NEXT_HAND_MS = 5500;
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_TURN_GRACE_MS = 1500;
const DEFAULT_PRE_ACTION_DELAY_MS = 250;

type Ack = (res: unknown) => void;

export class RoomManager {
  private rooms: Map<string, RoomContext> = new Map();
  private socketMeta: Map<string, { roomCode: string; playerId: string }> =
    new Map();
  private cleanupInterval: NodeJS.Timeout;
  private readonly turnGraceMs: number;
  private readonly preActionDelayMs: number;

  constructor(
    private readonly io: Server,
    private readonly ledger: RoomLedgerStore,
    private readonly options: RoomManagerOptions = {},
  ) {
    this.turnGraceMs = options.turnGraceMs ?? DEFAULT_TURN_GRACE_MS;
    this.preActionDelayMs = options.preActionDelayMs ?? DEFAULT_PRE_ACTION_DELAY_MS;
    this.cleanupInterval = setInterval(
      () => this.safely("pruneIdleRooms", () => this.pruneIdleRooms()),
      5 * 60 * 1000,
    );
    this.cleanupInterval.unref();
  }

  public destroy(): void {
    clearInterval(this.cleanupInterval);
    for (const ctx of this.rooms.values()) {
      this.clearRoomTimers(ctx);
    }
    this.rooms.clear();
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  /**
   * Registers an event handler that can never take the process down: any exception becomes
   * an error ack (with a machine-readable code for GameError) and is logged.
   */
  private handle<P>(
    socket: Socket,
    event: string,
    fn: (payload: P) => unknown,
  ): void {
    socket.on(event, (...args: unknown[]) => {
      // Tolerate clients that emit with only a callback and no payload.
      const last = args[args.length - 1];
      const cb = typeof last === "function" ? (last as Ack) : undefined;
      const payload = (typeof args[0] === "function" ? undefined : args[0]) as P;
      try {
        const res = fn(payload);
        cb?.(res ?? { ok: true });
      } catch (err) {
        if (!(err instanceof GameError) && !isRuleViolation(err)) {
          console.error(`[RoomManager] ${event} failed:`, err);
        }
        cb?.({
          ok: false,
          error: toErrorMsg(err),
          code: err instanceof GameError ? err.code : undefined,
        });
      }
    });
  }

  /** Runs timer / background work without letting an exception crash the process. */
  private safely(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      console.error(`[RoomManager] ${label} failed:`, err);
    }
  }

  public registerSocket(socket: Socket): void {
    // Socket.IO connection-state recovery restores socket.id, rooms and socket.data after a short
    // network blip. Our own socketMeta entry was dropped on disconnect, so rebuild the binding from
    // socket.data and push a fresh snapshot (state emitted while the socket was gone is lost).
    if (socket.recovered) {
      this.safely("recover", () => this.restoreRecoveredSocket(socket));
    }

    this.handle<CreateRoomPayload>(socket, "room:create", (payload): AuthSessionAck => {
      const nickname = sanitizeNickname(payload?.nickname);
      const roomCode = this.generateRoomCode();
      const password = payload?.password?.trim() || undefined;

      const table = new PokerTable(
        roomCode,
        {
          ...payload?.config,
          hasPassword: Boolean(password),
        },
        {
          stepByStepRunout: true,
          onHandFinished: (evt) => {
            this.ledger.appendEntry(roomCode, {
              type: "hand_result",
              handNumber: evt.handNumber,
              summary: evt.summary,
              deltas: evt.deltas,
            });
          },
        },
      );

      const ctx: RoomContext = {
        table,
        password,
        sessions: new Map(),
        playerSockets: new Map(),
        lastActivityAt: Date.now(),
      };
      this.rooms.set(roomCode, ctx);

      const playerId = randomUUID();
      const sessionToken = randomBytes(24).toString("hex");
      const player = table.addPlayer(playerId, nickname, undefined, true);
      ctx.sessions.set(sessionToken, playerId);
      this.ledger.recordBuyIn(
        roomCode,
        playerId,
        nickname,
        player.chips,
        "buyin",
        player.chips,
      );

      this.bindSocketToPlayer(socket, ctx, playerId);
      this.broadcastRoom(ctx);
      return { ok: true, roomCode, playerId, sessionToken };
    });

    this.handle<JoinRoomPayload>(socket, "room:join", (payload): AuthSessionAck => {
      const roomCode = (payload?.roomCode ?? "").trim().toUpperCase();
      const nickname = sanitizeNickname(payload?.nickname);
      const ctx = this.rooms.get(roomCode);
      if (!ctx) {
        throw new Error("房间不存在，请检查房间号");
      }
      if (ctx.password && ctx.password !== (payload?.password ?? "")) {
        throw new Error("房间密码错误");
      }

      // Prevent duplicate nickname in same room for clarity
      const dup = ctx.table
        .getOrderedPlayers()
        .find((p) => p.nickname === nickname && !p.leaving);
      if (dup) {
        throw new Error("房间内已有相同昵称的玩家，请换一个昵称");
      }

      const playerId = randomUUID();
      const sessionToken = randomBytes(24).toString("hex");
      const player = ctx.table.addPlayer(
        playerId,
        nickname,
        payload?.seatIndex,
        false,
      );
      ctx.sessions.set(sessionToken, playerId);
      ctx.lastActivityAt = Date.now();
      this.ledger.recordBuyIn(
        roomCode,
        playerId,
        nickname,
        player.chips,
        "buyin",
        player.chips,
      );

      this.bindSocketToPlayer(socket, ctx, playerId);
      this.broadcastRoom(ctx);
      return { ok: true, roomCode, playerId, sessionToken };
    });

    this.handle<ReconnectPayload>(socket, "room:reconnect", (payload): AuthSessionAck => {
      const roomCode = (payload?.roomCode ?? "").trim().toUpperCase();
      const token = payload?.sessionToken ?? "";
      const ctx = this.rooms.get(roomCode);
      if (!ctx) {
        throw new Error("房间已关闭或不存在");
      }
      const playerId = ctx.sessions.get(token);
      if (!playerId) {
        throw new Error("重连凭证已失效");
      }
      const player = ctx.table.getPlayer(playerId);
      if (!player || player.leaving) {
        throw new Error("玩家已离开房间");
      }

      player.connected = true;
      ctx.lastActivityAt = Date.now();
      this.bindSocketToPlayer(socket, ctx, playerId);
      this.broadcastRoom(ctx);
      return { ok: true, roomCode, playerId, sessionToken: token };
    });

    this.handle<unknown>(socket, "room:leave", (): BasicAck => {
      const meta = this.socketMeta.get(socket.id);
      if (!meta) return { ok: true };

      const ctx = this.rooms.get(meta.roomCode);
      this.unbindSocket(socket);
      if (!ctx) return { ok: true };

      // Remove session token so they cannot reconnect after intentional leave
      for (const [tok, pId] of ctx.sessions.entries()) {
        if (pId === meta.playerId) {
          ctx.sessions.delete(tok);
        }
      }
      ctx.playerSockets.delete(meta.playerId);
      ctx.table.removePlayer(meta.playerId);
      ctx.lastActivityAt = Date.now();

      const hasHuman = ctx.table
        .getOrderedPlayers()
        .some((p) => !p.isBot && !p.leaving);
      if (!hasHuman) {
        this.clearRoomTimers(ctx);
        this.rooms.delete(ctx.table.roomCode);
      } else {
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
      }
      return { ok: true };
    });

    this.handle<StartGamePayload | undefined>(socket, "game:start", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以开始牌局");
      }
      const { table } = ctx;
      // A late click (high latency) for a hand that has already been dealt is not an error.
      if (
        typeof payload?.afterHand === "number" &&
        table.handNumber > payload.afterHand
      ) {
        return { ok: true, code: "NOOP" };
      }
      // Reject before touching anything: a rejected start must not cancel the running hand's
      // timers (that used to stall the table) or rebuy bots mid-hand.
      if (table.isHandInProgress()) {
        throw new Error("当前牌局尚未结束");
      }
      this.autoRebuyBustedBots(ctx);
      table.startHand();
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(socket, "game:restart", (): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以一键重开");
      }
      ctx.table.resetGame(true);
      this.ledger.resetRoom(ctx.table.roomCode, ctx.table.getOrderedPlayers());
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<TogglePausePayload | undefined>(
      socket,
      "game:toggle_pause",
      (payload): BasicAck => {
        const { ctx, player } = this.requireSocketContext(socket);
        if (!player.isHost) {
          throw new Error("只有房主可以暂停或继续");
        }
        const { table } = ctx;
        const isPaused = table.phase === "paused";
        // Explicit desired state makes double clicks / retries idempotent.
        const wantPaused =
          typeof payload?.paused === "boolean" ? payload.paused : !isPaused;
        if (wantPaused === isPaused) {
          return { ok: true, code: "NOOP" };
        }
        if (wantPaused) {
          table.phase = "paused";
          table.addLog("房主暂停了自动下一局", "system");
        } else {
          table.phase = "playing";
          table.addLog("房主恢复了自动发牌", "system");
        }
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
        return { ok: true };
      },
    );

    this.handle<PlayerActionPayload>(socket, "game:action", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      const { table } = ctx;
      if (
        typeof payload?.turnSeq === "number" &&
        payload.turnSeq !== table.turnSeq
      ) {
        throw new GameError("STALE", "牌桌状态已更新，本次操作已忽略");
      }
      table.act(player.playerId, payload?.type, payload?.amount);
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<PreActionPayload>(socket, "game:preaction", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      ctx.table.setPreAction(player.playerId, payload?.preAction ?? null);
      // Pre-actions are private: only the owner's view changes.
      this.emitStateTo(ctx, player.playerId);
      return { ok: true };
    });

    this.handle<RebuyPayload>(socket, "game:rebuy", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      const added = ctx.table.rebuy(player.playerId, payload?.amount);
      this.ledger.recordBuyIn(
        ctx.table.roomCode,
        player.playerId,
        player.nickname,
        added,
        "rebuy",
        player.chips,
      );
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<UpdateConfigPayload>(socket, "room:update_config", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以修改房间设置");
      }
      const { password, ...rest } = payload?.config ?? {};
      if (password !== undefined) {
        ctx.password = password?.trim() || undefined;
        ctx.table.updateConfig({ ...rest, hasPassword: Boolean(ctx.password) });
      } else {
        ctx.table.updateConfig(rest);
      }
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<{ targetPlayerId: string }>(socket, "room:kick", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以移除玩家");
      }
      if (payload?.targetPlayerId === player.playerId) {
        throw new Error("不能踢出自己");
      }
      if (ctx.table.isHandInProgress()) {
        throw new Error("请在当前手牌结束后再移除玩家");
      }
      const targetId = payload?.targetPlayerId;
      if (!targetId || !ctx.table.getPlayer(targetId)) {
        throw new Error("玩家不存在");
      }
      const targetSocketId = ctx.playerSockets.get(targetId);
      for (const [tok, pId] of ctx.sessions.entries()) {
        if (pId === targetId) ctx.sessions.delete(tok);
      }
      ctx.playerSockets.delete(targetId);
      ctx.table.removePlayer(targetId);
      if (targetSocketId) {
        const targetSocket = this.io.sockets.sockets.get(targetSocketId);
        if (targetSocket) {
          targetSocket.emit("room:kicked", { reason: "你已被房主移出房间" });
          this.unbindSocket(targetSocket);
        }
      }
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<{ count?: number }>(socket, "room:add_bots", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以添加 Bot");
      }
      const want = Math.max(1, Math.min(8, Math.floor(payload?.count ?? 1)));
      let added = 0;
      const existingNames = new Set(
        ctx.table.getOrderedPlayers().map((p) => p.nickname),
      );

      for (let i = 0; i < want; i++) {
        const seat = ctx.table.findFirstEmptySeat();
        if (seat === null) break;
        const availableNames = BOT_NAMES.filter((n) => !existingNames.has(n));
        const botName =
          availableNames.length > 0
            ? availableNames[Math.floor(Math.random() * availableNames.length)]
            : `BOT-${seat + 1}`;
        existingNames.add(botName);

        const botId = `bot-${randomUUID()}`;
        const bot = ctx.table.addPlayer(botId, botName, seat, false, true);
        this.ledger.recordBuyIn(
          ctx.table.roomCode,
          botId,
          botName,
          bot.chips,
          "buyin",
          bot.chips,
        );
        added += 1;
      }

      if (added === 0) {
        throw new Error("当前没有空座位可添加 Bot");
      }
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(socket, "room:remove_bots", (): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以移除 Bot");
      }
      if (ctx.table.isHandInProgress()) {
        throw new Error("请在本手牌结束后再清空 Bot");
      }
      const bots = ctx.table.getOrderedPlayers().filter((p) => p.isBot);
      for (const b of bots) {
        ctx.table.removePlayer(b.playerId);
      }
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(
      socket,
      "room:ledger",
      (): { ok: boolean; ledger?: RoomLedgerView } => {
        const { ctx } = this.requireSocketContext(socket);
        const ledger = this.ledger.buildView(
          ctx.table.roomCode,
          ctx.table.getOrderedPlayers(),
        );
        return { ok: true, ledger };
      },
    );

    socket.on("disconnect", () => {
      this.safely("disconnect", () => {
        const meta = this.socketMeta.get(socket.id);
        if (!meta) return;
        this.socketMeta.delete(socket.id);
        // NOTE: do not touch socket.data here; Socket.IO keeps a reference to it for recovery.

        const ctx = this.rooms.get(meta.roomCode);
        if (!ctx) return;

        // Only mark disconnected if this socket is still the active socket for that player
        if (ctx.playerSockets.get(meta.playerId) === socket.id) {
          ctx.playerSockets.delete(meta.playerId);
          const player = ctx.table.getPlayer(meta.playerId);
          if (player) {
            player.connected = false;
            this.broadcastRoom(ctx);
          }
        }
      });
    });
  }

  private restoreRecoveredSocket(socket: Socket): void {
    const data = socket.data as SocketData;
    if (!data?.roomCode || !data.playerId) return;
    const ctx = this.rooms.get(data.roomCode);
    const player = ctx?.table.getPlayer(data.playerId);
    if (!ctx || !player || player.leaving) {
      socket.data = {};
      return;
    }
    // Still holding a valid session? (A kick or leave deletes the player's session tokens.)
    const hasSession = Array.from(ctx.sessions.values()).includes(player.playerId);
    if (!hasSession) {
      socket.data = {};
      return;
    }
    // Another tab/device took over meanwhile: don't steal the seat back silently.
    const current = ctx.playerSockets.get(player.playerId);
    if (current && current !== socket.id && this.io.sockets.sockets.has(current)) {
      socket.data = {};
      socket.emit("room:replaced", { reason: "你的账号已在其他标签页或设备重连" });
      return;
    }

    player.connected = true;
    ctx.lastActivityAt = Date.now();
    this.bindSocketToPlayer(socket, ctx, player.playerId);
    this.broadcastRoom(ctx);
  }

  private bindSocketToPlayer(
    socket: Socket,
    ctx: RoomContext,
    playerId: string,
  ): void {
    // Unbind previous socket if player reconnected from another tab
    const prevSocketId = ctx.playerSockets.get(playerId);
    if (prevSocketId && prevSocketId !== socket.id) {
      this.socketMeta.delete(prevSocketId);
      const prevSock = this.io.sockets.sockets.get(prevSocketId);
      if (prevSock) {
        prevSock.leave(ctx.table.roomCode);
        prevSock.data = {};
        prevSock.emit("room:replaced", {
          reason: "你的账号已在其他标签页或设备重连",
        });
      }
    }

    this.unbindSocket(socket);
    ctx.playerSockets.set(playerId, socket.id);
    this.socketMeta.set(socket.id, {
      roomCode: ctx.table.roomCode,
      playerId,
    });
    socket.data = { roomCode: ctx.table.roomCode, playerId } satisfies SocketData;
    socket.join(ctx.table.roomCode);
  }

  private unbindSocket(socket: Socket): void {
    const prev = this.socketMeta.get(socket.id);
    if (prev) {
      socket.leave(prev.roomCode);
      this.socketMeta.delete(socket.id);
    }
    socket.data = {};
  }

  private requireSocketContext(socket: Socket) {
    const meta = this.socketMeta.get(socket.id);
    if (!meta) {
      throw new Error("你尚未加入任何房间");
    }
    const ctx = this.rooms.get(meta.roomCode);
    if (!ctx) {
      throw new Error("房间不存在");
    }
    const player = ctx.table.getPlayer(meta.playerId);
    if (!player) {
      throw new Error("玩家状态无效");
    }
    return { ctx, player };
  }

  private syncTimersAfterStateChange(ctx: RoomContext): void {
    const { table } = ctx;
    const key =
      table.street === "showdown" || table.street === "waiting"
        ? `${table.handNumber}:${table.turnSeq}:${table.street}:${table.phase}`
        : `${table.handNumber}:${table.turnSeq}:${table.street}`;
    if (ctx.timerKey === key) return;

    this.clearRoomTimers(ctx);
    ctx.timerKey = key;

    if (table.street === "waiting") {
      table.turnDeadline = null;
      return;
    }

    if (table.street === "showdown") {
      table.turnDeadline = null;
      if (table.phase === "playing" && table.getEligibleCount() >= 2) {
        this.scheduleNextHand(ctx);
      }
      return;
    }

    const expectedSeq = table.turnSeq;

    // All-in runout in progress (activeSeat is null while street is preflop/flop/turn/river)
    if (table.activeSeat === null) {
      table.turnDeadline = null;
      ctx.runoutTimer = setTimeout(() => {
        this.safely("runout", () => {
          if (table.turnSeq !== expectedSeq) return;
          table.advanceRunoutStreet();
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, RUNOUT_STEP_MS);
      return;
    }

    const activePlayer = table.playersBySeat.get(table.activeSeat);
    if (!activePlayer) {
      table.turnDeadline = null;
      return;
    }

    // Bot automated turn
    if (activePlayer.isBot) {
      const delayMs = this.options.botDelayMs ?? 500 + Math.floor(Math.random() * 350);
      table.turnDeadline = null;
      ctx.autoActTimer = setTimeout(() => {
        this.safely("bot", () => {
          if (table.turnSeq !== expectedSeq) return;
          const bot = table.playersBySeat.get(activePlayer.seatIndex);
          if (!bot || bot.playerId !== activePlayer.playerId) return;
          const avail = table.getAvailableActions(bot.playerId);
          if (!avail) return;

          const decision = decideBotAction({
            holeCards: bot.holeCards,
            communityCards: table.communityCards,
            avail,
            totalPot: table.totalPot,
            bigBlind: table.currentBigBlind,
            chips: bot.chips,
          });
          table.act(bot.playerId, decision.type, decision.amount);
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, delayMs);
      return;
    }

    // Human turn: the displayed deadline is exact; the server enforces it only after a grace
    // window so a last-second click that is still in flight (high RTT) is honoured.
    const timeoutSec = table.config.actionTimeoutSec;
    if (timeoutSec > 0) {
      table.turnDeadline = Date.now() + timeoutSec * 1000;
      ctx.turnTimer = setTimeout(() => {
        this.safely("turnTimeout", () => {
          if (table.turnSeq !== expectedSeq) return;
          const p = table.playersBySeat.get(activePlayer.seatIndex);
          if (!p || p.playerId !== activePlayer.playerId) return;
          const avail = table.getAvailableActions(p.playerId);
          if (!avail) return;

          table.addLog(`${p.nickname} 操作超时`, "system");
          table.act(p.playerId, avail.canCheck ? "check" : "fold");
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, timeoutSec * 1000 + this.turnGraceMs);
    } else {
      table.turnDeadline = null;
    }

    // Pre-selected action: execute it server-side right away (no round trip to the client).
    if (activePlayer.preAction) {
      ctx.autoActTimer = setTimeout(() => {
        this.safely("preAction", () => {
          if (table.turnSeq !== expectedSeq) return;
          const decision = table.takePreActionDecision(activePlayer.playerId);
          if (!decision) {
            // Pre-action no longer applies: the player decides manually; tell them it was cleared.
            this.emitStateTo(ctx, activePlayer.playerId);
            return;
          }
          table.act(activePlayer.playerId, decision.type, decision.amount);
          ctx.lastActivityAt = Date.now();
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, this.preActionDelayMs);
    }
  }

  private scheduleNextHand(ctx: RoomContext): void {
    if (ctx.nextHandTimer) clearTimeout(ctx.nextHandTimer);
    ctx.nextHandTimer = setTimeout(() => {
      this.safely("nextHand", () => {
        if (ctx.table.phase !== "playing" || ctx.table.street !== "showdown") {
          return;
        }
        this.autoRebuyBustedBots(ctx);
        if (ctx.table.getEligibleCount() < 2) {
          ctx.table.phase = "lobby";
          ctx.table.street = "waiting";
          ctx.table.addLog("可用筹码玩家不足 2 人，暂停等待补码或新玩家加入", "system");
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
          return;
        }
        try {
          ctx.table.startHand();
        } catch {
          ctx.table.phase = "lobby";
          ctx.table.street = "waiting";
        }
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
      });
    }, AUTO_NEXT_HAND_MS);
  }

  private autoRebuyBustedBots(ctx: RoomContext): void {
    if (!ctx.table.config.allowRebuy) return;
    for (const p of ctx.table.getOrderedPlayers()) {
      if (p.isBot && p.chips <= 0) {
        const added = ctx.table.rebuy(p.playerId, ctx.table.config.startingChips);
        this.ledger.recordBuyIn(
          ctx.table.roomCode,
          p.playerId,
          p.nickname,
          added,
          "rebuy",
          p.chips,
        );
      }
    }
  }

  private clearRoomTimers(ctx: RoomContext): void {
    for (const key of ["turnTimer", "autoActTimer", "runoutTimer", "nextHandTimer"] as const) {
      const t = ctx[key];
      if (t) {
        clearTimeout(t);
        ctx[key] = undefined;
      }
    }
    ctx.timerKey = undefined;
  }

  private emitStateTo(ctx: RoomContext, playerId: string): void {
    const socketId = ctx.playerSockets.get(playerId);
    if (!socketId) return;
    const sock = this.io.sockets.sockets.get(socketId);
    if (sock) {
      sock.emit("room:state", ctx.table.toPlayerView(playerId));
    }
  }

  private broadcastRoom(ctx: RoomContext): void {
    for (const playerId of ctx.playerSockets.keys()) {
      this.safely("broadcast", () => this.emitStateTo(ctx, playerId));
    }
  }

  private pruneIdleRooms(): void {
    const now = Date.now();
    for (const [code, ctx] of this.rooms.entries()) {
      const hasConnectedHuman = ctx.table
        .getOrderedPlayers()
        .some((p) => !p.isBot && p.connected);
      if (!hasConnectedHuman && now - ctx.lastActivityAt > ROOM_IDLE_TTL_MS) {
        this.clearRoomTimers(ctx);
        this.rooms.delete(code);
      }
    }
  }

  private generateRoomCode(): string {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = "";
      for (let i = 0; i < 6; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return randomBytes(3).toString("hex").toUpperCase();
  }
}

function sanitizeNickname(raw?: string): string {
  const name = (typeof raw === "string" ? raw : "").trim().slice(0, 16);
  if (!name) {
    throw new Error("请输入玩家昵称");
  }
  return name;
}

/** Errors thrown by game rules (Chinese user-facing messages) are expected; don't log them. */
function isRuleViolation(err: unknown): boolean {
  return err instanceof Error && /[一-龥]/.test(err.message);
}

function toErrorMsg(err: unknown): string {
  return err instanceof Error && /[一-龥]/.test(err.message)
    ? err.message
    : "操作失败";
}
