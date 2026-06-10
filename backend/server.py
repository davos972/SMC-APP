"""GoldFlow SMC — FastAPI backend.

Phase 1+2 MVP: settings, MetaApi connection (with degraded mode), SMC signal engine,
journal des signaux, notifications, backtest, news (Forex Factory), risk preview,
sessions.
"""
from __future__ import annotations

import asyncio
import logging
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import APIRouter, BackgroundTasks, FastAPI, HTTPException, Body
from pydantic import BaseModel, Field
from starlette.middleware.cors import CORSMiddleware

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

import backtest as bt_engine  # noqa: E402
import news as news_engine  # noqa: E402
import sessions as sess  # noqa: E402
import store  # noqa: E402
from metaapi_client import (  # noqa: E402
    MetaApiConnectionError,
    MetaApiNotConfiguredError,
    metaapi_client,
)
from smc import analyze  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("goldflow")


app = FastAPI(title="GoldFlow SMC")
api = APIRouter(prefix="/api")


# ---------------- bootstrap ----------------

@app.on_event("startup")
async def _on_startup() -> None:
    s = await store.get_settings()
    if s.get("metaapi_token") and s.get("metaapi_account_id"):
        try:
            await metaapi_client.configure(s["metaapi_token"], s["metaapi_account_id"])
        except Exception as e:
            logger.warning("MetaApi configure failed: %s", e)


@app.on_event("shutdown")
async def _on_shutdown() -> None:
    await metaapi_client.disconnect()


# ---------------- root ----------------

@api.get("/")
async def root() -> Dict[str, str]:
    return {"app": "GoldFlow SMC", "status": "ok"}


@api.get("/health")
async def health() -> Dict[str, Any]:
    s = await store.get_settings()
    state = await store.get_bot_state()
    return {
        "ok": True,
        "configured": metaapi_client.is_configured(),
        "metaapi": metaapi_client.get_status(),
        "bot": {"running": state.get("running", False), "stop_reason": state.get("stop_reason")},
        "signal_only_mode": s.get("signal_only_mode", True),
    }


# ---------------- settings ----------------

class SettingsPayload(BaseModel):
    updates: Dict[str, Any]


@api.get("/settings")
async def get_settings() -> Dict[str, Any]:
    s = await store.get_settings()
    # mask token
    if s.get("metaapi_token"):
        s["metaapi_token_masked"] = "•" * 8 + s["metaapi_token"][-4:]
    s.pop("metaapi_token", None)
    return s


@api.put("/settings")
async def put_settings(payload: SettingsPayload) -> Dict[str, Any]:
    updates = payload.updates or {}
    # Validation guardrails
    if "account_type" in updates and updates["account_type"] == "real":
        if not updates.get("real_confirmed"):
            raise HTTPException(status_code=400, detail="Le passage en compte réel nécessite real_confirmed=true.")
    # Don't store empty token (avoid wiping)
    if "metaapi_token" in updates and not updates["metaapi_token"]:
        updates.pop("metaapi_token")
    new_settings = await store.update_settings(updates)
    # Reconfigure MetaApi if creds changed
    if updates.get("metaapi_token") or updates.get("metaapi_account_id"):
        token = new_settings.get("metaapi_token") or ""
        acc = new_settings.get("metaapi_account_id") or ""
        if token and acc:
            await metaapi_client.configure(token, acc)
    # Return masked
    new_settings.pop("metaapi_token", None)
    return new_settings


# ---------------- metaapi status ----------------

@api.get("/metaapi/status")
async def metaapi_status() -> Dict[str, Any]:
    return metaapi_client.get_status()


@api.post("/metaapi/test-connection")
async def metaapi_test_connection() -> Dict[str, Any]:
    if not metaapi_client.is_configured():
        return {"ok": False, "configured": False, "error": "MetaApi non configuré."}
    try:
        info = await metaapi_client.get_account_information()
        return {"ok": True, "configured": True, "account": info}
    except MetaApiConnectionError as e:
        return {"ok": False, "configured": True, "error": str(e)}
    except Exception as e:
        return {"ok": False, "configured": True, "error": str(e)}


