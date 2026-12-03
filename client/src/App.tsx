import { useCallback, useEffect, useState } from "react";
import type {
  ActionType,
  AuthSessionAck,
  BasicAck,
  CreateRoomPayload,
  JoinRoomPayload,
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
import { Lobby } from "./components/Lobby";
import { PokerTableView } from "./components/PokerTableView";

export function App() {
  const [roomState, setRoomState] = useState<RoomStateView | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [socketConnected, setSocketConnected] = useState(socket.connected);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [toast, setToast] = useState<string | undefined>();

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

  // Attempt seamless reconnect on socket connect/reconnect with transient-error protection
  useEffect(() => {
    let retryTimer: number | undefined;

    const attemptReconnect = () => {
      const s = loadSavedSession();
      if (!s) return;
      socket
        .timeout(12000)
        .emit(
          "room:reconnect",
          { roomCode: s.roomCode, sessionToken: s.sessionToken },
          (err: unknown, res: AuthSessionAck) => {
            if (err) {
              // Network timeout or transient glitch — retry without wiping session
              if (socket.connected) {
                retryTimer = window.setTimeout(attemptReconnect, 1500);
              }
              return;
            }
            if (!res?.ok) {
              clearSession();
              setRoomState(null);
            }
          },
        );
    };

    const onConnect = () => {
      setSocketConnected(true);
      if (!socket.recovered) {
        attemptReconnect();
      }
    };

    const onDisconnect = () => {
      setSocketConnected(false);
    };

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
      setRoomState(null);
      setError(payload?.reason ?? "你在其他页面重新连接了房间");
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("room:state", onState);
    socket.on("room:kicked", onKicked);
    socket.on("room:replaced", onReplaced);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      if (retryTimer) window.clearTimeout(retryTimer);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("room:state", onState);
      socket.off("room:kicked", onKicked);
      socket.off("room:replaced", onReplaced);
    };
  }, []);

  // Measure RTT latency periodically when inside a room
  useEffect(() => {
    if (!roomState || !socketConnected) return;

    const measurePing = () => {
      if (!socket.connected) return;
      const start = performance.now();
      socket.timeout(8000).emit("net:ping", (err: unknown) => {
        if (!err) {
          setRttMs(Math.round(performance.now() - start));
        }
      });
    };

    measurePing();
    const id = window.setInterval(measurePing, 8000);
    return () => window.clearInterval(id);
  }, [Boolean(roomState), socketConnected]);

  const handleCreate = (payload: CreateRoomPayload) => {
    setConnecting(true);
    setError(undefined);
    socket
      .timeout(15000)
      .emit("room:create", payload, (err: unknown, res: AuthSessionAck) => {
        setConnecting(false);
        if (err) {
          setError("连接服务器超时，请检查网络后重试");
          return;
        }
        if (!res?.ok || !res.roomCode || !res.sessionToken) {
          setError(res?.error ?? "创建房间失败");
          return;
        }
        saveSession({
          roomCode: res.roomCode,
          sessionToken: res.sessionToken,
          nickname: payload.nickname,
        });
        window.history.replaceState(null, "", `?room=${res.roomCode}`);
      });
  };

  const handleJoin = (payload: JoinRoomPayload) => {
    setConnecting(true);
    setError(undefined);
    socket
      .timeout(15000)
      .emit("room:join", payload, (err: unknown, res: AuthSessionAck) => {
        setConnecting(false);
        if (err) {
          setError("连接服务器超时，请检查网络后重试");
          return;
        }
        if (!res?.ok || !res.roomCode || !res.sessionToken) {
          setError(res?.error ?? "加入房间失败");
          return;
        }
        saveSession({
          roomCode: res.roomCode,
          sessionToken: res.sessionToken,
          nickname: payload.nickname,
        });
        window.history.replaceState(null, "", `?room=${res.roomCode}`);
      });
  };

  const emitChecked = (event: string, payload?: unknown) => {
    if (!socket.connected) {
      showToast("当前网络断开，正在自动重连...");
      return;
    }
    socket.timeout(10000).emit(event, payload, (err: unknown, res: BasicAck) => {
      if (err) {
        showToast("网络延迟较高，请求响应超时，请稍候");
        return;
      }
      if (!res?.ok && res?.error) {
        showToast(res.error);
      }
    });
  };

  const handleLeave = () => {
    if (!socket.connected) {
      clearSession();
      setRoomState(null);
      window.history.replaceState(null, "", "/");
      return;
    }
    socket.timeout(5000).emit("room:leave", {}, () => {
      clearSession();
      setRoomState(null);
      window.history.replaceState(null, "", "/");
    });
  };

  const handleFetchLedger = (): Promise<RoomLedgerView | null> => {
    return new Promise((resolve) => {
      socket.emit(
        "room:ledger",
        {},
        (res: { ok: boolean; ledger?: RoomLedgerView; error?: string }) => {
          if (res?.ok && res.ledger) resolve(res.ledger);
          else {
            if (res?.error) showToast(res.error);
            resolve(null);
          }
        },
      );
    });
  };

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
          socketConnected={socketConnected}
          rttMs={rttMs}
          onStartGame={() => emitChecked("game:start")}
          onRestartGame={() => emitChecked("game:restart")}
          onTogglePause={() => emitChecked("game:toggle_pause")}
          onAction={(type: ActionType, amount?: number) =>
            emitChecked("game:action", { type, amount })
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
        />
      )}
    </div>
  );
}
