import React, { useEffect, useRef, useState, useCallback } from "react";
import { createChart, CandlestickSeries, LineSeries } from "lightweight-charts";
import { AlertTriangle } from "lucide-react";

/**
 * SMC chart powered by lightweight-charts.
 * - Candles fed from MetaApi via /api/candles
 * - Order Blocks drawn as gold dashed rectangles (HTML overlay)
 * - FVG drawn as blue translucent zones (HTML overlay)
 * - Liquidity sweeps as red dot markers on the series
 * - BOS as green dashed horizontal price-lines with label
 * Shows an error overlay when candles are empty / not configured.
 */
export default function SMCChart({ candles, analysis, height = 320, errorMessage }) {
    const containerRef = useRef(null);
    const overlayRef = useRef(null);
    const chartRef = useRef(null);
    const seriesRef = useRef(null);
    const priceLinesRef = useRef([]);
    const [overlayBoxes, setOverlayBoxes] = useState([]);

    const recomputeOverlay = useCallback(() => {
        const chart = chartRef.current;
        const series = seriesRef.current;
        if (!chart || !series || !analysis || !candles || candles.length === 0) {
            setOverlayBoxes([]);
            return;
        }
        const ts = chart.timeScale();
        const dataMap = new Map();
        candles.forEach((c, i) => {
            const time = typeof c.time === "number" ? c.time : Math.floor(new Date(c.time).getTime() / 1000);
            dataMap.set(i, time);
        });

        const lastIdx = candles.length - 1;
        const boxes = [];

        // Order Blocks (gold dashed rectangles, extended forward)
        (analysis.order_blocks_htf || []).slice(-4).forEach((ob, k) => {
            const t1 = dataMap.get(Math.min(ob.start_idx, lastIdx));
            if (t1 === undefined) return;
            const x1 = ts.timeToCoordinate(t1);
            const x2 = ts.timeToCoordinate(dataMap.get(lastIdx));
            const yTop = series.priceToCoordinate(ob.top);
            const yBot = series.priceToCoordinate(ob.bottom);
            if (x1 == null || x2 == null || yTop == null || yBot == null) return;
            boxes.push({
                key: `ob-${k}`,
                left: Math.min(x1, x2),
                top: Math.min(yTop, yBot),
                width: Math.abs(x2 - x1),
                height: Math.abs(yBot - yTop),
                kind: "ob",
                label: `OB ${ob.direction === "bullish" ? "↑" : "↓"}`,
            });
        });

        // FVGs (blue translucent zones)
        (analysis.fvgs_ltf || []).slice(-6).forEach((fvg, k) => {
            const t1 = dataMap.get(Math.min(fvg.idx, lastIdx));
            if (t1 === undefined) return;
            const x1 = ts.timeToCoordinate(t1);
            const x2 = ts.timeToCoordinate(dataMap.get(lastIdx));
            const yTop = series.priceToCoordinate(fvg.top);
            const yBot = series.priceToCoordinate(fvg.bottom);
            if (x1 == null || x2 == null || yTop == null || yBot == null) return;
            boxes.push({
                key: `fvg-${k}`,
                left: Math.min(x1, x2),
                top: Math.min(yTop, yBot),
                width: Math.abs(x2 - x1),
                height: Math.abs(yBot - yTop),
                kind: "fvg",
                label: "FVG",
            });
        });

        setOverlayBoxes(boxes);
    }, [candles, analysis]);

    // Init chart once
    useEffect(() => {
        if (!containerRef.current) return;
        const chart = createChart(containerRef.current, {
            layout: {
                background: { color: "#0D1117" },
                textColor: "#8A94A6",
                attributionLogo: false,
            },
            localization: { locale: "fr-FR" },
            grid: { vertLines: { color: "#151B24" }, horzLines: { color: "#151B24" } },
            rightPriceScale: { borderColor: "#242E3D" },
            timeScale: { borderColor: "#242E3D", timeVisible: true, secondsVisible: false },
            crosshair: { mode: 0 },
            width: containerRef.current.clientWidth,
            height,
            handleScroll: true,
            handleScale: true,
        });
        chartRef.current = chart;
        const series = chart.addSeries(CandlestickSeries, {
            upColor: "#3FB68B", downColor: "#E0635E",
            borderVisible: false,
            wickUpColor: "#3FB68B", wickDownColor: "#E0635E",
        });
        seriesRef.current = series;

        const onResize = () => {
            if (containerRef.current && chartRef.current) {
                chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
            }
        };
        window.addEventListener("resize", onResize);

        const unsubRange = chart.timeScale().subscribeVisibleTimeRangeChange(recomputeOverlay);
        const unsubCrosshair = chart.subscribeCrosshairMove(recomputeOverlay);

        return () => {
            window.removeEventListener("resize", onResize);
            try { unsubRange?.(); } catch (e) { /* ignore */ }
            try { unsubCrosshair?.(); } catch (e) { /* ignore */ }
            chart.remove();
            chartRef.current = null;
            seriesRef.current = null;
        };
    }, [height, recomputeOverlay]);

    // Update data + markers + price lines when candles/analysis change
    useEffect(() => {
        const series = seriesRef.current;
        const chart = chartRef.current;
        if (!series || !chart || !candles || candles.length === 0) return;
        const data = candles.map((c) => {
            const t = c.time;
            const time = typeof t === "number" ? t : Math.floor(new Date(t).getTime() / 1000);
            return { time, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) };
        }).sort((a, b) => a.time - b.time);
        series.setData(data);

        // Clear previous price lines
        priceLinesRef.current.forEach((pl) => {
            try { series.removePriceLine(pl); } catch (e) { /* ignore */ }
        });
        priceLinesRef.current = [];

        if (analysis) {
            // Sweep markers + structure markers
            const markers = [];
            (analysis.sweeps_ltf || []).slice(-6).forEach((s) => {
                const ts = data[Math.min(s.idx, data.length - 1)]?.time;
                if (!ts) return;
                markers.push({
                    time: ts,
                    position: s.kind === "high_sweep" ? "aboveBar" : "belowBar",
                    color: "#E0635E", shape: "circle", text: "SWEEP",
                });
            });
            (analysis.structure_htf || []).slice(-3).forEach((e) => {
                const ts = data[Math.min(e.idx, data.length - 1)]?.time;
                if (!ts) return;
                markers.push({
                    time: ts,
                    position: e.direction === "bullish" ? "belowBar" : "aboveBar",
                    color: e.kind === "BOS" ? "#3FB68B" : "#E3B341",
                    shape: e.direction === "bullish" ? "arrowUp" : "arrowDown",
                    text: e.kind,
                });
            });
            try { series.setMarkers && series.setMarkers(markers); } catch (e) { console.error("setMarkers:", e); }

            // BOS as green dashed horizontal price line at the break level
            (analysis.structure_htf || []).slice(-2).forEach((e) => {
                if (e.kind !== "BOS") return;
                try {
                    const line = series.createPriceLine({
                        price: e.price,
                        color: "#3FB68B",
                        lineWidth: 1,
                        lineStyle: 2, // dashed
                        axisLabelVisible: true,
                        title: `BOS ${e.direction === "bullish" ? "↑" : "↓"}`,
                    });
                    priceLinesRef.current.push(line);
                } catch (err) { /* unsupported */ }
            });

            // Premium/Discount mid as gold dotted line
            const pd = analysis.premium_discount;
            if (pd?.mid) {
                try {
                    const line = series.createPriceLine({
                        price: pd.mid,
                        color: "#E3B341",
                        lineWidth: 1,
                        lineStyle: 3, // dotted
                        axisLabelVisible: false,
                        title: "50% (P/D)",
                    });
                    priceLinesRef.current.push(line);
                } catch (err) { /* ignore */ }
            }
        }

        chart.timeScale().fitContent();
        recomputeOverlay();
    }, [candles, analysis, recomputeOverlay]);

    const showError = errorMessage || (!candles || candles.length === 0);

    return (
        <div className="w-full bg-bg rounded-card border border-bd overflow-hidden" data-testid="smc-chart">
            <div className="relative" style={{ height }}>
                <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
                <div ref={overlayRef} className="absolute inset-0 pointer-events-none" style={{ height }}>
                    {overlayBoxes.map((b) => (
                        <div
                            key={b.key}
                            data-testid={`smc-zone-${b.kind}`}
                            style={{
                                position: "absolute",
                                left: `${b.left}px`,
                                top: `${b.top}px`,
                                width: `${b.width}px`,
                                height: `${b.height}px`,
                                border: b.kind === "ob"
                                    ? "1.5px dashed #E3B341"
                                    : "1.5px solid rgba(59,130,246,0.6)",
                                background: b.kind === "ob"
                                    ? "rgba(227,179,65,0.10)"
                                    : "rgba(59,130,246,0.12)",
                                borderRadius: b.kind === "fvg" ? "4px" : "2px",
                            }}
                        >
                            <span style={{
                                position: "absolute", top: -16, left: 2,
                                fontSize: 10, fontWeight: 700,
                                color: b.kind === "ob" ? "#E3B341" : "#60A5FA",
                                whiteSpace: "nowrap",
                            }}>{b.label}</span>
                        </div>
                    ))}
                </div>
                {showError && (
                    <div className="absolute inset-0 flex items-center justify-center bg-bg/85 backdrop-blur-sm" data-testid="smc-chart-empty">
                        <div className="max-w-[80%] text-center px-4 py-3 rounded-xl border border-bd bg-panel">
                            <AlertTriangle className="w-6 h-6 text-gold mx-auto mb-2" />
                            <div className="text-sm font-semibold text-text-primary">
                                {errorMessage || "Aucune bougie chargée"}
                            </div>
                            <div className="text-xs text-text-secondary mt-1">
                                {errorMessage
                                    ? "Vérifie ta connexion MetaApi dans Réglages."
                                    : "Vérifie ta connexion MetaApi puis recharge."}
                            </div>
                        </div>
                    </div>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-4 px-3 py-2 border-t border-bd text-xs text-text-secondary">
                <Legend color="#E3B341" dashed label="Order Block" />
                <Legend color="#3B82F6" label="FVG" />
                <Legend color="#E0635E" dot label="Sweep" />
                <Legend color="#3FB68B" dashed label="BOS" />
            </div>
        </div>
    );
}

function Legend({ color, label, dashed, dot }) {
    return (
        <div className="flex items-center gap-1.5">
            {dot ? (
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
            ) : (
                <span
                    className="w-5 h-2.5 rounded-sm"
                    style={dashed
                        ? { border: `1.5px dashed ${color}` }
                        : { background: `${color}33`, border: `1px solid ${color}66` }}
                />
            )}
            <span>{label}</span>
        </div>
    );
}
