import { useState } from "react";
import { Lock, PlusCircle, LogIn, Sparkles } from "lucide-react";
import type { CreateRoomPayload, JoinRoomPayload } from "@holdem/shared";

interface LobbyProps {
  initialRoomCode?: string;
  initialNickname?: string;
  connecting: boolean;
  error?: string;
  onCreate: (payload: CreateRoomPayload) => void;
  onJoin: (payload: JoinRoomPayload) => void;
  /** Shown when another tab/device took over this seat: take it back on this page. */
  onResume?: () => void;
}

export function Lobby({
  initialRoomCode = "",
  initialNickname = "",
  connecting,
  error,
  onCreate,
  onJoin,
  onResume,
}: LobbyProps) {
  const [tab, setTab] = useState<"join" | "create">(
    initialRoomCode ? "join" : "create",
  );
  const [nickname, setNickname] = useState(initialNickname);
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [password, setPassword] = useState("");

  // Create room options
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [startingChips, setStartingChips] = useState(1000);
  const [smallBlind, setSmallBlind] = useState(5);
  const [bigBlind, setBigBlind] = useState(10);
  const [enableBlindEscalation, setEnableBlindEscalation] = useState(false);
  const [blindEscalationHands, setBlindEscalationHands] = useState(10);
  const [allowRebuy, setAllowRebuy] = useState(true);
  const [actionTimeoutSec, setActionTimeoutSec] = useState(45);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (tab === "create") {
      onCreate({
        nickname,
        password: password || undefined,
        config: {
          maxPlayers,
          startingChips,
          smallBlind,
          bigBlind: Math.max(bigBlind, smallBlind * 2),
          enableBlindEscalation,
          blindEscalationHands,
          allowRebuy,
          actionTimeoutSec,
        },
      });
    } else {
      onJoin({
        roomCode,
        nickname,
        password: password || undefined,
      });
    }
  };

  return (
    <div className="min-h-full flex items-center justify-center p-4 bg-[radial-gradient(circle_at_top,_#064e3b_0%,_#020617_60%)]">
      <div className="w-full max-w-md rounded-2xl border border-emerald-500/20 bg-slate-900/90 p-6 shadow-2xl backdrop-blur-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-2 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-2xl font-bold">
            ♠
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            好友德州扑克 · Texas Hold&apos;em
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            免注册即开即玩 · 服务端防作弊发牌 · 断线自动重连
          </p>
        </div>

        <div className="mb-5 grid grid-cols-2 rounded-xl bg-slate-800/80 p-1">
          <button
            type="button"
            onClick={() => setTab("create")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium transition ${
              tab === "create"
                ? "bg-emerald-600 text-white shadow"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <PlusCircle className="h-4 w-4" />
            创建房间
          </button>
          <button
            type="button"
            onClick={() => setTab("join")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium transition ${
              tab === "join"
                ? "bg-emerald-600 text-white shadow"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <LogIn className="h-4 w-4" />
            加入房间
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        {onResume && (
          <button
            type="button"
            onClick={onResume}
            className="mb-4 w-full rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2.5 text-sm font-semibold text-emerald-200 hover:bg-emerald-500/25"
          >
            在此页面继续游戏
          </button>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-300">玩家昵称</span>
            <input
              type="text"
              required
              maxLength={16}
              placeholder="输入你的昵称（如：老王）"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </label>

          {tab === "join" && (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">房间号</span>
              <input
                type="text"
                required
                maxLength={8}
                placeholder="输入 6 位房间号（如：A7K9M2）"
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm uppercase tracking-widest text-white placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="flex items-center gap-1 text-xs font-medium text-slate-300">
              <Lock className="h-3.5 w-3.5 text-slate-400" />
              房间密码（可选）
            </span>
            <input
              type="password"
              placeholder={
                tab === "create" ? "留空则为无密码房间" : "若房间设了密码请填写"
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </label>

          {tab === "create" && (
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-emerald-400">
                <Sparkles className="h-3.5 w-3.5" />
                房间规则设置（全面适配 2–9 人桌）
              </div>
              <div className="space-y-1">
                <span className="text-slate-400">牌桌人数 (2–9 人)</span>
                <div className="grid grid-cols-8 gap-1">
                  {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxPlayers(n)}
                      className={`rounded-lg py-1.5 font-semibold transition ${
                        maxPlayers === n
                          ? "bg-emerald-600 text-white shadow"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-slate-400">初始筹码</span>
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={startingChips}
                    onChange={(e) => setStartingChips(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">操作限时(秒)</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={actionTimeoutSec}
                    onChange={(e) => setActionTimeoutSec(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">小盲 (SB)</span>
                  <input
                    type="number"
                    min={1}
                    value={smallBlind}
                    onChange={(e) => {
                      const sb = Math.max(1, Number(e.target.value));
                      setSmallBlind(sb);
                      if (bigBlind < sb * 2) setBigBlind(sb * 2);
                    }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">大盲 (BB)</span>
                  <input
                    type="number"
                    min={2}
                    value={bigBlind}
                    onChange={(e) => setBigBlind(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1 col-span-2">
                  <span className="text-slate-400">升盲间隔(手数，勾选开启升盲后生效)</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    disabled={!enableBlindEscalation}
                    value={blindEscalationHands}
                    onChange={(e) =>
                      setBlindEscalationHands(Number(e.target.value))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white disabled:opacity-40"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableBlindEscalation}
                    onChange={(e) => setEnableBlindEscalation(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  开启升盲
                </label>
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowRebuy}
                    onChange={(e) => setAllowRebuy(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  允许中途补码
                </label>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={connecting}
            className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-50"
          >
            {connecting
              ? "连接中..."
              : tab === "create"
                ? "创建并入座"
                : "加入牌桌"}
          </button>
        </form>
      </div>
    </div>
  );
}