# ---------------- account / positions / prices ----------------

@api.get("/account")
async def get_account() -> Dict[str, Any]:
    if not metaapi_client.is_configured():
        return {"configured": False, "error": "MetaApi non configuré."}
    try:
        info = await metaapi_client.get_account_information()
        return {"configured": True, "data": info}
    except MetaApiConnectionError as e:
        return {"configured": True, "error": str(e)}


@api.get("/positions")
async def get_positions() -> Dict[str, Any]:
    if not metaapi_client.is_configured():
        return {"configured": False, "data": []}
    try:
        positions = await metaapi_client.get_positions()
        return {"configured": True, "data": positions}
    except MetaApiConnectionError as e:
        return {"configured": True, "data": [], "error": str(e)}


@api.get("/price/{symbol}")
async def get_price(symbol: str) -> Dict[str, Any]:
    if not metaapi_client.is_configured():
        return {"configured": False, "error": "MetaApi non configuré."}
    try:
        p = await metaapi_client.get_symbol_price(symbol)
        return {"configured": True, "data": p}
    except MetaApiConnectionError as e:
        return {"configured": True, "error": str(e)}


@api.get("/candles/{symbol}")
async def get_candles(symbol: str, timeframe: str = "M5", limit: int = 200) -> Dict[str, Any]:
    if not metaapi_client.is_configured():
        return {"configured": False, "data": []}
    try:
        candles = await metaapi_client.get_candles(symbol, timeframe, None, min(limit, 1000))
        return {"configured": True, "data": candles}
    except MetaApiConnectionError as e:
        return {"configured": True, "data": [], "error": str(e)}


# ---------------- bot start/stop ----------------

class BotStartPayload(BaseModel):
    pass


@api.post("/bot/start")
async def bot_start() -> Dict[str, Any]:
    s = await store.get_settings()
    if not metaapi_client.is_configured():
        # Allow start in signal-only with degraded data? No: require MetaApi
        await store.set_bot_state({"running": False, "stop_reason": "no_metaapi"})
        await _notify("warning", "bot_stop", "Démarrage impossible",
                      "MetaApi n'est pas configuré. Ajoute ton token dans Réglages.")
        return {"running": False, "error": "MetaApi non configuré."}
    await store.set_bot_state({
        "running": True, "stop_reason": None,
        "last_status_change": datetime.now(timezone.utc).isoformat(),
    })
    await _notify("success", "bot_stop", "Bot démarré",
                  "Le bot est en marche. Mode " + ("Signal" if s.get("signal_only_mode") else "Exécution") + ".")
    return {"running": True, "stop_reason": None}


@api.post("/bot/stop")
async def bot_stop() -> Dict[str, Any]:
    await store.set_bot_state({
        "running": False, "stop_reason": "manual",
        "last_status_change": datetime.now(timezone.utc).isoformat(),
    })
    await _notify("info", "bot_stop", "Bot arrêté", "Arrêt manuel du bot.")
    return {"running": False, "stop_reason": "manual"}


@api.get("/bot/state")
async def bot_state() -> Dict[str, Any]:
    state = await store.get_bot_state()
    s = await store.get_settings()
    # session info
    now = datetime.now(timezone.utc)
    info = sess.is_in_session(now, s)
    rail = sess.session_rail_segments(s, now)
    # Determine effective status
    effective = "stopped"
    if state.get("running"):
        if not info["in_session"]:
            effective = "out_of_session"
        else:
            effective = "active"
    state["effective_status"] = effective
    state["session"] = info
    state["rail"] = rail
    state["signal_only_mode"] = s.get("signal_only_mode", True)
    state["trading_mode"] = s.get("trading_mode", "intraday")
    state["max_consec_losses"] = s.get("max_consec_losses", 3)
    state["max_drawdown_pct"] = s.get("max_drawdown_pct", 3.0)
    return state


# ---------------- analysis / signals ----------------

