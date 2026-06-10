import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Play, History as HistoryIcon } from "lucide-react";
import SegmentedControl from "../components/SegmentedControl";
import { endpoints } from "../api/client";
import { fmtMoney, fmtPct, fmtPrice, fmtDate, fmtTime } from "../lib/format";

export default function Backtest({ settings }) {
    const [from, setFrom] = useState(() => new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
    const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
    const today = new Date().toISOString().slice(0, 10);
    const [mode, setMode] = useState(settings?.trading_mode || "intraday");
    const [spread, setSpread] = useState(settings?.default_spread_points || 25);
    const [current, setCurrent] = useState(null);
    const [polling, setPolling] = useState(false);
    const [history, setHistory] = useState([]);
    const [selectedTrade, setSelectedTrade] = useState(null);

    useEffect(() => {
        endpoints.listBacktests().then(({ data }) => setHistory(data || [])).catch(() => {});
    }, []);

    useEffect(() => {
        if (!polling || !current?.id) return;
        const t = setInterval(async () => {
            try {
                const { data } = await endpoints.getBacktest(current.id);
                setCurrent(data);
                if (data.status === "done" || data.status === "error") {
                    setPolling(false);
                    endpoints.listBacktests().then(({ data }) => setHistory(data || []));
                    if (data.status === "done") toast.success("Backtest terminé");
                    if (data.status === "error") toast.error(data.error || "Erreur backtest");
                }
            } catch (e) { /* ignore */ }
        }, 1500);
        return () => clearInterval(t);
    }, [polling, current?.id]);

    const onStart = async () => {
        try {
            const { data } = await endpoints.startBacktest({
                symbol: "XAUUSD",
                start_date: from,
                end_date: to,
                mode,
                spread_points: Number(spread),
            });
            setCurrent({ ...data, progress: 0, status: "pending", trades: [], metrics: {}, equity_curve: [] });
            setPolling(true);
            toast("Backtest lancé…");
        } catch (e) {
            toast.error("Impossible de lancer le backtest");
        }
    };

    return (
        <div className="space-y-4 animate-fade-in" data-testid="backtest-page">
            <div className="bg-panel border border-bd rounded-card p-4 space-y-4">
                <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary">
                    Nouveau backtest
                </div>

                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label className="text-[10px] uppercase tracking-widest text-text-secondary font-bold">Du</label>
                        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} max={today}
                            className="num w-full mt-1 bg-bg border border-bd rounded-xl px-3 py-3 text-sm focus:border-gold focus:outline-none"
                            data-testid="backtest-from" />
                    </div>
                    <div>
                        <label className="text-[10px] uppercase tracking-widest text-text-secondary font-bold">Au</label>
                        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} max={today}
                            className="num w-full mt-1 bg-bg border border-bd rounded-xl px-3 py-3 text-sm focus:border-gold focus:outline-none"
                            data-testid="backtest-to" />
                    </div>
                </div>

                <div>
                    <label className="text-[10px] uppercase tracking-widest text-text-secondary font-bold">Configuration</label>
                    <SegmentedControl
                        value={mode}
                        onChange={setMode}
                        options={[
                            { value: "intraday", label: "Intraday (H1 → M5)" },
                            { value: "scalping", label: "Scalping (M15 → M1)" },
                        ]}
                        testid="backtest-mode"
                    />
                </div>

                <div>
                    <label className="text-[10px] uppercase tracking-widest text-text-secondary font-bold">Spread moyen simulé</label>
                    <div className="relative mt-1">
                        <input type="number" value={spread} onChange={(e) => setSpread(e.target.value)} min="0"
                            className="num w-full bg-bg border border-bd rounded-xl px-3 py-3 text-sm focus:border-gold focus:outline-none"
                            data-testid="backtest-spread" />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary text-sm">points</span>
                    </div>
                </div>

                <button onClick={onStart} disabled={polling}
                    className="w-full py-3.5 bg-gold text-bg font-bold rounded-xl text-center hover:brightness-110 transition-all disabled:opacity-60 flex items-center justify-center gap-2"
                    data-testid="run-backtest-button">
                    <Play className="w-4 h-4" fill="currentColor" />
                    <span>{polling ? "En cours…" : "Lancer le backtest"}</span>
                </button>

                {current && (
                    <div className="space-y-2 pt-2 border-t border-bd" data-testid="backtest-progress">
                        <div className="flex items-center justify-between text-xs">
                            <span className="text-text-secondary uppercase tracking-widest font-bold">
                                {current.status === "running" ? "Progression" : current.status}
                            </span>
                            <span className="num">{current.progress?.toFixed(0) || 0}%</span>
                        </div>
                        <div className="w-full h-2 bg-bg rounded-full overflow-hidden">
                            <div className="h-full bg-gold transition-all" style={{ width: `${current.progress || 0}%` }} />
                        </div>
                        {current.error && <div className="text-sm text-red mt-2">{current.error}</div>}
                    </div>
                )}
            </div>

            {/* Results */}
            {current?.status === "done" && (
                <Results bt={current} onSelectTrade={setSelectedTrade} />
            )}

            {selectedTrade && (
                <div className="bg-panel border border-bd rounded-card p-4" data-testid="trade-detail">
                    <div className="flex items-center justify-between mb-2">
                        <div className="font-semibold">Détail du trade</div>
                        <button onClick={() => setSelectedTrade(null)} className="text-text-secondary text-sm hover:text-text-primary">Fermer</button>
                    </div>
                    <div className="text-sm text-text-secondary leading-relaxed">{selectedTrade.reason}</div>
                    <div className="grid grid-cols-2 gap-3 mt-3 text-sm">
                        <div><span className="text-text-secondary">Entrée: </span><span className="num">{fmtPrice(selectedTrade.entry)}</span></div>
                        <div><span className="text-text-secondary">Sortie: </span><span className="num">{fmtPrice(selectedTrade.exit_price)}</span></div>
                        <div><span className="text-text-secondary">SL: </span><span className="num text-red">{fmtPrice(selectedTrade.sl)}</span></div>
                        <div><span className="text-text-secondary">TP: </span><span className="num text-green">{fmtPrice(selectedTrade.tp)}</span></div>
                    </div>
                </div>
            )}

            {/* History */}
            {history.length > 0 && (
                <div className="bg-panel border border-bd rounded-card p-4">
                    <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary mb-3 flex items-center gap-2">
                        <HistoryIcon className="w-4 h-4" /> Historique des backtests
                    </div>
                    <div className="space-y-2" data-testid="backtest-history">
                        {history.map((h) => (
                            <div key={h.id} className="flex items-center justify-between py-2 border-b border-bd last:border-0">
                                <div className="text-sm">
                                    <div>{fmtDate(h.start_date)} → {fmtDate(h.end_date)}</div>
                                    <div className="text-xs text-text-secondary">{h.mode} · {h.symbol}</div>
                                </div>
                                <span className={`text-xs px-2 py-1 rounded-md ${
                                    h.status === "done" ? "bg-green/15 text-green" :
                                    h.status === "error" ? "bg-red/15 text-red" :
                                    "bg-gold/15 text-gold"
                                }`}>{h.status}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="text-xs text-text-secondary italic px-2 text-center" data-testid="backtest-disclaimer">
                Les performances passées ne préjugent pas des performances futures.
            </div>
        </div>
    );
}

function Results({ bt, onSelectTrade }) {
    const m = bt.metrics || {};
    return (
        <>
            <div className="bg-panel border border-bd rounded-card p-4">
                <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary mb-3">
                    Résultats
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <MetricCard label="Trades" value={m.trades_count} />
                    <MetricCard label="Winrate" value={fmtPct(m.winrate)} accent="positive" />
                    <MetricCard label="Profit Factor" value={(m.profit_factor || 0).toFixed(2)} />
                    <MetricCard label="RR moyen" value={`1:${(m.avg_rr || 0).toFixed(2)}`} />
                    <MetricCard label="Drawdown max" value={fmtPct(m.max_drawdown_pct)} accent="negative" />
                    <MetricCard label="P&L total" value={m.total_pnl?.toFixed(2)} accent={m.total_pnl > 0 ? "positive" : "negative"} />
                </div>
                <EquityCurve curve={bt.equity_curve || []} />
            </div>

            <div className="bg-panel border border-bd rounded-card p-4">
                <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary mb-3">
                    Trades ({bt.trades?.length || 0})
                </div>
                <div className="space-y-1 max-h-96 overflow-y-auto">
                    {(bt.trades || []).slice(0, 100).map((t) => (
                        <button
                            key={t.id}
                            onClick={() => onSelectTrade(t)}
                            data-testid="backtest-trade-row"
                            className="w-full text-left flex items-center gap-3 py-2 px-2 rounded-lg hover:bg-bd/40 transition-colors"
                        >
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                t.side === "buy" ? "bg-green/15 text-green" : "bg-red/15 text-red"
                            }`}>
                                {t.side.toUpperCase()}
                            </span>
                            <span className="text-xs text-text-secondary num flex-1 truncate">{fmtDate(t.entry_time)}</span>
                            <span className={`text-xs num font-bold ${t.pnl >= 0 ? "text-green" : "text-red"}`}>
                                {t.pnl >= 0 ? "+" : ""}{t.pnl.toFixed(2)}
                            </span>
                        </button>
                    ))}
                </div>
            </div>
        </>
    );
}

function MetricCard({ label, value, accent = "default" }) {
    const colors = { positive: "text-green", negative: "text-red", default: "text-text-primary" };
    return (
        <div className="bg-bg rounded-xl border border-bd p-3">
            <div className="text-[9px] uppercase font-bold tracking-widest text-text-secondary">{label}</div>
            <div className={`num text-lg font-bold mt-1 ${colors[accent]}`}>{value ?? "—"}</div>
        </div>
    );
}

function EquityCurve({ curve }) {
    if (!curve || curve.length < 2) return null;
    const min = Math.min(...curve.map((p) => p.equity));
    const max = Math.max(...curve.map((p) => p.equity));
    const range = max - min || 1;
    const W = 320, H = 80;
    const points = curve.map((p, i) => {
        const x = (i / (curve.length - 1)) * W;
        const y = H - ((p.equity - min) / range) * H;
        return `${x},${y}`;
    }).join(" ");
    return (
        <div className="mt-4">
            <div className="text-[10px] uppercase font-bold tracking-widest text-text-secondary mb-2">Courbe d&apos;équité</div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-20" data-testid="equity-curve">
                <polyline points={points} fill="none" stroke="#E3B341" strokeWidth="2" />
            </svg>
        </div>
    );
}
