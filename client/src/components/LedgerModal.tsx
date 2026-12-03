import { X } from "lucide-react";
import type { RoomLedgerView } from "@holdem/shared";

interface LedgerModalProps {
  ledger: RoomLedgerView | null;
  loading: boolean;
  onClose: () => void;
}

export function LedgerModal({ ledger, loading, onClose }: LedgerModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-white">房间战绩与筹码流水</h2>
            <p className="text-xs text-slate-400">
              实时记录带入、补码及每手净盈亏
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {loading && !ledger ? (
            <div className="py-10 text-center text-sm text-slate-400">
              正在加载流水...
            </div>
          ) : !ledger ? (
            <div className="py-10 text-center text-sm text-slate-400">
              暂无流水记录
            </div>
          ) : (
            <>
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  玩家盈亏榜
                </h3>
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-slate-800/70 text-slate-300">
                      <tr>
                        <th className="px-3 py-2">玩家</th>
                        <th className="px-3 py-2 text-right">总带入</th>
                        <th className="px-3 py-2 text-right">当前筹码</th>
                        <th className="px-3 py-2 text-right">净盈亏</th>
                        <th className="px-3 py-2 text-right">胜/局</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {ledger.summary.map((row) => (
                        <tr key={row.playerId} className="hover:bg-slate-800/40">
                          <td className="px-3 py-2 font-medium text-slate-100">
                            {row.nickname}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-300">
                            {row.totalBuyIn}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-100 font-medium">
                            {row.currentChips}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-semibold ${
                              row.netProfit > 0
                                ? "text-emerald-400"
                                : row.netProfit < 0
                                  ? "text-rose-400"
                                  : "text-slate-400"
                            }`}
                          >
                            {row.netProfit > 0
                              ? `+${row.netProfit}`
                              : row.netProfit}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-400">
                            {row.handsWon}/{row.handsPlayed}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  近期流水明细（最新在前）
                </h3>
                {ledger.entries.length === 0 ? (
                  <p className="text-xs text-slate-500">暂无明细</p>
                ) : (
                  <div className="space-y-2">
                    {ledger.entries.slice(0, 40).map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-slate-300">
                          <span className="font-medium">
                            {entry.handNumber ? `第 ${entry.handNumber} 局 · ` : ""}
                            {entry.summary}
                          </span>
                          <span className="shrink-0 text-[11px] text-slate-500">
                            {new Date(entry.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        {entry.deltas.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {entry.deltas.map((d) => (
                              <span
                                key={`${entry.id}-${d.playerId}`}
                                className={`rounded px-1.5 py-0.5 text-[11px] ${
                                  d.delta > 0
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : d.delta < 0
                                      ? "bg-rose-500/15 text-rose-300"
                                      : "bg-slate-800 text-slate-400"
                                }`}
                              >
                                {d.nickname}{" "}
                                {d.delta > 0 ? `+${d.delta}` : d.delta}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
