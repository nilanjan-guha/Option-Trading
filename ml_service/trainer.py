"""
Chronological LightGBM Market Micro-Direction Trainer with Walk-Forward Validation
& Post-Freeze Sealed Blind Holdout Evaluation (ml_service/trainer.py)

Loads `nse-dashboard/data/historical_vault/*.json` in strict chronological order:
  - Oldest 85% (`eligible`) -> expanding Walk-Forward validation + Train/Val split
  - Newest 15% (`blind_files`) -> strictly excluded from ALL training & tuning;
    evaluated read-only AFTER the model is frozen to report real out-of-sample metrics
    (accuracy, AUC, profit factor, expectancy, max drawdown, costs & regime breakdown).
"""

from __future__ import annotations

import datetime as dt
import json
import os
import pickle
import re
import tempfile
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

try:
    from lightgbm import LGBMClassifier
    HAS_LGBM = True
except Exception:  # pragma: no cover
    from sklearn.ensemble import HistGradientBoostingClassifier as LGBMClassifier  # type: ignore
    HAS_LGBM = False

from sklearn.metrics import accuracy_score, roc_auc_score

REPO_ROOT = Path(__file__).resolve().parent.parent
VAULT_DIR = REPO_ROOT / "nse-dashboard" / "data" / "historical_vault"
REPORT_DIR = REPO_ROOT / "nse-dashboard" / "data" / "shards" / "ml_service"
MODEL_PATH = Path(__file__).resolve().parent / "model_lightgbm.pkl"
REPORT_PATH = REPORT_DIR / "model_report.json"

FEATURE_COLS = ["ret_1", "ret_3", "ret_6", "range_pct", "body_ratio", "close_pos", "vol_rel"]
DEFAULT_ROUND_TRIP_COST_BPS = 12.0  # brokerage + STT + stamp + GST + conservative slippage proxy
ALLOWED_SYMBOLS = {"NIFTY", "BANKNIFTY", "SENSEX"}
_SYMBOL_RE = re.compile(r"^[A-Z0-9_-]{1,20}$")
_MODEL_LOCK = threading.RLock()


def _sanitize_symbol(symbol: str = "NIFTY") -> str:
    sym = str(symbol or "NIFTY").upper().strip()
    if not _SYMBOL_RE.match(sym):
        raise ValueError(f"Invalid symbol identifier: {symbol!r}")
    return sym


def _model_path_for(symbol: str = "NIFTY") -> Path:
    sym = _sanitize_symbol(symbol)
    if sym == "NIFTY":
        return MODEL_PATH
    return MODEL_PATH.parent / f"{MODEL_PATH.stem}_{sym}{MODEL_PATH.suffix}"


def _report_path_for(symbol: str = "NIFTY") -> Path:
    sym = _sanitize_symbol(symbol)
    if sym == "NIFTY":
        return REPORT_PATH
    return REPORT_PATH.parent / f"{REPORT_PATH.stem}_{sym}{REPORT_PATH.suffix}"


def _atomic_write_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{target.stem}_", suffix=".tmp", dir=str(target.parent))
    try:
        with os.fdopen(fd, "wb") as fp:
            fp.write(data)
            fp.flush()
            os.fsync(fp.fileno())
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def normalize_candles(candles: List[Any]) -> pd.DataFrame:
    rows = []
    for item in candles:
        if isinstance(item, dict):
            rows.append({
                "ts": item.get("ts") or item.get("t") or item.get("time"),
                "open": item.get("open", item.get("o")),
                "high": item.get("high", item.get("h")),
                "low": item.get("low", item.get("l")),
                "close": item.get("close", item.get("c")),
                "volume": item.get("volume", item.get("v", 1.0)),
            })
        elif isinstance(item, (list, tuple)) and len(item) >= 5:
            rows.append({
                "ts": item[0],
                "open": item[1],
                "high": item[2],
                "low": item[3],
                "close": item[4],
                "volume": item[5] if len(item) > 5 else 1.0,
            })
    return pd.DataFrame(rows)