@api.post("/analysis/run")
async def run_analysis(symbol: str = Body(default="XAUUSD", embed=True),
                       persist: bool = Body(default=False, embed=True)) -> Dict[str, Any]:
    s = await store.get_settings()
    mode = s.get("trading_mode", "intraday")
    htf = s.get("intraday_htf" if mode == "intraday" else "scalping_htf", "H1")
    ltf = s.get("intraday_ltf" if mode == "intraday" else "scalping_ltf", "M5")

    if not metaapi_client.is_configured():
        return {"configured": False, "error": "MetaApi non configuré.", "result": None}

    try:
        htf_candles = await metaapi_client.get_candles(symbol, htf, None, 300)
        ltf_candles = await metaapi_client.get_candles(symbol, ltf, None, 300)
    except MetaApiConnectionError as e:
        return {"configured": True, "error": str(e), "result": None}

    result = analyze(htf_candles, ltf_candles,
                     fractal_n=int(s.get("fractal_n", 3)),
                     min_rr=float(s.get("min_rr", 2.0)))

    if persist:
        sig = result.get("signal")
        rec = {
            "id": str(uuid.uuid4()),
            "symbol": symbol,
            "timeframe": ltf,
            "side": sig["side"] if sig else "buy",
            "status": "accepted" if sig else "rejected",
            "reason": (sig["reason"] if sig else result.get("reject_reason", "Setup invalide")),
            "rr": sig["rr"] if sig else None,
            "entry": sig["entry"] if sig else None,
            "sl": sig["sl"] if sig else None,
            "tp": sig["tp"] if sig else None,
            "time": datetime.now(timezone.utc).isoformat(),
        }
        await store.add_signal(rec)

    return {"configured": True, "result": result, "mode": mode, "htf": htf, "ltf": ltf}


@api.get("/signals")
async def get_signals(limit: int = 50) -> List[Dict[str, Any]]:
    return await store.list_signals(limit)


@api.delete("/signals")
async def delete_signals() -> Dict[str, Any]:
    await store.clear_signals()
    return {"ok": True}


# ---------------- notifications ----------------

async def _notify(ntype: str, category: str, title: str, message: str) -> None:
    n = {
        "id": str(uuid.uuid4()),
        "type": ntype, "category": category,
        "title": title, "message": message,
        "time": datetime.now(timezone.utc).isoformat(),
        "read": False,
    }
    await store.add_notification(n)


@api.get("/notifications")
async def list_notifications(limit: int = 50) -> Dict[str, Any]:
    items = await store.list_notifications(limit)
    count = await store.unread_count()
    return {"items": items, "unread": count}


@api.post("/notifications/read-all")
async def read_all_notifications() -> Dict[str, Any]:
    await store.mark_all_read()
    return {"ok": True}


# ---------------- news ----------------

@api.get("/news")
async def get_news(currency: str = "USD") -> Dict[str, Any]:
    s = await store.get_settings()
    data = await news_engine.fetch_calendar(currency=currency)
    # Compute pause status
    pause = news_engine.is_in_news_pause(
        data.get("events", []),
        int(s.get("news_minutes_before", 30)),
        int(s.get("news_minutes_after", 30)),
    )
    data["pause"] = pause
    return data


# ---------------- backtests ----------------

class BacktestPayload(BaseModel):
    symbol: str = "XAUUSD"
    start_date: str
    end_date: str
    mode: str = "intraday"
    spread_points: float = 25.0


@api.post("/backtest")
async def start_backtest(payload: BacktestPayload, background_tasks: BackgroundTasks) -> Dict[str, Any]:
    bt_id = str(uuid.uuid4())
    bt = {
        "id": bt_id,
        "status": "pending",
        "progress": 0.0,
        "symbol": payload.symbol,
        "start_date": payload.start_date,
        "end_date": payload.end_date,
        "mode": payload.mode,
        "spread_points": payload.spread_points,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "trades": [],
        "metrics": {},
        "equity_curve": [],
    }
    await store.save_backtest(bt)
    background_tasks.add_task(_run_backtest_task, bt_id, payload.model_dump())
    return {"id": bt_id, "status": "pending"}


