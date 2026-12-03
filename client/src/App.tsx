import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ActionType,
  AuthSessionAck,
  BasicAck,
  CreateRoomPayload,
  JoinRoomPayload,
  PreAction,
  RoomConfig,
  RoomLedgerView,
  RoomStateView,
} from "@holdem/shared";
import {
  clearSession,
  loadSavedSession,
  saveSession,
  socket,
} from "./socket";
import { startNetMonitor, useNetStatus } from "./net";
import { Lobby } from "./components/Lobby";
import { PokerTableView } from "./components/PokerTableView";

const REQUEST_TIMEOUT_MS = 10000;

export function App() {
  const [roomState, setRoomState] = useState<RoomStateView | null>(null);
  const [connecting, setConnecting] = useState(false);
  const net = useNetStatus();
  const [error, setError] = useState<string | undefined>();
  const [toast, setToast] = useState<string | undefined>();
  /** This tab was replaced by another tab/device: don't silently steal the seat back. */
  const [replaced, setReplaced] = useState(false);
  const replacedRef = useRef(false);
  replacedRef.current = replaced;

  const queryRoomCode = new URLSearchParams(window.location.search)
    .get("room")
    ?.toUpperCase();
  const saved = loadSavedSession();

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? undefined : prev));
    }, 3000);
  }, []);

  const retryTimerRef = useRef<number | undefined>(undefined);

  /**
   * Re-attach this connection to our seat. Called on every (re)connect, including after
   * Socket.IO connection-state recovery: the server also rebinds recovered sockets itself,
   * and this request is idempotent, so doing both is a cheap safety net.
   */
  const attemptReconnect = useCallback(() => {
    window.clearTimeout(retryTimerRef.current);
    const s = loadSavedSession();
    if (!s || replacedRef.current) return;
    socket
      .timeout(12000)
      .emit(
        "room:reconnect",
        { roomCode: s.roomCode, sessionToken: s.sessionToken },
        (err: unknown, res: AuthSessionAck) => {
          if (err) {
            // Network timeout or transient glitch — retry without wiping session
            if (socket.connected) {
              retryTimerRef.current = window.setTimeout(attemptReconnect, 1500);
            }
            return;
          }
          if (!res?.ok) {
            // Session no longer valid (room closed, kicked, left): back to the lobby quietly.
            clearSession();
            setRoomState(null);
          }
        },
      );
  }, []);

  useEffect(() => {
    startNetMonitor();

    const onConnect = () => attemptReconnect();

    const onState = (next: RoomStateView) => {
      setRoomState(next);
      setError(undefined);
    };

    const onKicked = (payload: { reason?: string }) => {
      clearSession();
      setRoomState(null);
      setError(payload?.reason ?? "你已被移出房间");
    };

    const onReplaced = (payload: { reason?: string }) => {
      setReplaced(true);
      setRoomState(null);
      setError(payload?.reason ?? "你在其他页面重新连接了房间");
    };

    socket.on("connect", onConnect);
    socket.on("room:state", onState);
    socket.on("room:kicked", onKicked);
    socket.on("room:replaced", onReplaced);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      window.clearTimeout(retryTimerRef.current);
      socket.off("connect", onConnect);
      socket.off("room:state", onState);
      socket.off("room:kicked", onKicked);
      socket.off("room:replaced", onReplaced);
    };
  }, [attemptReconnect]);

  const handleResumeHere = () => {
    setReplaced(false);
    replacedRef.current = false;
    setError(undefined);
    attemptReconnect();
  };

  const handleAuthAck =
    (nickname: string, fallbackError: string) =>
    (err: unknown, res: AuthSessionAck) => {
      setConnecting(false);
      if (err) {
        setError("连接服务器超时，请检查网络后重试");
        return;
      }
      if (!res?.ok || !res.roomCode || !res.sessionToken) {
        setError(res?.error ?? fallbackError);
        return;
      }
      setReplaced(false);
      saveSession({
        roomCode: res.roomCode,
        sessionToken: res.sessionToken,
        nickname,
      });
      window.history.replaceState(null, "", `?room=${res.roomCode}`);
    };

  const handleCreate = (payload: CreateRoomPayload) => {
    setConnecting(true);
    setError(undefined);
    socket
      .timeout(15000)
      .emit("room:create", payload, handleAuthAck(payload.nickname, "创建房间失败"));
  };

  const handleJoin = (payload: JoinRoomPayload) => {
    setConnecting(true);
    setError(undefined);
    socket
      .timeout(15000)
      .emit("room:join", payload, handleAuthAck(payload.nickname, "加入房间失败"));
  };

  /**
   * Sends a request and resolves with the server's ack (or null on disconnect/timeout).
   * "STALE" rejections are expected on a slow link (the table moved on before our click
   * arrived) and are not shown as errors: the next room:state brings the client up to date.
   */
  const emitChecked = (event: string, payload?: unknown): Promise<BasicAck | null> =>
    new Promise((resolve) => {
      if (!socket.connected) {
        showToast("网络已断开，正在自动重连...");
        resolve(null);
        return;
      }
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit(event, payload ?? {}, (err: unknown, res: BasicAck) => {
          if (err) {
            showToast("网络延迟较高，请求响应超时，请稍候");
            resolve(null);
            return;
          }
          if (!res?.ok && res?.error && res.code !== "STALE") {
            showToast(res.error);
          }
          resolve(res ?? null);
        });
    });

  const handleLeave = () => {
    const finish = () => {
      clearSession();
      setRoomState(null);
      window.history.replaceState(null, "", "/");
    };
    if (!socket.connected) {
      finish();
      return;
    }
    socket.timeout(5000).emit("room:leave", {}, finish);
  };

  const handleFetchLedger = (): Promise<RoomLedgerView | null> =>
    new Promise((resolve) => {
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit(
          "room:ledger",
          {},
          (
            err: unknown,
            res: { ok: boolean; ledger?: RoomLedgerView; error?: string },
          ) => {
            if (err) {
              showToast("获取战绩超时，请稍后重试");
              resolve(null);
              return;
            }
            if (res?.ok && res.ledger) resolve(res.ledger);
            else {
              if (res?.error) showToast(res.error);
              resolve(null);
            }
          },
        );
    });

  return (
    <div className="relative h-full">
      {toast && (
        <div className="fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-rose-500/40 bg-rose-950/95 px-4 py-2 text-xs font-medium text-rose-100 shadow-xl">
          {toast}
        </div>
      )}

      {roomState ? (
        <PokerTableView
          state={roomState}
          socketConnected={net.connected}
          netDegraded={net.degraded}
          rttMs={net.rttMs}
          onStartGame={(afterHand: number) => emitChecked("game:start", { afterHand })}
          onRestartGame={() => emitChecked("game:restart")}
          onSetPaused={(paused: boolean) => emitChecked("game:toggle_pause", { paused })}
          onAction={(type: ActionType, amount: number | undefined, turnSeq: number) =>
            emitChecked("game:action", { type, amount, turnSeq })
          }
          onPreAction={(preAction: PreAction | null) =>
            emitChecked("game:preaction", { preAction })
          }
          onRebuy={(amount?: number) => emitChecked("game:rebuy", { amount })}
          onAddBots={(count: number) => emitChecked("room:add_bots", { count })}
          onRemoveBots={() => emitChecked("room:remove_bots")}
          onUpdateConfig={(
            patch: Partial<Omit<RoomConfig, "hasPassword">> & {
              password?: string | null;
            },
          ) => emitChecked("room:update_config", { config: patch })}
          onKick={(targetPlayerId: string) =>
            emitChecked("room:kick", { targetPlayerId })
          }
          onLeave={handleLeave}
          onFetchLedger={handleFetchLedger}
        />
      ) : (
        <Lobby
          initialRoomCode={queryRoomCode ?? saved?.roomCode ?? ""}
          initialNickname={saved?.nickname ?? ""}
          connecting={connecting}
          error={error}
          onCreate={handleCreate}
          onJoin={handleJoin}
          onResume={replaced && saved ? handleResumeHere : undefined}
        />
      )}
    </div>
  );
}
