import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ml_service.trainer as trainer
from ml_service import app as ml_app


class TestMlService(unittest.TestCase):
    def test_normalize_and_features_short_keys_and_tuples(self):
        short_candles = [
            {"ts": f"2026-01-01T09:{15 + i:02d}:00+05:30", "o": 100 + i, "h": 102 + i, "l": 99 + i, "c": 101 + i, "v": 0}
            for i in range(15)
        ]
        df = trainer.build_causal_features(short_candles)
        self.assertEqual(len(df), 15)
        for col in trainer.FEATURE_COLS:
            self.assertIn(col, df.columns)
        self.assertFalse(df[trainer.FEATURE_COLS].iloc[-1].isna().any())

        tuple_candles = [
            [f"2026-01-01T09:{15 + i:02d}:00+05:30", 100 + i, 102 + i, 99 + i, 101 + i, 500 + i * 10]
            for i in range(12)
        ]
        df2 = trainer.build_causal_features(tuple_candles)
        self.assertEqual(len(df2), 12)

    def test_rolling_newest_excludes_chronological_blind_holdout(self):
        with tempfile.TemporaryDirectory() as tmp:
            vdir = Path(tmp) / "vault"
            vdir.mkdir(parents=True)
            # 10 synthetic expiry files sorted chronologically (newest 2 = 15%+ blind tail)
            for idx in range(10):
                candles = [
                    {"ts": f"2025-01-{idx + 1:02d}T09:{15 + (k % 40):02d}:00+05:30", "o": 100 + k * 0.2, "h": 101 + k * 0.2, "l": 99 + k * 0.2, "c": 100.3 + k * 0.2, "v": 100 + k}
                    for k in range(30)
                ]
                (vdir / f"NIFTY_2025-01-{idx + 1:02d}.json").write_text(json.dumps({"idxCandles": candles}), encoding="utf-8")

            with patch.object(trainer, "VAULT_DIR", vdir), \
                 patch.object(trainer, "MODEL_PATH", Path(tmp) / "model.pkl"), \
                 patch.object(trainer, "REPORT_DIR", Path(tmp) / "rep"), \
                 patch.object(trainer, "REPORT_PATH", Path(tmp) / "rep" / "model_report.json"):
                df, used, blind_excl = trainer.load_vault_chronological("NIFTY", max_files=3)
                self.assertEqual(used, 3)
                self.assertEqual(blind_excl, 2)  # newest 2 files (idx 8, 9) excluded as blind tail
                self.assertGreater(len(df), 0)

                report = trainer.train_and_evaluate("NIFTY", max_files=6)
                self.assertTrue(report["ok"])
                self.assertTrue(report["rollingNewestWindow"])
                self.assertTrue(report["blindHoldoutExcluded"])
                self.assertEqual(report["blindHoldoutFilesCount"], 2)
                self.assertIn("walkForward", report)
                self.assertIn("blindEvaluation", report)
                self.assertTrue(report["blindEvaluation"]["evaluatedPostFreeze"])
                self.assertIn("profitFactor", report["blindEvaluation"])
                self.assertIn("maxDrawdownPct", report["blindEvaluation"])
                self.assertIn("expectancyPct", report["blindEvaluation"])

                pred = trainer.predict_candles(candles)
                self.assertTrue(pred["ok"])
                self.assertGreaterEqual(pred["probUp"], 0.0)
                self.assertLessEqual(pred["probUp"], 1.0)

    def test_fastapi_health_route(self):
        res = ml_app.health()
        self.assertTrue(res["ok"])
        self.assertEqual(res["service"], "ml_service")

    def test_quant_signal_and_loss_analyzer(self):
        from ml_service import quant_signal_engine as qse

        # Uptrending synthetic candles for technical scoring
        candles = [
            {"o": 24000 + i * 10, "h": 24015 + i * 10, "l": 23992 + i * 10, "c": 24012 + i * 10, "v": 1000 + i * 50}
            for i in range(30)
        ]
        sig = qse.compute_quant_signal(candles, symbol="NIFTY")
        self.assertTrue(sig["ok"])
        self.assertEqual(sig["symbol"], "NIFTY")
        self.assertEqual(sig["bias"], "BULLISH")
        self.assertGreater(sig["techScore"], 20)

        # Gross positive trade turned negative by charges -> HIGH_SPREAD_OR_SLIPPAGE
        loss_fee = qse.analyze_trade_loss(
            {"entryPrice": 100, "exitPrice": 101, "qty": 65, "grossPnl": 65, "netPnl": -32, "fees": 97, "exitReason": "CLOSED_SL"}
        )
        self.assertTrue(loss_fee["ok"])
        self.assertEqual(loss_fee["rootCauseCategory"], "HIGH_SPREAD_OR_SLIPPAGE")
        self.assertTrue(loss_fee["summaryHinglish"])

        # Counter-global CE trade -> WRONG_MARKET_REGIME
        loss_global = qse.analyze_trade_loss(
            {"entryPrice": 120, "exitPrice": 98, "qty": 65, "optionType": "CE", "entryBuyerPct": 60, "exitReason": "CLOSED_SL"},
            global_score=-45,
        )
        self.assertEqual(loss_global["rootCauseCategory"], "WRONG_MARKET_REGIME")


    def test_rsi_bounds_safe_float_and_pydantic_validation(self):
        import pandas as pd
        from pydantic import ValidationError
        from ml_service import quant_signal_engine as qse

        rising = pd.Series([100.0 + i for i in range(30)])
        flat = pd.Series([100.0 for _ in range(30)])
        falling = pd.Series([200.0 - i for i in range(30)])
        self.assertEqual(qse._compute_rsi(rising), 100.0)
        self.assertEqual(qse._compute_rsi(flat), 50.0)
        self.assertEqual(qse._compute_rsi(falling), 0.0)

        self.assertEqual(qse._safe_float(float("nan"), default=0.0), 0.0)
        self.assertEqual(qse._safe_float(float("inf"), default=1.5), 1.5)
        self.assertIsNone(qse._safe_float(float("nan")))

        req = ml_app.TrainRequest(symbol="banknifty", max_files=20)
        self.assertEqual(req.symbol, "BANKNIFTY")
        with self.assertRaises(ValidationError):
            ml_app.TrainRequest(symbol="UNKNOWN_SYM")
        with self.assertRaises(ValidationError):
            ml_app.PredictRequest(symbol="NIFTY", candles=[])


if __name__ == "__main__":
    unittest.main()