def build_causal_features(candles: List[Any]) -> pd.DataFrame:
    if not candles:
        return pd.DataFrame()
    df = normalize_candles(candles)
    if df.empty or any(col not in df.columns for col in ("open", "high", "low", "close")):
        return pd.DataFrame()

    # Deduplicate & sort chronologically when timestamps are present so overlapping files never leak/duplicate rows
    has_ts = "ts" in df.columns and df["ts"].notna().any()
    if has_ts:
        parsed_ts = pd.to_datetime(df["ts"], errors="coerce", utc=True)
        df = df.assign(_parsed_ts=parsed_ts)
        if df["_parsed_ts"].notna().all():
            df = df.drop_duplicates(subset=["ts"], keep="first").sort_values("_parsed_ts").reset_index(drop=True)

    c = pd.to_numeric(df["close"], errors="coerce").astype(float)
    o = pd.to_numeric(df["open"], errors="coerce").astype(float)
    h = pd.to_numeric(df["high"], errors="coerce").astype(float)
    l = pd.to_numeric(df["low"], errors="coerce").astype(float)
    v = pd.to_numeric(df["volume"], errors="coerce").fillna(1.0).astype(float).clip(lower=1.0)

    hl = (h - l).replace(0.0, np.nan).fillna(c * 1e-4)
    vol_ma = v.rolling(10, min_periods=1).mean().clip(lower=1.0)

    next_ret = c.shift(-1) / c - 1.0
    target_up = (c.shift(-1) > c).astype(float)
    # Mask cross-day targets so intraday closing bars never predict next day's overnight gap as intraday return
    if has_ts and "_parsed_ts" in df.columns and df["_parsed_ts"].notna().any():
        cur_date = df["_parsed_ts"].dt.tz_convert("Asia/Kolkata").dt.date if df["_parsed_ts"].dt.tz is not None else df["_parsed_ts"].dt.date
        same_day = cur_date == cur_date.shift(-1)
        next_ret = next_ret.where(same_day, np.nan)
        target_up = target_up.where(same_day, np.nan)

    feat = pd.DataFrame({
        "ret_1": c.pct_change(1),
        "ret_3": c.pct_change(3),
        "ret_6": c.pct_change(6),
        "range_pct": (h - l) / c.replace(0.0, np.nan),
        "body_ratio": (c - o) / hl,
        "close_pos": (c - l) / hl,
        "vol_rel": v / vol_ma,
        "next_ret": next_ret,
        "target_up": target_up,
    })
    if has_ts:
        feat["ts"] = df["ts"].values
    feat = feat.replace([np.inf, -np.inf], np.nan)
    return feat


def _files_to_dataframe(files: List[Path]) -> pd.DataFrame:
    all_candles: List[Any] = []
    seen_ts = set()
    for f in files:
        try:
            payload = json.loads(f.read_text(encoding="utf-8"))
            candles = payload.get("idxCandles") or []
            for c in candles:
                ts_val = c.get("ts") if isinstance(c, dict) else (c[0] if isinstance(c, (list, tuple)) and len(c) >= 5 else None)
                if ts_val is not None:
                    ts_key = str(ts_val)
                    if ts_key in seen_ts:
                        continue
                    seen_ts.add(ts_key)
                all_candles.append(c)
        except Exception:
            continue
    if not all_candles:
        return pd.DataFrame()
    df = build_causal_features(all_candles)
    if df.empty:
        return pd.DataFrame()
    return df.dropna(subset=FEATURE_COLS + ["target_up", "next_ret"]).reset_index(drop=True)


def load_vault_splits(symbol: str = "NIFTY", max_files: int = 24) -> Tuple[List[Path], List[Path]]:
    if not VAULT_DIR.exists():
        return [], []
    sym = _sanitize_symbol(symbol)
    files = sorted(VAULT_DIR.glob(f"{sym}_*.json"))
    n = len(files)
    if n == 0:
        return [], []
    blind_start = max(1, int(n * 0.85))
    eligible = files[:blind_start]
    blind_files = files[blind_start:]
    usable = eligible[-max_files:] if len(eligible) > max_files else eligible
    return usable, blind_files


def load_vault_chronological(symbol: str = "NIFTY", max_files: int = 24) -> Tuple[pd.DataFrame, int, int]:
    usable, blind_files = load_vault_splits(symbol=symbol, max_files=max_files)
    if not usable:
        return pd.DataFrame(), 0, len(blind_files)
    return _files_to_dataframe(usable), len(usable), len(blind_files)


