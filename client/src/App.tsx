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

  // Attempt seamless reconnect on socket connect/reconnect
  useEffect(() => {
    const attemptReconnect = () => {
      const s = loadSavedSession();
      if (!s) return;
      socket.emit(
        "room:reconnect",
        { roomCode: s.roomCode, sessionToken: s.sessionToken },
        (res: AuthSessionAck) => {
          if (!res.ok) {
            clearSession();
            setRoomState(null);
          }
        },
      );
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

    socket.on("connect", attemptReconnect);
    socket.on("room:state", onState);
    socket.on("room:kicked", onKicked);
    socket.on("room:replaced", onReplaced);

    if (socket.connected) {
      attemptReconnect();
    }

    return () => {
      socket.off("connect", attemptReconnect);
      socket.off("room:state", onState);
      socket.off("room:kicked", onKicked);
      socket.off("room:replaced", onReplaced);
    };
  }, []);

  const handleCreate = (payload: CreateRoomPayload) => {
    setConnecting(true);
    setError(undefined);
    socket.emit("room:create", payload, (res: AuthSessionAck) => {
      setConnecting(false);
      if (!res.ok || !res.roomCode || !res.sessionToken) {
        setError(res.error ?? "创建房间失败");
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
    socket.emit("room:join", payload, (res: AuthSessionAck) => {
      setConnecting(false);
      if (!res.ok || !res.roomCode || !res.sessionToken) {
        setError(res.error ?? "加入房间失败");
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
    socket.emit(event, payload, (res: BasicAck) => {
      if (!res?.ok && res?.error) {
        showToast(res.error);
      }
    });
  };

  const handleLeave = () => {
    socket.emit("room:leave", {}, () => {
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
