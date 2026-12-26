"""
Optional Local Python ML Inference & Training Microservice (ml_service/app.py)
Start: `uvicorn ml_service.app:app --host 127.0.0.1 --port 8010`
"""

from __future__ import annotations

import json
from typing import Any, Dict, List

from fastapi import FastAPI
from pydantic import BaseModel

from ml_service.quant_signal_engine import analyze_trade_loss, compute_quant_signal, scan_global_markets
from ml_service.trainer import REPORT_PATH, predict_candles, train_and_evaluate

app = FastAPI(title="Option Trading Python ML & Quant Service", version="1.2.0")


class TrainRequest(BaseModel):
    symbol: str = "NIFTY"
    max_files: int = 24


class PredictRequest(BaseModel):
    candles: List[Dict[str, Any]]
    symbol: str = "NIFTY"


class LossAnalyzeRequest(BaseModel):
    trade: Dict[str, Any]
    global_score: int | None = None


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"ok": True, "service": "ml_service", "version": "1.2.0", "reportExists": REPORT_PATH.exists()}


@app.get("/metrics")
def metrics() -> Dict[str, Any]:
    if not REPORT_PATH.exists():
        return {"ok": False, "error": "No training report recorded yet"}
    return json.loads(REPORT_PATH.read_text(encoding="utf-8"))


@app.post("/train")
def train(req: TrainRequest) -> Dict[str, Any]:
    return train_and_evaluate(symbol=req.symbol, max_files=req.max_files)


@app.post("/predict")
def predict(req: PredictRequest) -> Dict[str, Any]:
    return predict_candles(req.candles)


@app.get("/global-scan")
def global_scan(force: bool = False) -> Dict[str, Any]:
    return scan_global_markets(force=force)


@app.post("/quant-signal")
def quant_signal(req: PredictRequest) -> Dict[str, Any]:
    return compute_quant_signal(req.candles, symbol=req.symbol)


@app.post("/analyze-loss")
def analyze_loss(req: LossAnalyzeRequest) -> Dict[str, Any]:
    return analyze_trade_loss(req.trade, global_score=req.global_score)