async def _run_backtest_task(bt_id: str, req: Dict[str, Any]) -> None:
    bt = await store.get_backtest(bt_id)
    if not bt:
        return
    s = await store.get_settings()
    bt["status"] = "running"
    bt["progress"] = 0.0
    await store.save_backtest(bt)

    # Fetch M1 candles for the date range
    if not metaapi_client.is_configured():
        bt["status"] = "error"
        bt["error"] = "MetaApi non configuré — impossible de récupérer l'historique."
        bt["finished_at"] = datetime.now(timezone.utc).isoformat()
        await store.save_backtest(bt)
        await _notify("error", "bot_stop", "Backtest échoué", bt["error"])
        return

    try:
        # Fetch M1 history in chunks (limit 1000 per call)
        from datetime import datetime as dt
        start_dt = dt.fromisoformat(req["start_date"]).replace(tzinfo=timezone.utc)
        end_dt = dt.fromisoformat(req["end_date"]).replace(tzinfo=timezone.utc)
        all_candles: List[Dict[str, Any]] = []
        cursor = end_dt
        safety = 0
        while cursor > start_dt and safety < 300:
            chunk = await metaapi_client.get_candles(req["symbol"], "1m", cursor, 1000)
            if not chunk:
                break
            all_candles = chunk + all_candles
            # Step cursor backwards
            try:
                oldest = chunk[0].get("time") or chunk[0].get("brokerTime")
                cursor = dt.fromisoformat(str(oldest).replace("Z", "+00:00"))
            except Exception:
                break
            safety += 1
        # Filter to range and sort
        candles_filtered: List[Dict[str, Any]] = []
        for c in all_candles:
            t = c.get("time") or c.get("brokerTime")
            try:
                td = dt.fromisoformat(str(t).replace("Z", "+00:00"))
            except Exception:
                continue
            if start_dt <= td <= end_dt:
                candles_filtered.append({
                    "time": td.isoformat(), "open": float(c["open"]),
                    "high": float(c["high"]), "low": float(c["low"]),
                    "close": float(c["close"]),
                })
        candles_filtered.sort(key=lambda x: x["time"])

        async def on_progress(pct: float) -> None:
            cur = await store.get_backtest(bt_id)
            if cur:
                cur["progress"] = round(pct, 1)
                cur["status"] = "running"
                await store.save_backtest(cur)

        result = await bt_engine.run_backtest(req, candles_filtered, on_progress=on_progress, settings=s)
        bt["status"] = "done"
        bt["progress"] = 100.0
        bt["trades"] = result["trades"]
        bt["metrics"] = result["metrics"]
        bt["equity_curve"] = result["equity_curve"]
        bt["finished_at"] = datetime.now(timezone.utc).isoformat()
        await store.save_backtest(bt)
        await _notify("success", "bot_stop", "Backtest terminé",
                      f"{result['metrics'].get('trades_count', 0)} trades · "
                      f"winrate {result['metrics'].get('winrate', 0)}%")
    except Exception as e:
        logger.exception("Backtest failed")
        bt["status"] = "error"
        bt["error"] = str(e)
        bt["finished_at"] = datetime.now(timezone.utc).isoformat()
        await store.save_backtest(bt)


@api.get("/backtest/{bt_id}")
async def get_backtest(bt_id: str) -> Dict[str, Any]:
    bt = await store.get_backtest(bt_id)
    if not bt:
        raise HTTPException(status_code=404, detail="Backtest non trouvé.")
    return bt


@api.get("/backtests")
async def list_backtests() -> List[Dict[str, Any]]:
    return await store.list_backtests()


# ---------------- stats ----------------

@api.get("/stats")
async def get_stats() -> Dict[str, Any]:
    """Aggregate executed signals as basic live stats."""
    sigs = await store.list_signals(500)
    executed = [s for s in sigs if s.get("status") == "executed"]
    accepted = [s for s in sigs if s.get("status") in ("accepted", "executed")]
    return {
        "signals_total": len(sigs),
        "accepted": len(accepted),
        "executed": len(executed),
        "by_day": {},  # placeholder for later
        "by_session": {},
    }


# ---------------- mount ----------------

app.include_router(api)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)