def _make_model():
    if HAS_LGBM:
        return LGBMClassifier(
            n_estimators=120,
            learning_rate=0.05,
            max_depth=4,
            num_leaves=15,
            random_state=42,
            verbose=-1,
        )
    return LGBMClassifier(max_iter=120, learning_rate=0.05, max_depth=4, random_state=42)


def simulate_directional_trades(
    df: pd.DataFrame,
    probs: np.ndarray,
    threshold: float = 0.55,
    cost_bps: float = DEFAULT_ROUND_TRIP_COST_BPS,
) -> Dict[str, Any]:
    """Simulate causal next-bar directional trades net of round-trip transaction costs."""
    if df.empty or len(probs) == 0:
        return {
            "trades": 0, "wins": 0, "losses": 0, "winRate": 0.0,
            "profitFactor": 0.0, "expectancyPct": 0.0, "maxDrawdownPct": 0.0,
            "grossReturnPct": 0.0, "netReturnPct": 0.0, "costDragPct": 0.0,
            "byRegime": {},
        }

    next_rets = df["next_ret"].to_numpy(dtype=float)
    range_pcts = df["range_pct"].to_numpy(dtype=float)
    med_range = float(np.nanmedian(range_pcts)) if len(range_pcts) else 0.0
    cost = float(cost_bps) / 10_000.0

    pnls: List[float] = []
    gross_pnls: List[float] = []
    regime_pnls: Dict[str, List[float]] = {"HIGH_VOL": [], "NORMAL": []}

    for p, nr, rp in zip(probs, next_rets, range_pcts):
        direction = 1.0 if p >= threshold else (-1.0 if p <= (1.0 - threshold) else 0.0)
        if direction == 0.0 or not np.isfinite(nr):
            continue
        gross = direction * nr
        net = gross - cost
        gross_pnls.append(gross)
        pnls.append(net)
        reg = "HIGH_VOL" if rp >= med_range else "NORMAL"
        regime_pnls[reg].append(net)

    if not pnls:
        return {
            "trades": 0, "wins": 0, "losses": 0, "winRate": 0.0,
            "profitFactor": 0.0, "expectancyPct": 0.0, "maxDrawdownPct": 0.0,
            "grossReturnPct": 0.0, "netReturnPct": 0.0, "costDragPct": 0.0,
            "byRegime": {},
        }

    arr = np.array(pnls, dtype=float)
    g_arr = np.array(gross_pnls, dtype=float)
    wins = int(np.sum(arr > 0))
    losses = int(np.sum(arr < 0))
    gross_win = float(np.sum(arr[arr > 0]))
    gross_loss = float(abs(np.sum(arr[arr < 0])))
    pf = round(gross_win / gross_loss, 3) if gross_loss > 0 else (9.99 if gross_win > 0 else 0.0)

    equity = np.cumsum(arr)
    peak = np.maximum.accumulate(np.insert(equity, 0, 0.0))[1:]
    max_dd = float(np.max(peak - equity)) if len(equity) else 0.0

    by_regime = {}
    for k, vals in regime_pnls.items():
        if vals:
            v = np.array(vals, dtype=float)
            by_regime[k] = {
                "trades": int(len(v)),
                "winRate": round(float(np.mean(v > 0)), 4),
                "netReturnPct": round(float(np.sum(v) * 100.0), 4),
            }

    return {
        "trades": int(len(arr)),
        "wins": wins,
        "losses": losses,
        "winRate": round(wins / len(arr), 4),
        "profitFactor": pf,
        "expectancyPct": round(float(np.mean(arr) * 100.0), 5),
        "maxDrawdownPct": round(max_dd * 100.0, 4),
        "grossReturnPct": round(float(np.sum(g_arr) * 100.0), 4),
        "netReturnPct": round(float(np.sum(arr) * 100.0), 4),
        "costDragPct": round(float((np.sum(g_arr) - np.sum(arr)) * 100.0), 4),
        "byRegime": by_regime,
    }


