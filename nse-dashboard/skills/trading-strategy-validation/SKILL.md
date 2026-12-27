---
name: trading-strategy-validation
description: Disciplined Indian index options strategy validation — causal bars, real NSE charges, walk-forward + sealed 15% blind holdout, fail-closed live option quotes.
triggers: strategy, backtest, signal, nifty, banknifty, sensex, option, loss, vix, regime, holdout, walk-forward, brain
roles: MARKET_ANALYST, MACRO_NEWS_ANALYST, OPTIONS_FLOW_ANALYST, SMC_ANALYST, STRATEGY_RESEARCHER, STRATEGY_OPTIMIZER, BACKTEST_ENGINEER, ML_SCIENTIST, INDEPENDENT_VALIDATOR, RISK_OFFICER, PAPER_TRADING_SUPERVISOR
source: option-trading-domain
---

# Trading Strategy Validation & Risk Safety

1. **Zero Look-Ahead Bias**: Evaluate strictly causal indicators up to the current bar. Never inspect or tune on the sealed 15% blind holdout tail.
2. **Real Costs & Evidence Gates**: Deduct real NSE option charges (`calcRealNseOptionCharges`). Downgrade to `WAIT` / `SETUP_PENDING` whenever live option strike, expiry, bid/ask spread, liquidity, or VIX (`>= 25`) gates fail.
3. **No Single-Loss Overfitting**: Log every loss into `trade_loss_investigator.js` + `MISTAKE_GUARD` RAG memory; only propose parameter/filter changes after repeatable evidence (`similarCount >= 2`).
4. **Independent Reviewer Mandatory**: `proposerRoleId !== reviewerRoleId` on every strategy version review.
5. **Advisory / Virtual Shadow Paper Only**: Never trigger real-money broker orders.
