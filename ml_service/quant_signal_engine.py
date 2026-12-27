"""
Global Market Scanner, Quantitative Loss Analyzer & End-to-End Signal Engine
(ml_service/quant_signal_engine.py)

Uses real market feeds via yfinance (cached safely) + pandas/numpy technicals +
optional trained LightGBM model from `ml_service.trainer` to supply institutional-grade
quantitative evidence to the Node.js AI Agent Office.
"""

from __future__ import annotations

import datetime as dt
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

try:
    import yfinance as yf
    HAS_YFINANCE = True
except Exception:  # pragma: no cover
    yf = None  # type: ignore
    HAS_YFINANCE = False

from ml_service.trainer import predict_candles

# 22 global, macro, commodity, FX, volatility & risk-sentiment instruments
GLOBAL_TICKERS: List[Dict[str, Any]] = [
    {"key": "INDIA_VIX", "label": "India VIX", "ticker": "^INDIAVIX", "group": "INDIA", "inverse": True, "weight": 0.10},
    {"key": "NIFTY50", "label": "NIFTY 50", "ticker": "^NSEI", "group": "INDIA", "inverse": False, "weight": 0.00},
    {"key": "BANKNIFTY", "label": "BANK NIFTY", "ticker": "^NSEBANK", "group": "INDIA", "inverse": False, "weight": 0.00},
    {"key": "INDIA_ETF", "label": "India ETF (US)", "ticker": "INDA", "group": "INDIA", "inverse": False, "weight": 0.10},
    {"key": "SP500_FUT", "label": "S&P 500 Fut", "ticker": "ES=F", "group": "US", "inverse": False, "weight": 0.12},
    {"key": "NASDAQ_FUT", "label": "Nasdaq Fut", "ticker": "NQ=F", "group": "US", "inverse": False, "weight": 0.10},
    {"key": "DOW_FUT", "label": "Dow Fut", "ticker": "YM=F", "group": "US", "inverse": False, "weight": 0.08},
    {"key": "SP500", "label": "S&P 500", "ticker": "^GSPC", "group": "US", "inverse": False, "weight": 0.06},
    {"key": "NASDAQ", "label": "Nasdaq", "ticker": "^IXIC", "group": "US", "inverse": False, "weight": 0.06},
    {"key": "DOW", "label": "Dow Jones", "ticker": "^DJI", "group": "US", "inverse": False, "weight": 0.04},
    {"key": "FTSE", "label": "FTSE 100", "ticker": "^FTSE", "group": "EUROPE", "inverse": False, "weight": 0.04},
    {"key": "DAX", "label": "DAX Germany", "ticker": "^GDAXI", "group": "EUROPE", "inverse": False, "weight": 0.05},
    {"key": "NIKKEI", "label": "Nikkei 225", "ticker": "^N225", "group": "ASIA", "inverse": False, "weight": 0.08},
    {"key": "HANGSENG", "label": "Hang Seng", "ticker": "^HSI", "group": "ASIA", "inverse": False, "weight": 0.05},
    {"key": "KOSPI", "label": "KOSPI Korea", "ticker": "^KS11", "group": "ASIA", "inverse": False, "weight": 0.04},
    {"key": "TAIWAN", "label": "Taiwan TAIEX", "ticker": "^TWII", "group": "ASIA", "inverse": False, "weight": 0.03},
    {"key": "BRENT", "label": "Brent Crude", "ticker": "BZ=F", "group": "COMMODITY", "inverse": True, "weight": 0.06},
    {"key": "WTI", "label": "WTI Crude", "ticker": "CL=F", "group": "COMMODITY", "inverse": True, "weight": 0.04},
    {"key": "GOLD", "label": "Gold Fut", "ticker": "GC=F", "group": "COMMODITY", "inverse": False, "weight": 0.00},
    {"key": "SILVER", "label": "Silver Fut", "ticker": "SI=F", "group": "COMMODITY", "inverse": False, "weight": 0.00},
    {"key": "COPPER", "label": "Copper Fut", "ticker": "HG=F", "group": "COMMODITY", "inverse": False, "weight": 0.03},
    {"key": "DXY", "label": "Dollar Index", "ticker": "DX-Y.NYB", "group": "FX_RATES", "inverse": True, "weight": 0.07},
    {"key": "USDINR", "label": "USD / INR", "ticker": "USDINR=X", "group": "FX_RATES", "inverse": True, "weight": 0.06},
    {"key": "EURUSD", "label": "EUR / USD", "ticker": "EURUSD=X", "group": "FX_RATES", "inverse": False, "weight": 0.00},
    {"key": "US10Y", "label": "US 10Y Yield", "ticker": "^TNX", "group": "FX_RATES", "inverse": True, "weight": 0.05},
    {"key": "USVIX", "label": "CBOE VIX", "ticker": "^VIX", "group": "RISK", "inverse": True, "weight": 0.08},
    {"key": "BTC", "label": "Bitcoin", "ticker": "BTC-USD", "group": "RISK", "inverse": False, "weight": 0.02},
]

