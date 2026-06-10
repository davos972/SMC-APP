import React, { useEffect, useState, useCallback } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { Toaster } from "sonner";
import AppShell from "./components/AppShell";
import Dashboard from "./pages/Dashboard";
import Backtest from "./pages/Backtest";
import Stats from "./pages/Stats";
import Settings from "./pages/Settings";
import { endpoints } from "./api/client";

function App() {
    const [settings, setSettings] = useState(null);
    const [botState, setBotState] = useState(null);

    const refresh = useCallback(async () => {
        try {
            const [s, b] = await Promise.all([endpoints.settings(), endpoints.botState()]);
            setSettings(s.data);
            setBotState(b.data);
        } catch (e) {
            console.error(e);
        }
    }, []);

    useEffect(() => {
        refresh();
        const t = setInterval(refresh, 4000);
        return () => clearInterval(t);
    }, [refresh]);

    return (
        <BrowserRouter>
            <AppShell botState={botState} settings={settings}>
                <Routes>
                    <Route path="/" element={<Dashboard botState={botState} settings={settings} refresh={refresh} />} />
                    <Route path="/backtest" element={<Backtest settings={settings} />} />
                    <Route path="/stats" element={<Stats />} />
                    <Route path="/settings" element={<Settings settings={settings} refresh={refresh} />} />
                </Routes>
            </AppShell>
            <Toaster theme="dark" position="top-center" toastOptions={{
                style: { background: "#151B24", border: "1px solid #242E3D", color: "#E9ECF2" },
            }} />
        </BrowserRouter>
    );
}

export default App;
