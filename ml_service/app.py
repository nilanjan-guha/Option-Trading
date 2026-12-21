"""
Optional Local Python ML Inference & Training Microservice (ml_service/app.py)
Start: `uvicorn ml_service.app:app --host 127.0.0.1 --port 8010`
"""

from __future__ import annotations

import json
from typing import Any, Dict, List

from fastapi import FastAPI
from pydantic import BaseModel

from ml_service.trainer import REPORT_PATH, predict_candles, train_and_evaluate

app = FastAPI(title="Option Trading Python ML Service", version="1.0.0")


class TrainRequest(BaseModel):
    symbol: str = "NIFTY"
    max_files: int = 24


class PredictRequest(BaseModel):
    candles: List[Dict[str, Any]]


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"ok": True, "service": "ml_service", "reportExists": REPORT_PATH.exists()}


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