_GLOBAL_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}
CACHE_TTL_SEC = 180.0


def _safe_float(val: Any, default: Optional[float] = None) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return default
    try:
        n = float(val)
        return default if (math.isnan(n) or math.isinf(n)) else n
    except Exception:
        return default


def _fetch_one_ticker(meta: Dict[str, Any]) -> Dict[str, Any]:
    if not HAS_YFINANCE or yf is None:
        return {**meta, "ok": False, "error": "yfinance unavailable"}
    ticker_sym = meta["ticker"]
    try:
        tk = yf.Ticker(ticker_sym)
        hist = tk.history(period="7d", interval="1d", auto_adjust=False)
        if hist is None or hist.empty or len(hist) < 1:
            return {**meta, "ok": False, "error": "no bars"}
        closes = hist["Close"].dropna()
        if len(closes) == 0:
            return {**meta, "ok": False, "error": "no closes"}
        last = _safe_float(closes.iloc[-1])
        prev = _safe_float(closes.iloc[-2]) if len(closes) >= 2 else last
        prev5 = _safe_float(closes.iloc[0])
        if last is None or prev is None or prev == 0:
            return {**meta, "ok": False, "error": "invalid price"}
        chg_pct = round(((last - prev) / prev) * 100.0, 2)
        week_pct = round(((last - prev5) / prev5) * 100.0, 2) if prev5 and prev5 != 0 else 0.0
        direction = "BULL" if chg_pct > 0.15 else ("BEAR" if chg_pct < -0.15 else "FLAT")
        impact = direction
        if meta.get("inverse"):
            impact = "BEAR" if direction == "BULL" else ("BULL" if direction == "BEAR" else "FLAT")
        return {
            "key": meta["key"],
            "label": meta["label"],
            "ticker": ticker_sym,
            "group": meta["group"],
            "inverse": bool(meta.get("inverse")),
            "weight": float(meta.get("weight", 0.0)),
            "ok": True,
            "price": round(last, 2),
            "prevClose": round(prev, 2),
            "chgPct": chg_pct,
            "weekChgPct": week_pct,
            "direction": direction,
            "indiaImpact": impact,
            "asOf": str(hist.index[-1])[:19],
        }
    except Exception as exc:
        return {**meta, "ok": False, "error": str(exc)[:120]}


