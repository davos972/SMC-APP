import React, { useEffect, useRef } from "react";
import { createChart, CandlestickSeries } from "lightweight-charts";

export default function SMCChart({ candles, analysis, height = 320 }) {
    const containerRef = useRef(null);
    const chartRef = useRef(null);
    const seriesRef = useRef(null);

    useEffect(() => {
        if (!containerRef.current) return;
        const chart = createChart(containerRef.current, {
            layout: { background: { color: "#0D1117" }, textColor: "#8A94A6" },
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

        const resize = () => {
            if (containerRef.current && chart) {
                chart.applyOptions({ width: containerRef.current.clientWidth });
            }
        };
        window.addEventListener("resize", resize);
        return () => {
            window.removeEventListener("resize", resize);
            chart.remove();
            chartRef.current = null;
            seriesRef.current = null;
        };
    }, [height]);

    useEffect(() => {
        if (!seriesRef.current || !candles || candles.length === 0) return;
        const data = candles.map((c) => {
            const t = c.time;
            let time;
            if (typeof t === "number") time = t;
            else if (typeof t === "string") time = Math.floor(new Date(t).getTime() / 1000);
            else time = Math.floor(Date.now() / 1000);
            return { time, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) };
        }).sort((a, b) => a.time - b.time);
        seriesRef.current.setData(data);

        // Draw markers for sweeps & BOS lines
        if (chartRef.current && analysis) {
            const markers = [];
            (analysis.sweeps_ltf || []).forEach((s) => {
                const ts = data[Math.min(s.idx, data.length - 1)]?.time;
                if (!ts) return;
                markers.push({
                    time: ts,
                    position: s.kind === "high_sweep" ? "aboveBar" : "belowBar",
                    color: "#E0635E", shape: "circle", text: "SWEEP",
                });
            });
            (analysis.structure_ltf || []).slice(-5).forEach((e) => {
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
            try { seriesRef.current.setMarkers && seriesRef.current.setMarkers(markers); } catch (err) { console.error("setMarkers failed:", err); }
        }
        // Fit content
        chartRef.current?.timeScale().fitContent();
    }, [candles, analysis]);

    return (
        <div className="w-full bg-bg rounded-card border border-bd overflow-hidden" data-testid="smc-chart">
            <div ref={containerRef} style={{ width: "100%", height }} />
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
