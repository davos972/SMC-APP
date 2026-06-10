"""Backtest engine — uses the SHARED SMC module to replay strategy on historical candles."""
from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from smc import analyze


def _aggregate(candles_m1: List[Dict], minutes: int) -> List[Dict]:
    """Aggregate M1 candles into higher timeframe by grouping `minutes` consecutive bars."""
    out: List[Dict] = []
    bucket: List[Dict] = []
    for c in candles_m1:
        bucket.append(c)
        if len(bucket) >= minutes:
            out.append({
                "time": bucket[0]["time"],
                "open": bucket[0]["open"],
                "high": max(b["high"] for b in bucket),
                "low": min(b["low"] for b in bucket),
                "close": bucket[-1]["close"],
            })
            bucket = []
    return out


TF_MIN = {"M1": 1, "M5": 5, "M15": 15, "M30": 30, "H1": 60, "H4": 240}


async def run_backtest(req: Dict[str, Any], candles_m1: List[Dict],
                        on_progress=None, settings: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Run a backtest replay.

    `candles_m1`: full M1 candle history covering the date range.
    `on_progress`: async callable(percent: float).
    """
    settings = settings or {}
    mode = req.get("mode", "intraday")
    htf = settings.get("intraday_htf", "H1") if mode == "intraday" else settings.get("scalping_htf", "M15")
    ltf = settings.get("intraday_ltf", "M5") if mode == "intraday" else settings.get("scalping_ltf", "M1")
    min_rr = float(settings.get("min_rr", 2.0))
    fractal_n = int(settings.get("fractal_n", 3))
    spread_points = float(req.get("spread_points", 25))
    # XAUUSD: 1 point = 0.01 typically. Treat spread as price units (points).
    spread_price = spread_points * 0.01

    if not candles_m1:
        return {"trades": [], "metrics": {}, "equity_curve": []}

    htf_minutes = TF_MIN.get(htf, 60)
    ltf_minutes = TF_MIN.get(ltf, 5)

    trades: List[Dict[str, Any]] = []
    equity = 10000.0
    equity_curve: List[Dict[str, Any]] = [{"time": candles_m1[0]["time"], "equity": equity}]

    # Walk forward in LTF candles, building rolling windows
    htf_candles = _aggregate(candles_m1, htf_minutes)
    ltf_candles = _aggregate(candles_m1, ltf_minutes)

    open_trade: Optional[Dict[str, Any]] = None
    step = max(1, len(ltf_candles) // 200)  # progress steps

    for i in range(60, len(ltf_candles)):
        # progress callback
        if on_progress and i % step == 0:
            try:
                await on_progress(min(100.0, i / len(ltf_candles) * 100.0))
            except Exception:
                pass
            await asyncio.sleep(0)

        ltf_window = ltf_candles[max(0, i - 200): i + 1]
        # find HTF candles up to the current LTF time
        cur_time = ltf_candles[i]["time"]
        htf_window = [c for c in htf_candles if c["time"] <= cur_time][-100:]
        if len(htf_window) < 30:
            continue

        # check open trade for SL/TP hit using current LTF candle range
        c = ltf_candles[i]
        if open_trade:
            if open_trade["side"] == "buy":
                if c["low"] <= open_trade["sl"]:
                    pnl = (open_trade["sl"] - open_trade["entry"]) - spread_price
                    open_trade.update(exit_time=c["time"], exit_price=open_trade["sl"], pnl=pnl, result="loss")
                    trades.append(open_trade)
                    equity += pnl * 100  # 1 lot ~ 100 per dollar
                    equity_curve.append({"time": c["time"], "equity": equity})
                    open_trade = None
                elif c["high"] >= open_trade["tp"]:
                    pnl = (open_trade["tp"] - open_trade["entry"]) - spread_price
                    open_trade.update(exit_time=c["time"], exit_price=open_trade["tp"], pnl=pnl, result="win")
                    trades.append(open_trade)
                    equity += pnl * 100
                    equity_curve.append({"time": c["time"], "equity": equity})
                    open_trade = None
            else:
                if c["high"] >= open_trade["sl"]:
                    pnl = (open_trade["entry"] - open_trade["sl"]) - spread_price
                    open_trade.update(exit_time=c["time"], exit_price=open_trade["sl"], pnl=pnl, result="loss")
                    trades.append(open_trade)
                    equity += pnl * 100
                    equity_curve.append({"time": c["time"], "equity": equity})
                    open_trade = None
                elif c["low"] <= open_trade["tp"]:
                    pnl = (open_trade["entry"] - open_trade["tp"]) - spread_price
                    open_trade.update(exit_time=c["time"], exit_price=open_trade["tp"], pnl=pnl, result="win")
                    trades.append(open_trade)
                    equity += pnl * 100
                    equity_curve.append({"time": c["time"], "equity": equity})
                    open_trade = None

        if open_trade:
            continue  # one position at a time

        # Look for new signal
        result = analyze(htf_window, ltf_window, fractal_n=fractal_n, min_rr=min_rr)
        sig = result.get("signal")
        if sig:
            open_trade = {
                "id": str(uuid.uuid4()),
                "side": sig["side"],
                "entry_time": c["time"],
                "entry": sig["entry"] + (spread_price if sig["side"] == "buy" else -spread_price),
                "sl": sig["sl"],
                "tp": sig["tp"],
                "rr": sig["rr"],
                "reason": sig["reason"],
                "exit_time": "",
                "exit_price": 0.0,
                "pnl": 0.0,
                "result": "be",
            }

    if on_progress:
        try:
            await on_progress(100.0)
        except Exception:
            pass

    # Metrics
    wins = [t for t in trades if t["result"] == "win"]
    losses = [t for t in trades if t["result"] == "loss"]
    total_pnl = sum(t["pnl"] for t in trades)
    win_pnl = sum(t["pnl"] for t in wins)
    loss_pnl = sum(t["pnl"] for t in losses)
    profit_factor = (win_pnl / abs(loss_pnl)) if loss_pnl != 0 else (float("inf") if win_pnl > 0 else 0.0)
    winrate = (len(wins) / len(trades) * 100) if trades else 0.0
    avg_rr = (sum(t["rr"] for t in trades) / len(trades)) if trades else 0.0

    # Drawdown
    peak = equity_curve[0]["equity"] if equity_curve else 10000.0
    max_dd = 0.0
    for p in equity_curve:
        peak = max(peak, p["equity"])
        dd = (peak - p["equity"]) / peak * 100 if peak > 0 else 0
        max_dd = max(max_dd, dd)

    return {
        "trades": trades,
        "metrics": {
            "trades_count": len(trades),
            "wins": len(wins),
            "losses": len(losses),
            "winrate": round(winrate, 2),
            "profit_factor": round(profit_factor, 2) if profit_factor != float("inf") else 999.0,
            "avg_rr": round(avg_rr, 2),
            "total_pnl": round(total_pnl, 2),
            "max_drawdown_pct": round(max_dd, 2),
            "final_equity": round(equity, 2),
        },
        "equity_curve": equity_curve,
    }
