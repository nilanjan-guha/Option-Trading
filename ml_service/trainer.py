"""
Chronological LightGBM Market Micro-Direction Trainer (Zero SQL — Multi-JSON Vault Storage)

Loads `nse-dashboard/data/historical_vault/*.json` in strict chronological order,
reserves `idx % 6 == 5` as untouched blind final holdout (`HOLDOUT_FINAL_BLIND`),
computes strictly causal candle features, trains a LightGBM / HistGB classifier
using chronological train->val split (no random shuffle), and persists model + report
to `nse-dashboard/data/shards/ml_service/model_report.json`.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import pickle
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


def normalize_candles(candles: List[Any]) -> pd.DataFrame:
    rows = []
    for item in candles:
        if isinstance(item, dict):
            rows.append({
                "open": item.get("open", item.get("o")),
                "high": item.get("high", item.get("h")),
                "low": item.get("low", item.get("l")),
                "close": item.get("close", item.get("c")),
                "volume": item.get("volume", item.get("v", 1.0)),
            })
        elif isinstance(item, (list, tuple)) and len(item) >= 5:
            rows.append({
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

    c = pd.to_numeric(df["close"], errors="coerce").astype(float)
    o = pd.to_numeric(df["open"], errors="coerce").astype(float)
    h = pd.to_numeric(df["high"], errors="coerce").astype(float)
    l = pd.to_numeric(df["low"], errors="coerce").astype(float)
    v = pd.to_numeric(df["volume"], errors="coerce").fillna(1.0).astype(float).clip(lower=1.0)

    hl = (h - l).replace(0.0, np.nan).fillna(c * 1e-4)
    vol_ma = v.rolling(10, min_periods=1).mean().clip(lower=1.0)

    feat = pd.DataFrame({
        "ret_1": c.pct_change(1),
        "ret_3": c.pct_change(3),
        "ret_6": c.pct_change(6),
        "range_pct": (h - l) / c.replace(0.0, np.nan),
        "body_ratio": (c - o) / hl,
        "close_pos": (c - l) / hl,
        "vol_rel": v / vol_ma,
    })
    feat["target_up"] = (c.shift(-1) > c).astype(float)
    feat = feat.replace([np.inf, -np.inf], np.nan)
    return feat


def load_vault_chronological(symbol: str = "NIFTY", max_files: int = 24) -> Tuple[pd.DataFrame, int, int]:
    if not VAULT_DIR.exists():
        return pd.DataFrame(), 0, 0
    sym = symbol.upper().strip()
    files = sorted(VAULT_DIR.glob(f"{sym}_*.json"))
    n = len(files)
    if n == 0:
        return pd.DataFrame(), 0, 0
    # Forward-only chronological boundary: reserve newest 15% as untouched blind final holdout
    blind_start = max(1, int(n * 0.85))
    eligible = files[:blind_start]
    # Take the most recent rolling window from eligible training/validation history (not oldest 24!)
    usable = eligible[-max_files:] if len(eligible) > max_files else eligible
    blind_excluded_count = n - len(eligible)

    frames = []
    for f in usable:
        try:
            payload = json.loads(f.read_text(encoding="utf-8"))
            candles = payload.get("idxCandles") or []
            df = build_causal_features(candles)
            if not df.empty:
                df_valid = df.dropna(subset=FEATURE_COLS + ["target_up"]).iloc[:-1]
                if not df_valid.empty:
                    frames.append(df_valid)
        except Exception:
            continue

    if not frames:
        return pd.DataFrame(), 0, blind_excluded_count
    return pd.concat(frames, ignore_index=True), len(usable), blind_excluded_count


def train_and_evaluate(symbol: str = "NIFTY", max_files: int = 24) -> Dict[str, Any]:
    df, files_used, blind_excluded_count = load_vault_chronological(symbol=symbol, max_files=max_files)
    if len(df) < 120:
        return {"ok": False, "error": f"Insufficient training rows ({len(df)}) for {symbol}"}

    split_idx = int(len(df) * 0.75)
    train_df = df.iloc[:split_idx]
    val_df = df.iloc[split_idx:]

    X_tr, y_tr = train_df[FEATURE_COLS], train_df["target_up"].astype(int)
    X_val, y_val = val_df[FEATURE_COLS], val_df["target_up"].astype(int)

    if HAS_LGBM:
        model = LGBMClassifier(
            n_estimators=120,
            learning_rate=0.05,
            max_depth=4,
            num_leaves=15,
            random_state=42,
            verbose=-1,
        )
    else:
        model = LGBMClassifier(max_iter=120, learning_rate=0.05, max_depth=4, random_state=42)

    model.fit(X_tr, y_tr)
    probs = model.predict_proba(X_val)[:, 1]
    preds = (probs >= 0.5).astype(int)
    val_acc = float(round(accuracy_score(y_val, preds), 4))
    val_auc = float(round(roc_auc_score(y_val, probs), 4)) if len(np.unique(y_val)) > 1 else 0.5

    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    with open(MODEL_PATH, "wb") as fp:
        pickle.dump({"model": model, "features": FEATURE_COLS, "symbol": symbol}, fp)

    report = {
        "ok": True,
        "engine": "lightgbm" if HAS_LGBM else "sklearn-histgb",
        "symbol": symbol.upper(),
        "filesUsed": files_used,
        "rollingNewestWindow": True,
        "blindHoldoutExcluded": True,
        "blindHoldoutFilesCount": blind_excluded_count,
        "trainRows": int(len(train_df)),
        "valRows": int(len(val_df)),
        "valAccuracy": val_acc,
        "valAuc": val_auc,
        "trainedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def predict_candles(candles: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not MODEL_PATH.exists():
        return {"ok": False, "error": "Model not trained yet — run POST /train first."}
    df = build_causal_features(candles)
    if df.empty or df[FEATURE_COLS].iloc[-1].isna().any():
        return {"ok": False, "error": "Insufficient valid candle bars for feature extraction."}
    with open(MODEL_PATH, "rb") as fp:
        bundle = pickle.load(fp)
    model = bundle["model"]
    row = df[FEATURE_COLS].iloc[[-1]]
    prob_up = float(model.predict_proba(row)[0, 1])
    return {
        "ok": True,
        "symbol": bundle.get("symbol", "NIFTY"),
        "probUp": round(prob_up, 4),
        "probDown": round(1.0 - prob_up, 4),
        "bias": "BULLISH" if prob_up >= 0.55 else "BEARISH" if prob_up <= 0.45 else "NEUTRAL",
    }


if __name__ == "__main__":
    print(json.dumps(train_and_evaluate("NIFTY", max_files=24), indent=2))
