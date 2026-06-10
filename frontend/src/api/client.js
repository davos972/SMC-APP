import axios from "axios";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
export const API = `${BACKEND_URL}/api`;

export const api = axios.create({
    baseURL: API,
    timeout: 30000,
});

export const endpoints = {
    health: () => api.get("/health"),
    settings: () => api.get("/settings"),
    updateSettings: (updates) => api.put("/settings", { updates }),
    metaapiStatus: () => api.get("/metaapi/status"),
    testConnection: () => api.post("/metaapi/test-connection"),
    account: () => api.get("/account"),
    positions: () => api.get("/positions"),
    price: (sym) => api.get(`/price/${sym}`),
    candles: (sym, tf, limit = 200) => api.get(`/candles/${sym}`, { params: { timeframe: tf, limit } }),
    botStart: () => api.post("/bot/start"),
    botStop: () => api.post("/bot/stop"),
    botState: () => api.get("/bot/state"),
    runAnalysis: (symbol, persist = false) => api.post("/analysis/run", { symbol, persist }),
    signals: (limit = 50) => api.get(`/signals?limit=${limit}`),
    clearSignals: () => api.delete("/signals"),
    notifications: () => api.get("/notifications"),
    readAllNotifications: () => api.post("/notifications/read-all"),
    news: (currency = "USD") => api.get(`/news?currency=${currency}`),
    cancelBacktest: (id) => api.delete(`/backtest/${id}`),
    analysisAtTime: (symbol, timestamp, mode = "intraday") =>
        api.get(`/analysis/at-time`, { params: { symbol, timestamp, mode } }),
    startBacktest: (payload) => api.post("/backtest", payload),
    getBacktest: (id) => api.get(`/backtest/${id}`),
    listBacktests: () => api.get("/backtests"),
    stats: () => api.get("/stats"),
};