def scan_global_markets(force: bool = False) -> Dict[str, Any]:
    now = time.time()
    if not force and _GLOBAL_CACHE["data"] is not None and (now - _GLOBAL_CACHE["ts"]) < CACHE_TTL_SEC:
        cached = dict(_GLOBAL_CACHE["data"])
        cached["cached"] = True
        return cached

    results: List[Dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(_fetch_one_ticker, meta) for meta in GLOBAL_TICKERS]
        for f in as_completed(futs):
            results.append(f.result())

    order = {m["key"]: idx for idx, m in enumerate(GLOBAL_TICKERS)}
    results.sort(key=lambda r: order.get(r["key"], 999))

    live = [r for r in results if r.get("ok")]
    total_w = sum(abs(r["weight"]) for r in live if r["weight"] > 0)
    raw_score = 0.0
    for r in live:
        w = r["weight"]
        if w <= 0:
            continue
        # Clamp individual shock contribution to +/-3.5% so one spike doesn't dominate
        clamped = max(-3.5, min(3.5, float(r["chgPct"])))
        signed = -clamped if r["inverse"] else clamped
        raw_score += (signed / 2.2) * (w / total_w if total_w > 0 else 0.0) * 100.0

    score = int(round(max(-100.0, min(100.0, raw_score))))
    regime = "RISK_ON" if score >= 18 else ("RISK_OFF" if score <= -18 else "MIXED")

    ranked = sorted(
        [r for r in live if r["weight"] > 0],
        key=lambda r: abs(r["chgPct"] * r["weight"]),
        reverse=True,
    )
    top_bull = [r for r in ranked if r["indiaImpact"] == "BULL"][:3]
    top_bear = [r for r in ranked if r["indiaImpact"] == "BEAR"][:3]

    bull_txt = ", ".join(f"{r['label']} ({r['chgPct']:+}%)" for r in top_bull) or "koi strong bullish cue nahi"
    bear_txt = ", ".join(f"{r['label']} ({r['chgPct']:+}%)" for r in top_bear) or "koi bada bearish pressure nahi"
    summary_hinglish = (
        f"Global Mood: {regime} (Score {score:+d}/100, {len(live)}/{len(results)} feeds live). "
        f"Positive cues: {bull_txt}. Pressure cues: {bear_txt}."
    )

    payload = {
        "ok": len(live) > 0,
        "engine": "python-yfinance",
        "cached": False,
        "fetchedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "totalTickers": len(results),
        "liveCount": len(live),
        "globalScore": score,
        "regime": regime,
        "summaryHinglish": summary_hinglish,
        "topBullDrivers": top_bull,
        "topBearDrivers": top_bear,
        "instruments": results,
    }
    if live:
        _GLOBAL_CACHE["ts"] = now
        _GLOBAL_CACHE["data"] = payload
    return payload


def _compute_rsi(series: pd.Series, period: int = 14) -> float:
    delta = series.diff()
    gain = delta.clip(lower=0.0).ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    loss = (-delta.clip(upper=0.0)).ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    g = _safe_float(gain.iloc[-1], 0.0) or 0.0
    l = _safe_float(loss.iloc[-1], 0.0) or 0.0
    if l == 0.0:
        return 100.0 if g > 0.0 else 50.0
    rs = g / l
    rsi = 100.0 - (100.0 / (1.0 + rs))
    return round(float(rsi), 2)