def _eval_split(model, df: pd.DataFrame, threshold: float = 0.55) -> Dict[str, Any]:
    if df.empty or len(df) < 10:
        return {"rows": int(len(df)), "accuracy": None, "auc": None, "trading": simulate_directional_trades(df, np.array([]), threshold)}
    X = df[FEATURE_COLS]
    y = df["target_up"].astype(int)
    probs = model.predict_proba(X)[:, 1]
    preds = (probs >= 0.5).astype(int)
    acc = float(round(accuracy_score(y, preds), 4))
    auc = float(round(roc_auc_score(y, probs), 4)) if len(np.unique(y)) > 1 else 0.5
    return {
        "rows": int(len(df)),
        "accuracy": acc,
        "auc": auc,
        "trading": simulate_directional_trades(df, probs, threshold=threshold),
    }


def run_walk_forward_validation(df: pd.DataFrame, n_folds: int = 3) -> Dict[str, Any]:
    """Expanding chronological walk-forward validation STRICTLY inside eligible non-blind history."""
    n = len(df)
    if n < 120:
        return {"folds": [], "meanAccuracy": None, "meanAuc": None, "meanProfitFactor": None}
    min_train = max(60, int(n * 0.45))
    rem = n - min_train
    fold_size = max(20, rem // n_folds)
    folds = []
    for k in range(n_folds):
        tr_end = min_train + k * fold_size
        va_end = min(n, tr_end + fold_size)
        if tr_end >= n or va_end - tr_end < 15:
            break
        tr_df = df.iloc[:tr_end]
        va_df = df.iloc[tr_end:va_end]
        if len(np.unique(tr_df["target_up"].astype(int))) < 2:
            continue
        m = _make_model()
        m.fit(tr_df[FEATURE_COLS], tr_df["target_up"].astype(int))
        ev = _eval_split(m, va_df)
        folds.append({
            "fold": k + 1,
            "trainRows": int(len(tr_df)),
            "valRows": int(len(va_df)),
            "accuracy": ev["accuracy"],
            "auc": ev["auc"],
            "profitFactor": ev["trading"]["profitFactor"],
            "expectancyPct": ev["trading"]["expectancyPct"],
            "maxDrawdownPct": ev["trading"]["maxDrawdownPct"],
            "trades": ev["trading"]["trades"],
        })
    accs = [f["accuracy"] for f in folds if f["accuracy"] is not None]
    aucs = [f["auc"] for f in folds if f["auc"] is not None]
    pfs = [f["profitFactor"] for f in folds if f["profitFactor"] is not None]
    return {
        "folds": folds,
        "foldCount": len(folds),
        "meanAccuracy": round(float(np.mean(accs)), 4) if accs else None,
        "meanAuc": round(float(np.mean(aucs)), 4) if aucs else None,
        "meanProfitFactor": round(float(np.mean(pfs)), 3) if pfs else None,
    }


def evaluate_blind_holdout(model, blind_files: List[Path]) -> Dict[str, Any]:
    """Read-only evaluation of the untouched newest 15% blind holdout AFTER model freeze."""
    if not blind_files:
        return {"evaluated": False, "evaluatedPostFreeze": True, "filesCount": 0, "reason": "No blind holdout files"}
    blind_df = _files_to_dataframe(blind_files)
    if blind_df.empty:
        return {"evaluated": False, "evaluatedPostFreeze": True, "filesCount": len(blind_files), "reason": "Blind files had insufficient valid rows"}
    ev = _eval_split(model, blind_df)
    return {
        "evaluated": True,
        "evaluatedPostFreeze": True,
        "filesCount": len(blind_files),
        "blindRows": ev["rows"],
        "blindAccuracy": ev["accuracy"],
        "blindAuc": ev["auc"],
        "trading": ev["trading"],
        "profitFactor": ev["trading"]["profitFactor"],
        "expectancyPct": ev["trading"]["expectancyPct"],
        "maxDrawdownPct": ev["trading"]["maxDrawdownPct"],
        "wins": ev["trading"]["wins"],
        "losses": ev["trading"]["losses"],
    }


def train_and_evaluate(symbol: str = "NIFTY", max_files: int = 24) -> Dict[str, Any]:
    sym = _sanitize_symbol(symbol)
    usable_files, blind_files = load_vault_splits(symbol=sym, max_files=max_files)
    df = _files_to_dataframe(usable_files) if usable_files else pd.DataFrame()
    files_used = len(usable_files)
    blind_excluded_count = len(blind_files)
    if len(df) < 120:
        return {"ok": False, "error": f"Insufficient training rows ({len(df)}) for {sym}"}

    # Walk-forward strictly inside eligible non-blind window
    walk_forward = run_walk_forward_validation(df, n_folds=3)

    # Enforce purge gap (6 bars = max lookback of ret_6) between train and validation splits
    split_idx = int(len(df) * 0.75)
    purge_bars = 6
    val_start = min(len(df), split_idx + purge_bars)
    train_df = df.iloc[:split_idx]
    val_df = df.iloc[val_start:]

    X_tr, y_tr = train_df[FEATURE_COLS], train_df["target_up"].astype(int)
    model = _make_model()
    model.fit(X_tr, y_tr)

    # Validation split metrics
    val_eval = _eval_split(model, val_df)
    val_acc = val_eval["accuracy"] if val_eval["accuracy"] is not None else 0.0
    val_auc = val_eval["auc"] if val_eval["auc"] is not None else 0.5

    # Freeze & atomically persist per-symbol model BEFORE touching sealed blind holdout!
    model_path = _model_path_for(sym)
    report_path = _report_path_for(sym)
    with _MODEL_LOCK:
        _atomic_write_bytes(model_path, pickle.dumps({"model": model, "features": FEATURE_COLS, "symbol": sym}))

    # Read-only post-freeze blind holdout evaluation (NEVER feeds back into training or tuning)
    blind_eval = evaluate_blind_holdout(model, blind_files)

    report = {
        "ok": True,
        "engine": "lightgbm" if HAS_LGBM else "sklearn-histgb",
        "symbol": sym,
        "filesUsed": files_used,
        "rollingNewestWindow": True,
        "blindHoldoutExcluded": True,
        "blindHoldoutExcludedFromTraining": True,
        "blindHoldoutEvaluated": bool(blind_eval.get("evaluated")),
        "blindHoldoutFilesCount": blind_excluded_count,
        "costAssumptions": {"roundTripCostBps": DEFAULT_ROUND_TRIP_COST_BPS, "signalThreshold": 0.55},
        "purgeGapBars": purge_bars,
        "trainRows": int(len(train_df)),
        "valRows": int(len(val_df)),
        "valAccuracy": val_acc,
        "valAuc": val_auc,
        "valTrading": val_eval["trading"],
        "walkForward": walk_forward,
        "blindEvaluation": blind_eval,
        "trainedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
    }
    with _MODEL_LOCK:
        _atomic_write_bytes(report_path, json.dumps(report, indent=2).encode("utf-8"))
    return report


def predict_candles(candles: List[Dict[str, Any]], symbol: str = "NIFTY") -> Dict[str, Any]:
    sym = _sanitize_symbol(symbol)
    model_path = _model_path_for(sym)
    if not model_path.exists():
        # Fall back cleanly to default model only if per-symbol model hasn't been trained yet
        model_path = MODEL_PATH
    if not model_path.exists():
        return {"ok": False, "error": "Model not trained yet — run POST /train first."}
    df = build_causal_features(candles)
    if df.empty or df[FEATURE_COLS].iloc[-1].isna().any():
        return {"ok": False, "error": "Insufficient valid candle bars for feature extraction."}
    with _MODEL_LOCK:
        with open(model_path, "rb") as fp:
            bundle = pickle.load(fp)
    model = bundle["model"]
    row = df[FEATURE_COLS].iloc[[-1]]
    prob_up = float(model.predict_proba(row)[0, 1])
    return {
        "ok": True,
        "symbol": bundle.get("symbol", sym),
        "probUp": round(prob_up, 4),
        "probDown": round(1.0 - prob_up, 4),
        "bias": "BULLISH" if prob_up >= 0.55 else "BEARISH" if prob_up <= 0.45 else "NEUTRAL",
    }


if __name__ == "__main__":
    print(json.dumps(train_and_evaluate("NIFTY", max_files=24), indent=2))
