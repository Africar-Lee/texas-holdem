import { randomBytes, randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import type {
  AuthSessionAck,
  BasicAck,
  CreateRoomPayload,
  JoinRoomPayload,
  PlayerActionPayload,
  RebuyPayload,
  ReconnectPayload,
  RoomLedgerView,
  UpdateConfigPayload,
} from "@holdem/shared";
import { PokerTable } from "../engine/PokerTable.js";
import type { RoomLedgerStore } from "../storage/ledger.js";
import { decideBotAction } from "./BotPlayer.js";

const BOT_NAMES = [
  "Bot-阿强",
  "Bot-老李",
  "Bot-小美",
  "Bot-大壮",
  "Bot-老周",
  "Bot-小陈",
  "Bot-阿杰",
  "Bot-小七",
];

interface RoomContext {
  table: PokerTable;
  password?: string;
  /** sessionToken -> playerId */
  sessions: Map<string, string>;
  /** playerId -> current socketId */
  playerSockets: Map<string, string>;
  turnTimer?: NodeJS.Timeout;
  botTimer?: NodeJS.Timeout;
  runoutTimer?: NodeJS.Timeout;
  nextHandTimer?: NodeJS.Timeout;
  lastActivityAt: number;
}

const RUNOUT_STEP_MS = 950;
const AUTO_NEXT_HAND_MS = 5500;
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000;

export class RoomManager {
  private rooms: Map<string, RoomContext> = new Map();
  private socketMeta: Map<string, { roomCode: string; playerId: string }> =
    new Map();
  private cleanupInterval: NodeJS.Timeout;

  constructor(
    private readonly io: Server,
    private readonly ledger: RoomLedgerStore,
    private readonly botDelayMs?: number,
  ) {
    this.cleanupInterval = setInterval(() => this.pruneIdleRooms(), 5 * 60 * 1000);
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

  public registerSocket(socket: Socket): void {
    // Handle Socket.IO v4 connectionStateRecovery seamless resume
    if (socket.recovered) {
      const meta = this.socketMeta.get(socket.id);
      if (meta) {
        const ctx = this.rooms.get(meta.roomCode);
        const player = ctx?.table.getPlayer(meta.playerId);
        if (ctx && player) {
          player.connected = true;
          ctx.playerSockets.set(meta.playerId, socket.id);
          ctx.lastActivityAt = Date.now();
          this.broadcastRoom(ctx);
        }
      }
    }

    socket.on(
      "room:create",
      (payload: CreateRoomPayload, cb?: (res: AuthSessionAck) => void) => {
        try {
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
          cb?.({ ok: true, roomCode, playerId, sessionToken });
          this.broadcastRoom(ctx);
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "room:join",
      (payload: JoinRoomPayload, cb?: (res: AuthSessionAck) => void) => {
        try {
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
            .find((p) => p.nickname === nickname);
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
          cb?.({ ok: true, roomCode, playerId, sessionToken });
          this.broadcastRoom(ctx);
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "room:reconnect",
      (payload: ReconnectPayload, cb?: (res: AuthSessionAck) => void) => {
        try {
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
          if (!player) {
            throw new Error("玩家已离开房间");
          }

          player.connected = true;
          ctx.lastActivityAt = Date.now();
          this.bindSocketToPlayer(socket, ctx, playerId);
          cb?.({ ok: true, roomCode, playerId, sessionToken: token });
          this.broadcastRoom(ctx);
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on("room:leave", (_payload: unknown, cb?: (res: BasicAck) => void) => {
      const meta = this.socketMeta.get(socket.id);
      if (!meta) {
        cb?.({ ok: true });
        return;
      }
      const ctx = this.rooms.get(meta.roomCode);
      this.unbindSocket(socket);
      if (ctx) {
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
          .some((p) => !p.isBot);
        if (!hasHuman) {
          this.clearRoomTimers(ctx);
          this.rooms.delete(ctx.table.roomCode);
        } else {
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        }
      }
      cb?.({ ok: true });
    });

    socket.on("game:start", (_payload: unknown, cb?: (res: BasicAck) => void) => {
      try {
        const { ctx, player } = this.requireSocketContext(socket);
        if (!player.isHost) {
          throw new Error("只有房主可以开始牌局");
        }
        this.clearRoomTimers(ctx);
        this.autoRebuyBustedBots(ctx);
        ctx.table.startHand();
        ctx.lastActivityAt = Date.now();
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
        cb?.({ ok: true });
      } catch (err) {
        cb?.({ ok: false, error: toErrorMsg(err) });
      }
    });

    socket.on("game:restart", (_payload: unknown, cb?: (res: BasicAck) => void) => {
      try {
        const { ctx, player } = this.requireSocketContext(socket);
        if (!player.isHost) {
          throw new Error("只有房主可以一键重开");
        }
        this.clearRoomTimers(ctx);
        ctx.table.resetGame(true);
        this.ledger.resetRoom(
          ctx.table.roomCode,
          ctx.table.getOrderedPlayers(),
        );
        ctx.lastActivityAt = Date.now();
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
        cb?.({ ok: true });
      } catch (err) {
        cb?.({ ok: false, error: toErrorMsg(err) });
      }
    });

    socket.on("game:toggle_pause", (_payload: unknown, cb?: (res: BasicAck) => void) => {
      try {
        const { ctx, player } = this.requireSocketContext(socket);
        if (!player.isHost) {
          throw new Error("只有房主可以暂停或继续");
        }
        if (ctx.table.phase === "paused") {
          ctx.table.phase = "playing";
          ctx.table.addLog("房主恢复了自动发牌", "system");
          if (ctx.table.street === "showdown") {
            this.scheduleNextHand(ctx);
          }
        } else {
          ctx.table.phase = "paused";
          if (ctx.nextHandTimer) {
            clearTimeout(ctx.nextHandTimer);
            ctx.nextHandTimer = undefined;
          }
          ctx.table.addLog("房主暂停了自动下一局", "system");
        }
        this.broadcastRoom(ctx);
        cb?.({ ok: true });
      } catch (err) {
        cb?.({ ok: false, error: toErrorMsg(err) });
      }
    });

    socket.on(
      "game:action",
      (payload: PlayerActionPayload, cb?: (res: BasicAck) => void) => {
        try {
          const { ctx, player } = this.requireSocketContext(socket);
          ctx.table.act(player.playerId, payload.type, payload.amount);
          ctx.lastActivityAt = Date.now();
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
          cb?.({ ok: true });
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "game:rebuy",
      (payload: RebuyPayload, cb?: (res: BasicAck) => void) => {
        try {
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
          cb?.({ ok: true });
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "room:update_config",
      (payload: UpdateConfigPayload, cb?: (res: BasicAck) => void) => {
        try {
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
          cb?.({ ok: true });
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "room:kick",
      (payload: { targetPlayerId: string }, cb?: (res: BasicAck) => void) => {
        try {
          const { ctx, player } = this.requireSocketContext(socket);
          if (!player.isHost) {
            throw new Error("只有房主可以移除玩家");
          }
          if (payload.targetPlayerId === player.playerId) {
            throw new Error("不能踢出自己");
          }
          if (
            ctx.table.street !== "waiting" &&
            ctx.table.street !== "showdown"
          ) {
            throw new Error("请在当前手牌结束后再移除玩家");
          }
          const targetSocketId = ctx.playerSockets.get(payload.targetPlayerId);
          for (const [tok, pId] of ctx.sessions.entries()) {
            if (pId === payload.targetPlayerId) ctx.sessions.delete(tok);
          }
          ctx.playerSockets.delete(payload.targetPlayerId);
          ctx.table.removePlayer(payload.targetPlayerId);
          if (targetSocketId) {
            const targetSocket = this.io.sockets.sockets.get(targetSocketId);
            if (targetSocket) {
              targetSocket.emit("room:kicked", { reason: "你已被房主移出房间" });
              this.unbindSocket(targetSocket);
            }
          }
          this.broadcastRoom(ctx);
          cb?.({ ok: true });
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "room:add_bots",
      (payload: { count?: number }, cb?: (res: BasicAck) => void) => {
        try {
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
            const botName =
              BOT_NAMES.find((n) => !existingNames.has(n)) ??
              `Bot-${seat + 1}`;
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
          cb?.({ ok: true });
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "room:remove_bots",
      (_payload: unknown, cb?: (res: BasicAck) => void) => {
        try {
          const { ctx, player } = this.requireSocketContext(socket);
          if (!player.isHost) {
            throw new Error("只有房主可以移除 Bot");
          }
          if (
            ctx.table.street !== "waiting" &&
            ctx.table.street !== "showdown"
          ) {
            throw new Error("请在本手牌结束后再清空 Bot");
          }
          const bots = ctx.table
            .getOrderedPlayers()
            .filter((p) => p.isBot);
          for (const b of bots) {
            ctx.table.removePlayer(b.playerId);
          }
          ctx.lastActivityAt = Date.now();
          this.broadcastRoom(ctx);
          cb?.({ ok: true });
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on(
      "room:ledger",
      (_payload: unknown, cb?: (res: { ok: boolean; ledger?: RoomLedgerView; error?: string }) => void) => {
        try {
          const { ctx } = this.requireSocketContext(socket);
          const ledger = this.ledger.buildView(
            ctx.table.roomCode,
            ctx.table.getOrderedPlayers(),
          );
          cb?.({ ok: true, ledger });
        } catch (err) {
          cb?.({ ok: false, error: toErrorMsg(err) });
        }
      },
    );

    socket.on("disconnect", () => {
      const meta = this.socketMeta.get(socket.id);
      if (!meta) return;
      this.socketMeta.delete(socket.id);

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
    socket.join(ctx.table.roomCode);
  }

  private unbindSocket(socket: Socket): void {
    const prev = this.socketMeta.get(socket.id);
    if (prev) {
      socket.leave(prev.roomCode);
      this.socketMeta.delete(socket.id);
    }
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
    this.clearRoomTimers(ctx);
    const { table } = ctx;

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

    // All-in runout in progress (activeSeat is null while street is preflop/flop/turn/river)
    if (table.activeSeat === null) {
      table.turnDeadline = null;
      ctx.runoutTimer = setTimeout(() => {
        table.advanceRunoutStreet();
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
      }, RUNOUT_STEP_MS);
      return;
    }

    // Bot automated turn or normal human turn countdown
    const activePlayer = table.playersBySeat.get(table.activeSeat);
    if (activePlayer?.isBot) {
      const expectedSeat = table.activeSeat;
      const expectedHand = table.handNumber;
      const expectedStreet = table.street;
      const delayMs =
        this.botDelayMs ?? 500 + Math.floor(Math.random() * 350);

      table.turnDeadline = null;
      ctx.botTimer = setTimeout(() => {
        if (
          table.handNumber !== expectedHand ||
          table.street !== expectedStreet ||
          table.activeSeat !== expectedSeat
        ) {
          return;
        }
        const bot = table.playersBySeat.get(expectedSeat);
        if (!bot || !bot.isBot) return;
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
      }, delayMs);
      return;
    }

    // Normal player turn countdown
    const timeoutSec = table.config.actionTimeoutSec;
    if (timeoutSec > 0) {
      table.turnDeadline = Date.now() + timeoutSec * 1000;
      const expectedSeat = table.activeSeat;
      const expectedHand = table.handNumber;
      const expectedStreet = table.street;

      ctx.turnTimer = setTimeout(() => {
        if (
          table.handNumber !== expectedHand ||
          table.street !== expectedStreet ||
          table.activeSeat !== expectedSeat
        ) {
          return;
        }
        const activePlayer = table.playersBySeat.get(expectedSeat);
        if (!activePlayer) return;
        const avail = table.getAvailableActions(activePlayer.playerId);
        if (!avail) return;

        table.addLog(`${activePlayer.nickname} 操作超时`, "system");
        table.act(activePlayer.playerId, avail.canCheck ? "check" : "fold");
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
      }, timeoutSec * 1000);
    } else {
      table.turnDeadline = null;
    }
  }

  private scheduleNextHand(ctx: RoomContext): void {
    if (ctx.nextHandTimer) clearTimeout(ctx.nextHandTimer);
    ctx.nextHandTimer = setTimeout(() => {
      if (ctx.table.phase !== "playing" || ctx.table.street !== "showdown") {
        return;
      }
      this.autoRebuyBustedBots(ctx);
      if (ctx.table.getEligibleCount() < 2) {
        ctx.table.phase = "lobby";
        ctx.table.street = "waiting";
        ctx.table.addLog("可用筹码玩家不足 2 人，暂停等待补码或新玩家加入", "system");
        this.broadcastRoom(ctx);
        return;
      }
      try {
        ctx.table.startHand();
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
      } catch {
        ctx.table.phase = "lobby";
        ctx.table.street = "waiting";
        this.broadcastRoom(ctx);
      }
    }, AUTO_NEXT_HAND_MS);
  }

  private autoRebuyBustedBots(ctx: RoomContext): void {
    if (!ctx.table.config.allowRebuy) return;
    for (const p of ctx.table.getOrderedPlayers()) {
      if (p.isBot && p.chips <= 0) {
        const added = ctx.table.rebuy(
          p.playerId,
          ctx.table.config.startingChips,
        );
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
    if (ctx.turnTimer) {
      clearTimeout(ctx.turnTimer);
      ctx.turnTimer = undefined;
    }
    if (ctx.botTimer) {
      clearTimeout(ctx.botTimer);
      ctx.botTimer = undefined;
    }
    if (ctx.runoutTimer) {
      clearTimeout(ctx.runoutTimer);
      ctx.runoutTimer = undefined;
    }
    if (ctx.nextHandTimer) {
      clearTimeout(ctx.nextHandTimer);
      ctx.nextHandTimer = undefined;
    }
  }

  private broadcastRoom(ctx: RoomContext): void {
    for (const [playerId, socketId] of ctx.playerSockets.entries()) {
      const sock = this.io.sockets.sockets.get(socketId);
      if (sock) {
        sock.emit("room:state", ctx.table.toPlayerView(playerId));
      }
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
  const name = (raw ?? "").trim().slice(0, 16);
  if (!name) {
    throw new Error("请输入玩家昵称");
  }
  return name;
}

function toErrorMsg(err: unknown): string {
  return err instanceof Error ? err.message : "操作失败";
}