def compute_quant_signal(candles: List[Dict[str, Any]], symbol: str = "NIFTY") -> Dict[str, Any]:
    """Compute technical indicators + optional LightGBM probability from candle bars."""
    if not candles or len(candles) < 16:
        return {"ok": False, "error": f"Need >=16 candles for quant signal (got {len(candles) if candles else 0})"}

    rows = []
    for c in candles:
        if isinstance(c, dict):
            rows.append({
                "open": _safe_float(c.get("open", c.get("o")), 0.0),
                "high": _safe_float(c.get("high", c.get("h")), 0.0),
                "low": _safe_float(c.get("low", c.get("l")), 0.0),
                "close": _safe_float(c.get("close", c.get("c")), 0.0),
                "volume": _safe_float(c.get("volume", c.get("v")), 1.0),
            })
        elif isinstance(c, (list, tuple)) and len(c) >= 5:
            rows.append({
                "open": _safe_float(c[1], 0.0),
                "high": _safe_float(c[2], 0.0),
                "low": _safe_float(c[3], 0.0),
                "close": _safe_float(c[4], 0.0),
                "volume": _safe_float(c[5] if len(c) > 5 else 1.0, 1.0),
            })

    df = pd.DataFrame(rows)
    close = df["close"].astype(float)
    high = df["high"].astype(float)
    low = df["low"].astype(float)
    vol = df["volume"].fillna(1.0).astype(float).clip(lower=1.0)

    ema9 = float(close.ewm(span=9, adjust=False).mean().iloc[-1])
    ema20 = float(close.ewm(span=20, adjust=False).mean().iloc[-1])
    ema50 = float(close.ewm(span=50, adjust=False).mean().iloc[-1])
    rsi14 = _compute_rsi(close, 14)

    prev_c = close.shift(1).fillna(close.iloc[0])
    tr = pd.concat([(high - low), (high - prev_c).abs(), (low - prev_c).abs()], axis=1).max(axis=1)
    atr14 = float(tr.rolling(14, min_periods=1).mean().iloc[-1])
    last_c = float(close.iloc[-1])
    ma20 = float(close.rolling(20, min_periods=5).mean().iloc[-1])
    std20 = float(close.rolling(20, min_periods=5).std().fillna(0.0).iloc[-1])
    bb_upper = ma20 + 2.0 * std20
    bb_lower = ma20 - 2.0 * std20
    vol_ratio = float(vol.iloc[-1] / max(1.0, float(vol.tail(20).mean())))

    # Score -100..+100 strictly from causal indicators
    score = 0.0
    if last_c > ema9 > ema20:
        score += 28
    elif last_c < ema9 < ema20:
        score -= 28
    if ema20 > ema50:
        score += 18
    elif ema20 < ema50:
        score -= 18
    if rsi14 >= 58 and rsi14 <= 74:
        score += 18
    elif rsi14 <= 42 and rsi14 >= 26:
        score -= 18
    elif rsi14 > 78:
        score -= 10  # overbought stretch
    elif rsi14 < 22:
        score += 10  # oversold bounce risk
    if vol_ratio >= 1.35:
        score += 12 if close.iloc[-1] >= df["open"].iloc[-1] else -12

    ml_pred = predict_candles(candles, symbol=symbol)
    ml_prob_up = ml_pred.get("probUp") if ml_pred.get("ok") else None
    if ml_prob_up is not None:
        score += (float(ml_prob_up) - 0.5) * 48.0

    tech_score = int(round(max(-100.0, min(100.0, score))))
    bias = "BULLISH" if tech_score >= 22 else ("BEARISH" if tech_score <= -22 else "NEUTRAL")

    return {
        "ok": True,
        "symbol": symbol.upper(),
        "lastClose": round(last_c, 2),
        "ema9": round(ema9, 2),
        "ema20": round(ema20, 2),
        "ema50": round(ema50, 2),
        "rsi14": rsi14,
        "atr14": round(atr14, 2),
        "bbUpper": round(bb_upper, 2),
        "bbLower": round(bb_lower, 2),
        "volRatio": round(vol_ratio, 2),
        "support": round(float(low.tail(20).min()), 2),
        "resistance": round(float(high.tail(20).max()), 2),
        "mlProbUp": ml_prob_up,
        "mlBias": ml_pred.get("bias") if ml_pred.get("ok") else None,
        "techScore": tech_score,
        "bias": bias,
    }


