"""
Optional Local Python ML Inference & Training Microservice (ml_service/app.py)
Start: `uvicorn ml_service.app:app --host 127.0.0.1 --port 8010`
"""

from __future__ import annotations

import json
from typing import Any, Dict, List

from fastapi import FastAPI
from pydantic import BaseModel, Field, field_validator

from ml_service.quant_signal_engine import analyze_trade_loss, compute_quant_signal, scan_global_markets
from ml_service.trainer import REPORT_PATH, _report_path_for, _sanitize_symbol, predict_candles, train_and_evaluate

app = FastAPI(title="Option Trading Python ML & Quant Service", version="1.2.0")

ALLOWED_API_SYMBOLS = {"NIFTY", "BANKNIFTY", "SENSEX"}


def _validate_api_symbol(v: str) -> str:
    sym = _sanitize_symbol(v)
    if sym not in ALLOWED_API_SYMBOLS:
        raise ValueError(f"Unsupported symbol '{v}'. Must be one of {sorted(ALLOWED_API_SYMBOLS)}")
    return sym


class TrainRequest(BaseModel):
    symbol: str = Field(default="NIFTY")
    max_files: int = Field(default=24, ge=1, le=200)

    @field_validator("symbol")
    @classmethod
    def check_symbol(cls, v: str) -> str:
        return _validate_api_symbol(v)


class PredictRequest(BaseModel):
    candles: List[Dict[str, Any]] = Field(..., min_length=1, max_length=5000)
    symbol: str = Field(default="NIFTY")

    @field_validator("symbol")
    @classmethod
    def check_symbol(cls, v: str) -> str:
        return _validate_api_symbol(v)


class LossAnalyzeRequest(BaseModel):
    trade: Dict[str, Any]
    global_score: int | None = None


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"ok": True, "service": "ml_service", "version": "1.2.0", "reportExists": REPORT_PATH.exists()}


@app.get("/metrics")
def metrics(symbol: str = "NIFTY") -> Dict[str, Any]:
    sym = _validate_api_symbol(symbol)
    rpath = _report_path_for(sym)
    if not rpath.exists():
        return {"ok": False, "error": f"No training report recorded yet for {sym}"}
    try:
        return json.loads(rpath.read_text(encoding="utf-8"))
    except Exception as exc:
        return {"ok": False, "error": f"Failed to read report: {exc}"}


@app.post("/train")
def train(req: TrainRequest) -> Dict[str, Any]:
    return train_and_evaluate(symbol=req.symbol, max_files=req.max_files)


@app.post("/predict")
def predict(req: PredictRequest) -> Dict[str, Any]:
    return predict_candles(req.candles, symbol=req.symbol)


@app.get("/global-scan")
def global_scan(force: bool = False) -> Dict[str, Any]:
    return scan_global_markets(force=force)


@app.post("/quant-signal")
def quant_signal(req: PredictRequest) -> Dict[str, Any]:
    return compute_quant_signal(req.candles, symbol=req.symbol)


@app.post("/analyze-loss")
def analyze_loss(req: LossAnalyzeRequest) -> Dict[str, Any]:
    return analyze_trade_loss(req.trade, global_score=req.global_score)
