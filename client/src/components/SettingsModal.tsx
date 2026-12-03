import { useState } from "react";
import { X } from "lucide-react";
import type { RoomConfig } from "@holdem/shared";

interface SettingsModalProps {
  config: RoomConfig;
  canEdit: boolean;
  onSave: (
    patch: Partial<Omit<RoomConfig, "hasPassword">> & {
      password?: string | null;
    },
  ) => void;
  onClose: () => void;
}

export function SettingsModal({
  config,
  canEdit,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [maxPlayers, setMaxPlayers] = useState(config.maxPlayers);
  const [startingChips, setStartingChips] = useState(config.startingChips);
  const [smallBlind, setSmallBlind] = useState(config.smallBlind);
  const [bigBlind, setBigBlind] = useState(config.bigBlind);
  const [enableBlindEscalation, setEnableBlindEscalation] = useState(
    config.enableBlindEscalation,
  );
  const [blindEscalationHands, setBlindEscalationHands] = useState(
    config.blindEscalationHands,
  );
  const [allowRebuy, setAllowRebuy] = useState(config.allowRebuy);
  const [actionTimeoutSec, setActionTimeoutSec] = useState(
    config.actionTimeoutSec,
  );
  const [passwordMode, setPasswordMode] = useState<"keep" | "set" | "clear">(
    "keep",
  );
  const [newPassword, setNewPassword] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      maxPlayers,
      startingChips,
      smallBlind,
      bigBlind: Math.max(bigBlind, smallBlind * 2),
      enableBlindEscalation,
      blindEscalationHands,
      allowRebuy,
      actionTimeoutSec,
      ...(passwordMode === "set"
        ? { password: newPassword }
        : passwordMode === "clear"
          ? { password: null }
          : {}),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <h2 className="text-base font-semibold text-white">房间规则设置</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-sm">
          {!canEdit && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              当前手牌正在进行中，请在摊牌/本局结束后保存修改。
            </div>
          )}

          <div className="space-y-1">
            <span className="text-xs text-slate-400">最大人数 (2–9 人)</span>
            <div className="grid grid-cols-8 gap-1">
              {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setMaxPlayers(n)}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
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

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 col-span-2">
              <span className="text-xs text-slate-400">初始筹码</span>
              <input
                type="number"
                min={100}
                step={100}
                value={startingChips}
                onChange={(e) => setStartingChips(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-slate-400">小盲 (SB)</span>
              <input
                type="number"
                min={1}
                value={smallBlind}
                onChange={(e) => {
                  const sb = Math.max(1, Number(e.target.value));
                  setSmallBlind(sb);
                  if (bigBlind < sb * 2) setBigBlind(sb * 2);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">大盲 (BB)</span>
              <input
                type="number"
                min={2}
                value={bigBlind}
                onChange={(e) => setBigBlind(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-slate-400">行动倒计时(秒, 0=不限)</span>
              <input
                type="number"
                min={0}
                max={120}
                value={actionTimeoutSec}
                onChange={(e) => setActionTimeoutSec(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">升盲间隔(手数)</span>
              <input
                type="number"
                min={2}
                max={100}
                disabled={!enableBlindEscalation}
                value={blindEscalationHands}
                onChange={(e) =>
                  setBlindEscalationHands(Number(e.target.value))
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white disabled:opacity-40"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={enableBlindEscalation}
                onChange={(e) => setEnableBlindEscalation(e.target.checked)}
                className="rounded border-slate-600 accent-emerald-500"
              />
              开启自动升盲
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={allowRebuy}
                onChange={(e) => setAllowRebuy(e.target.checked)}
                className="rounded border-slate-600 accent-emerald-500"
              />
              允许中途补码 (Rebuy)
            </label>
          </div>

          <div className="space-y-2 border-t border-slate-800 pt-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>房间密码（当前{config.hasPassword ? "已设密码" : "无密码"}）</span>
              <div className="flex gap-2">
                {(["keep", "set", "clear"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPasswordMode(m)}
                    className={`rounded px-2 py-0.5 ${
                      passwordMode === m
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {m === "keep" ? "保持" : m === "set" ? "重设" : "清除"}
                  </button>
                ))}
              </div>
            </div>
            {passwordMode === "set" && (
              <input
                type="text"
                placeholder="输入新密码"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white"
              />
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-800 px-4 py-2 text-slate-300 hover:bg-slate-700"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!canEdit}
              className="rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              保存设置
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
