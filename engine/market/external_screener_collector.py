import re
import time
from typing import Dict, List, Any


class ExternalScreenerCollector:
    """
    Uses headless Playwright Chromium to fetch:
    1. TopStockResearch F&O/NIFTY200 Heatmap (Top 10 Bullish & Top 10 Bearish by Turnover)
    2. NSE Live Equity Market (NIFTY500 MULTICAP MOMENTUM QUALITY 50 & NIFTY TOTAL MARKET MOMENTUM QUALITY 50)
    """

    TSR_URL = "https://www.topstockresearch.com/rt/Screener/Markets/HeatMap/NIFTY200"
    NSE_URL = "https://www.nseindia.com/market-data/live-equity-market"

    @classmethod
    def fetch_all(cls, fno_universe_set: set = None) -> Dict[str, Any]:
        from playwright.sync_api import sync_playwright

        bull_turnover: List[str] = []
        bear_turnover: List[str] = []
        nse_momentum_stocks: List[str] = []
        errors: List[str] = []

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            )
            page = context.new_page()

            # 1. TopStockResearch Heatmap
            try:
                page.goto(cls.TSR_URL, wait_until="domcontentloaded", timeout=20000)
                page.wait_for_timeout(3000)
                # Click "F&O Stocks" button if present
                fno_btn = page.locator("button:has-text('F&O Stocks'), a:has-text('F&O Stocks')").first
                if fno_btn.count() > 0:
                    fno_btn.click()
                    page.wait_for_timeout(2000)

                tiles = page.evaluate("""() => {
                    const out = [];
                    document.querySelectorAll('div[onclick], a[href*="Stock"]').forEach(el => {
                        const txt = (el.innerText || '').trim();
                        const bg = window.getComputedStyle(el).backgroundColor || '';
                        const m = txt.match(/^([A-Z0-9&-]{2,15})\\s+([0-9,.]+)\\s*Cr/i);
                        if (m) {
                            out.push({ symbol: m[1].toUpperCase(), turnover_cr: parseFloat(m[2].replace(/,/g, '')), bg });
                        }
                    });
                    return out;
                }""")
                for t in tiles:
                    sym = t["symbol"]
                    if fno_universe_set and sym not in fno_universe_set:
                        continue
                    bg = t.get("bg", "")
                    # Greenish vs Reddish RGB heuristic
                    rgb = [int(x) for x in re.findall(r"\d+", bg)[:3]]
                    if len(rgb) == 3:
                        if rgb[1] > rgb[0] and len(bull_turnover) < 10 and sym not in bull_turnover:
                            bull_turnover.append(sym)
                        elif rgb[0] > rgb[1] and len(bear_turnover) < 10 and sym not in bear_turnover:
                            bear_turnover.append(sym)
            except Exception as e:
                errors.append(f"TSR: {e}")

            # 2. NSE Live Equity Market
            try:
                page.goto(cls.NSE_URL, wait_until="domcontentloaded", timeout=20000)
                page.wait_for_timeout(3000)
                rows = page.evaluate("""() => {
                    const syms = [];
                    document.querySelectorAll('table tbody tr td:first-child').forEach(td => {
                        const s = (td.innerText || '').trim().toUpperCase();
                        if (s && /^[A-Z0-9&-]{2,15}$/.test(s)) syms.push(s);
                    });
                    return syms;
                }""")
                for s in rows:
                    if (not fno_universe_set or s in fno_universe_set) and s not in nse_momentum_stocks:
                        nse_momentum_stocks.append(s)
            except Exception as e:
                errors.append(f"NSE: {e}")

            browser.close()

        combined = list(dict.fromkeys(bull_turnover + bear_turnover + nse_momentum_stocks))
        return {
            "bull_turnover": bull_turnover[:10],
            "bear_turnover": bear_turnover[:10],
            "nse_momentum": nse_momentum_stocks[:20],
            "combined": combined,
            "errors": errors,
            "fetched_at": time.time(),
        }
