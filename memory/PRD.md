# GoldFlow SMC — PRD

## Problème
Construire une application web mobile-first « GoldFlow SMC » : bot de trading automatique Smart Money Concepts pour MetaTrader 5 via MetaApi (metaapi.cloud-sdk). Instrument principal XAUUSD, architecture multi-symboles, compte démo par défaut, double confirmation pour passer en réel. Stratégie SMC : BOS, CHoCH, Order Blocks, FVG, sweeps de liquidité, premium/discount. Modes intraday (H1→M5) et scalping (M15→M1). Sessions Londres/New York (heures locales avec DST). Filtre actualités économiques Forex Factory. Notifications in-app. Mode prop firm (FTMO). Backtesting partagé avec le moteur live. Graphique chandeliers avec dessins SMC.

## Persona
- Trader privé unique (mono-utilisateur, sans authentification).
- Possède un compte MetaTrader 5 démo/réel via un broker, et un compte MetaApi (token + accountId).

## Architecture
- **Backend** FastAPI Python — modules : `smc.py` (moteur partagé), `backtest.py`, `metaapi_client.py` (degraded mode), `sessions.py`, `news.py`, `store.py` (MongoDB).
- **Frontend** React 19 (CRA + craco) — 4 pages (Dashboard, Backtest, Stats, Réglages), mobile-first (max 480px), navigation bottom-tab.
- **Charting** : lightweight-charts v5 (TradingView).
- **DB** : MongoDB (collections: settings, signals, notifications, backtests, bot_state).

## Décisions techniques (fixées)
- Fréquence d'analyse : à la clôture de chaque bougie LTF.
- Swing fractal : N=3 par défaut.
- Sessions Londres 8h-11h heure de Londres, New York 8h-11h heure de New York (DST automatique).
- Pertes consécutives : seule une perte nette incrémente le compteur.
- Calendrier économique : flux JSON public Forex Factory `https://nfs.faireconomy.media/ff_calendar_thisweek.json`.
- Magic number : 990077, commentaire d'ordre tag : `GFSMC`.
- Backtest profondeur max : 6 mois.

## Phases (livraison)
- ✅ **Phase 1+2 (MVP, livrée 2026-02-10)** : connexion MetaApi avec mode dégradé, dashboard mobile-first complet (start/stop, rail sessions, KPI, graphique, positions, journal des signaux, actualités), moteur SMC partagé (`smc.py`), endpoint d'analyse, backtest module + UI, page Stats live, page Réglages complète (token, mode, risque, news, prop firm, notifications), notifications in-app.
- 🔄 **Phase 3 (à venir)** : boucle live du bot avec exécution automatique des ordres (SL/TP côté broker, magic number).
- 🔄 **Phase 4 (à venir)** : application complète des limites prop firm en temps réel + arrêt auto + reprise selon politique.
- 🔄 **Phase 5 (à venir)** : statistiques avancées par session/jour, TP partiels, trailing stop (points d'extension prévus).

## P0 backlog restant
- Live trading loop : boucle async qui appelle `analyze()` à chaque clôture de bougie, place les ordres via MetaApi quand `signal_only_mode=false`.
- Calcul de taille de lot dynamique selon `risk_per_trade_pct` et distance du SL.
- Détection automatique des annonces high impact + pause des entrées.
- Tracking drawdown live + arrêt auto.

## P1
- WebSocket prix temps réel (au lieu du polling 5s).
- Push notifications navigateur (Web Push API).
- TP partiels et trailing stop.

## Tests à jour
- Backend testé via `testing_agent_v3` (2026-02-10) — tous endpoints opérationnels en mode dégradé.