def analyze_trade_loss(trade: Dict[str, Any], global_score: Optional[int] = None) -> Dict[str, Any]:
    """Deep quantitative post-mortem diagnosis of a losing trade."""
    entry = _safe_float(trade.get("entryPrice", trade.get("entry")), 0.0) or 0.0
    exit_p = _safe_float(trade.get("exitPrice"), 0.0) or 0.0
    qty = _safe_float(trade.get("qty", trade.get("lotSize")), 1.0) or 1.0
    gross_pnl = _safe_float(trade.get("grossPnl", trade.get("lotPnl")), (exit_p - entry) * qty) or 0.0
    net_pnl = _safe_float(trade.get("netPnl", trade.get("netLotPnl")), gross_pnl) or 0.0
    fees = abs(_safe_float(trade.get("fees", trade.get("charges")), 0.0) or 0.0)
    slippage_pts = abs(_safe_float(trade.get("slippagePts"), 0.0) or 0.0)
    buyer_pct = _safe_float(trade.get("entryBuyerPct", trade.get("buyerPct")))
    opt_type = str(trade.get("optionType", trade.get("option_type", ""))).upper()
    regime = str(trade.get("regime", "UNKNOWN")).upper()
    exit_reason = str(trade.get("exitReason", trade.get("status", "CLOSED_SL"))).upper()

    price_drop_pct = round(((exit_p - entry) / entry) * 100.0, 2) if entry > 0 else 0.0
    fee_drag_pct = round((fees / max(1.0, abs(gross_pnl))) * 100.0, 1) if gross_pnl != 0 else 0.0

    findings: List[str] = []
    actions: List[str] = []
    root_cause = "INSUFFICIENT_EVIDENCE"

    if gross_pnl > 0 and net_pnl < 0:
        root_cause = "HIGH_SPREAD_OR_SLIPPAGE"
        findings.append(f"Trade gross profit ₹{gross_pnl:.0f} me tha par charges (₹{fees:.0f}) ke baad loss ho gaya.")
        actions.append("Minimum target move ko brokerage+taxes+slippage ke 3x se upar rakho.")
    elif slippage_pts >= 4.0:
        root_cause = "HIGH_SPREAD_OR_SLIPPAGE"
        findings.append(f"Execution slippage {slippage_pts:.1f} pts bahut zyada thi.")
        actions.append("Market order ki jagah bid-ask tight strikes aur limit-retest entry use karo.")

    if buyer_pct is not None and buyer_pct < 52:
        if root_cause == "INSUFFICIENT_EVIDENCE":
            root_cause = "WEAK_CONFIRMATION"
        findings.append(f"Entry par Buyer Flow sirf {buyer_pct:.0f}% tha (weak conviction).")
        actions.append("Option buyer% >= 58% aur volume ratio >= 1.35x ke bina entry block rakho.")

    if global_score is not None:
        if opt_type == "CE" and global_score <= -20:
            root_cause = "WRONG_MARKET_REGIME"
            findings.append(f"CE buy liya jab Global Risk Score bearish ({global_score:+d}) tha.")
            actions.append("Global Score <= -20 ho to counter-trend CE entries skip ya half-risk karo.")
        elif opt_type == "PE" and global_score >= 20:
            root_cause = "WRONG_MARKET_REGIME"
            findings.append(f"PE buy liya jab Global Risk Score bullish ({global_score:+d}) tha.")
            actions.append("Global Score >= +20 ho to counter-trend PE entries skip ya half-risk karo.")

    if regime == "RANGE" and "SL" in exit_reason:
        if root_cause == "INSUFFICIENT_EVIDENCE":
            root_cause = "FALSE_BREAKOUT"
        findings.append("RANGE market me breakout SL hit hua — classic fakeout trap.")
        actions.append("RANGE regime me Sirf VWAP/OI-wall pullback aur confirmed close par entry lo.")

    if abs(price_drop_pct) >= 18.0:
        findings.append(f"Option premium {price_drop_pct:.1f}% gira — stop loss cap se zyada draw hua.")
        actions.append("Hard 15% premium SL + ATR trailing guard strictly enforce karo.")

    if not findings:
        findings.append(f"Loss trade ₹{net_pnl:.0f} ({price_drop_pct:.1f}%) — market noise ya incomplete entry snapshot.")
        actions.append("Agli baar full 5m footprint + global score + IV rank log karke backtest replay karo.")

    return {
        "ok": True,
        "engine": "python-quant-loss-analyzer",
        "rootCauseCategory": root_cause,
        "priceDropPct": price_drop_pct,
        "feeDragPct": fee_drag_pct,
        "slippagePts": slippage_pts,
        "findings": findings,
        "recommendedActions": actions,
        "summaryHinglish": f"Post-mortem ({root_cause}): {' '.join(findings[:2])} Fix: {actions[0]}",
    }
