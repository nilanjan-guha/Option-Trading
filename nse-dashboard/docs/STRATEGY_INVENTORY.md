# Strategy Inventory (54-Strategy Library)

Updated: 2026-12-26 on branch `feature/autonomous-ai-company-v2`.

## Runtime Summary (verified via `getStrategyCatalogSummary()`)

- **Total strategies registered:** `54` (`STRAT_01`..`STRAT_54`)
- **Executable deterministic evaluators:** `54`
- **Enabled by default (OHLCV/session/basic feed):** `46`
- **Blocked by unavailable external/tick/DOM/historical feed (`DATA_UNAVAILABLE`):** `8`
- **Categories:** Trend Following (8), Breakout (9), Reversal (9), Mean Reversion (5), SMC ICT (7), Order Flow (7), Options (5), Time Event (4)

## Preserved Existing Live Scanner Setups

All existing 10 setup families in `nse-dashboard/src/strategy.js` (`15m ORB Break`, `Pre-Move Coil`, `SFP Sweep`, `Judas Swing`, `Trend Pullback`, `OTE Retrace`, `FVG / IFVG`, `BOS Break`, `Range Mean Reversion`, `EMA VWAP Momentum`) and 20 archetypes remain intact and wired into the live NSE/BSE scanner with closed 5m confirmation and fail-closed `validateLiveOptionEvidence()`.

## 54-Strategy Status by Category

| Range | Category | Count | Enabled | Data-Blocked (`DATA_UNAVAILABLE`) | Status |
| --- | --- | --- | --- | --- | --- |
| `STRAT_01`–`STRAT_08` | Trend Following | 8 | 8 | None | IMPLEMENTED & CONTRACT-VERIFIED (walk-forward validation pending full 2Y run) |
| `STRAT_09`–`STRAT_17` | Breakout | 9 | 9 | None | IMPLEMENTED & CONTRACT-VERIFIED |
| `STRAT_18`–`STRAT_26` | Reversal | 9 | 9 | None | IMPLEMENTED & CONTRACT-VERIFIED |
| `STRAT_27`–`STRAT_31` | Mean Reversion | 5 | 5 | None | IMPLEMENTED & CONTRACT-VERIFIED |
| `STRAT_32`–`STRAT_38` | SMC ICT | 7 | 7 | None | IMPLEMENTED & CONTRACT-VERIFIED (5m confirmation & exchange-local windows enforced) |
| `STRAT_39`–`STRAT_45` | Order Flow | 7 | 3 | `STRAT_39` (`tick_depth`), `STRAT_40` (`tick_depth`), `STRAT_43` (`tick_depth`), `STRAT_44` (`dom`) | PARTIALLY IMPLEMENTED / 4 BLOCKED BY DATA/API |
| `STRAT_46`–`STRAT_50` | Options | 5 | 2 | `STRAT_47` (`historical_oi`), `STRAT_49` (`historical_iv`), `STRAT_50` (`gamma`) | PARTIALLY IMPLEMENTED / 3 BLOCKED BY DATA/API |
| `STRAT_51`–`STRAT_54` | Time Event | 4 | 3 | `STRAT_53` (`news`) | PARTIALLY IMPLEMENTED / 1 BLOCKED BY DATA/API |

## Data-Blocked Strategies (Honest `DATA_UNAVAILABLE` Enforcement)

| ID | Name | Missing Data Requirement | Behavior Without Feed |
| --- | --- | --- | --- |
| `STRAT_39` | Absorption | `tick_depth` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |
| `STRAT_40` | Delta Divergence | `tick_depth` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |
| `STRAT_43` | Footprint Imbalance | `tick_depth` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |
| `STRAT_44` | Bookmap Heatmap | `dom` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |
| `STRAT_47` | Max Pain | `historical_oi` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |
| `STRAT_49` | IV Crush/IV Spike | `historical_iv` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |
| `STRAT_50` | Gamma Squeeze | `gamma` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |
| `STRAT_53` | News Fade | `news` | Returns `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` |

## Exchange Calendars

- `NSE_BSE`: `Asia/Kolkata` (09:15–15:30 IST, ORB 09:15–09:45, Lunch 11:30–13:00, Close 14:30–15:00)
- `US_EQUITY`: `America/New_York` (09:30–16:00 ET, ORB 09:30–10:00, Lunch 12:00–13:30, Close 15:30–16:00)
- `UK_LSE`: `Europe/London` (08:00–16:30 London, ORB 08:00–08:30, Lunch 12:00–13:30, Close 16:00–16:30)

Verified by `nse-dashboard/tests/strategy_engine.test.mjs` (7/7 PASS).
