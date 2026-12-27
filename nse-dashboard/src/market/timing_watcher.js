import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { fetchFuturesInstitutionalFlow } from "./futures_flow.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
const JOURNAL_FILE = path.join(DATA_DIR, "timing_flow_journal.json");

let _journalCache = null;
let _lastFuturesFetchAt = 0;
let _lastFuturesBySymbol = {};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function createEmptyJournal() {
  return {
    version: 1,
    updatedAt: null,
    snapshots: [],
    normalBaselines: {},
    learnedSummary: {
      totalVerified: 0,
      totalHits: 0,
      accuracyPct: null,
      bigPlayerVerified: 0,
      bigPlayerHits: 0,
      bigPlayerAccPct: null,
      quietVerified: 0,
      quietHits: 0,
      quietAccPct: null,
      slotStats: {},
    },
  };
}

export function loadTimingJournal() {
  if (_journalCache) return _journalCache;
  ensureDataDir();
  try {
    if (fs.existsSync(JOURNAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(JOURNAL_FILE, "utf8"));
      if (parsed && Array.isArray(parsed.snapshots)) {
        _journalCache = { ...createEmptyJournal(), ...parsed };
        return _journalCache;
      }
    }
  } catch {
    // rebuild clean journal on parse failure
  }
  _journalCache = createEmptyJournal();
  return _journalCache;
}

function saveTimingJournal(journal) {
  ensureDataDir();
  journal.updatedAt = new Date().toISOString();
  _journalCache = journal;
  try {
    fs.writeFileSync(JOURNAL_FILE, JSON.stringify(journal, null, 2), "utf8");
  } catch {
    // ignore disk error
  }
}

function getLastClosedBar(candles = []) {
  if (!Array.isArray(candles) || candles.length < 2) return candles[candles.length - 1] || null;
  const last = candles[candles.length - 1];
  const lastMs = new Date(last.ts).getTime();
  // If last bar started less than 5m ago, treat length - 2 as the latest closed 5m candle
  if (!Number.isNaN(lastMs) && Date.now() - lastMs < 300_000) {
    return candles[candles.length - 2];
  }
  return last;
}

function computeOptMetricsFromCandles(optCandlesByKey = {}, barTs = "") {
  let volSum = 0;
  let baselineSum = 0;
  let baselineN = 0;
  let ceVol = 0;
  let peVol = 0;

  for (const [key, bars] of Object.entries(optCandlesByKey || {})) {
    if (!Array.isArray(bars) || bars.length < 5) continue;
    const isCe = key.endsWith("|CE");
    const isPe = key.endsWith("|PE");
    // Strict causal slicing: only use option bars up to barTs so backfills never peek at future volume.
    let endIdx = -1;
    if (barTs) {
      endIdx = bars.findIndex((b) => String(b.ts) === barTs);
      if (endIdx < 0) {
        const targetMs = Date.parse(barTs);
        if (Number.isFinite(targetMs)) {
          for (let i = bars.length - 1; i >= 0; i -= 1) {
            if (Date.parse(bars[i]?.ts) <= targetMs) {
              endIdx = i;
              break;
            }
          }
        }
      }
    } else {
      endIdx = bars.length - 1;
    }
    if (endIdx < 0) continue;
    const tail = bars.slice(Math.max(0, endIdx - 20), endIdx + 1);
    const avgV = tail.reduce((s, b) => s + Number(b.v || 0), 0) / tail.length;
    const exact = bars[endIdx];
    const v = Number(exact?.v || 0);
    if (avgV > 0) {
      baselineSum += avgV;
      baselineN += 1;
    }
    if (v > 0) {
      volSum += v;
      if (isCe) ceVol += v;
      else if (isPe) peVol += v;
    }
  }

  const optVolRatio = baselineSum > 0 ? Number((volSum / baselineSum).toFixed(2)) : 1.0;
  const ceVolSharePct = volSum > 0 ? Number(((ceVol / volSum) * 100).toFixed(1)) : 50;
  return { optVolRatio, optVolTotal: Math.round(volSum), ceVolSharePct, trackedContracts: baselineN };
}

function computeOcMicrostructure(ocRows = []) {
  if (!Array.isArray(ocRows) || !ocRows.length) {
    return { pcr: 1.0, peMinusCeOiL: 0, ceBuyerPct: 50, peBuyerPct: 50 };
  }
  let totalPe = 0;
  let totalCe = 0;
  let totalPeChg = 0;
  let totalCeChg = 0;
  let ceBuySum = 0;
  let peBuySum = 0;
  let ceBuyN = 0;
  let peBuyN = 0;

  for (const r of ocRows) {
    totalPe += Number(r.pe_oi || 0);
    totalCe += Number(r.ce_oi || 0);
    totalPeChg += Number(r.pe_chg_oi || 0);
    totalCeChg += Number(r.ce_chg_oi || 0);
    const ceB = Number(r.ce_buyerPct ?? r.ce_buyer_pct);
    const peB = Number(r.pe_buyerPct ?? r.pe_buyer_pct);
    if (Number.isFinite(ceB) && ceB >= 0 && ceB <= 100) {
      ceBuySum += ceB;
      ceBuyN += 1;
    }
    if (Number.isFinite(peB) && peB >= 0 && peB <= 100) {
      peBuySum += peB;
      peBuyN += 1;
    }
  }

  return {
    pcr: Number((totalCe > 0 ? totalPe / totalCe : 1.0).toFixed(2)),
    peMinusCeOiL: Number(((totalPeChg - totalCeChg) / 100_000).toFixed(2)),
    ceBuyerPct: ceBuyN ? Number((ceBuySum / ceBuyN).toFixed(1)) : 50,
    peBuyerPct: peBuyN ? Number((peBuySum / peBuyN).toFixed(1)) : 50,
  };
}

function getWatchedSlotsForSymbol(sym, vaultStats = null) {
  const st = vaultStats?.[sym];
  const bull = (st?.topBullTimings || []).map((x) => x.time);
  const bear = (st?.topBearTimings || []).map((x) => x.time);
  const anchors = ["15:15", "15:20"];
  const all = [...new Set([...bull, ...bear, ...anchors])].sort();
  return { all, bullSet: new Set(bull), bearSet: new Set(bear) };
}

function updateNormalBaseline(journal, sym, dateStr, barTs, sample) {
  const cur = journal.normalBaselines[sym];
  const poisoned = cur && (cur.avgCeBuyerPct > 100 || cur.avgPeBuyerPct > 100 || cur.avgFutBuyPct > 100 || cur.avgOptVolRatio > 2.8);
  if (!cur || cur.date !== dateStr || poisoned) {
    journal.normalBaselines[sym] = {
      date: dateStr,
      n: 1,
      lastBarTs: barTs,
      avgOptVolRatio: sample.optVolRatio,
      avgCeBuyerPct: sample.ceBuyerPct,
      avgPeBuyerPct: sample.peBuyerPct,
      avgFutBuyPct: sample.futBuyPct,
      avgFutBasis: sample.futBasis,
      avgPeMinusCeOiL: sample.peMinusCeOiL,
      avgHwPct: sample.hwPct,
    };
    return journal.normalBaselines[sym];
  }
  if (cur.lastBarTs === barTs) return cur;

  const prevN = cur.n;
  const nextN = prevN + 1;
  const blend = (prev, val) => Number((((prev * prevN) + val) / nextN).toFixed(2));
  cur.n = nextN;
  cur.lastBarTs = barTs;
  cur.avgOptVolRatio = blend(cur.avgOptVolRatio, sample.optVolRatio);
  cur.avgCeBuyerPct = blend(cur.avgCeBuyerPct, sample.ceBuyerPct);
  cur.avgPeBuyerPct = blend(cur.avgPeBuyerPct, sample.peBuyerPct);
  cur.avgFutBuyPct = blend(cur.avgFutBuyPct, sample.futBuyPct);
  cur.avgFutBasis = blend(cur.avgFutBasis, sample.futBasis);
  cur.avgPeMinusCeOiL = blend(cur.avgPeMinusCeOiL, sample.peMinusCeOiL);
  cur.avgHwPct = blend(cur.avgHwPct, sample.hwPct);
  return cur;
}

function recomputeLearnedSummary(journal) {
  const verified = journal.snapshots.filter((s) => s.verification?.status === "VERIFIED");
  let hits = 0;
  let bigV = 0;
  let bigH = 0;
  let quietV = 0;
  let quietH = 0;
  const slotStats = {};

  for (const s of verified) {
    const isHit = Boolean(s.verification?.hit);
    if (isHit) hits += 1;
    const isBig = s.bigPlayerVerdict === "INSTITUTIONAL_ACCUMULATION" || s.bigPlayerVerdict === "INSTITUTIONAL_DISTRIBUTION";
    if (isBig) {
      bigV += 1;
      if (isHit) bigH += 1;
    } else if (s.bigPlayerVerdict === "QUIET_MOVE") {
      quietV += 1;
      if (isHit) quietH += 1;
    }

    const sk = `${s.symbol}_${s.slotTime}`;
    if (!slotStats[sk]) slotStats[sk] = { symbol: s.symbol, slotTime: s.slotTime, total: 0, hits: 0, bigTotal: 0, bigHits: 0 };
    slotStats[sk].total += 1;
    if (isHit) slotStats[sk].hits += 1;
    if (isBig) {
      slotStats[sk].bigTotal += 1;
      if (isHit) slotStats[sk].bigHits += 1;
    }
  }

  for (const st of Object.values(slotStats)) {
    st.accPct = st.total > 0 ? Number(((st.hits / st.total) * 100).toFixed(1)) : null;
    st.bigAccPct = st.bigTotal > 0 ? Number(((st.bigHits / st.bigTotal) * 100).toFixed(1)) : null;
  }

  journal.learnedSummary = {
    totalVerified: verified.length,
    totalHits: hits,
    accuracyPct: verified.length > 0 ? Number(((hits / verified.length) * 100).toFixed(1)) : null,
    bigPlayerVerified: bigV,
    bigPlayerHits: bigH,
    bigPlayerAccPct: bigV > 0 ? Number(((bigH / bigV) * 100).toFixed(1)) : null,
    quietVerified: quietV,
    quietHits: quietH,
    quietAccPct: quietV > 0 ? Number(((quietH / quietV) * 100).toFixed(1)) : null,
    slotStats,
  };
}

/**
 * Called every live scanner cycle (15s).
 * Tracks normal-bar baseline ("other times") vs walk-forward key timings,
 * detects institutional order-flow shifts (Futures Buy/Basis, Option Vol/OI/Buy%, Heavyweights),
 * and logs snapshots to timing_flow_journal.json.
 */
export async function observeKeyTimingsInScanner({ scanSnapshots = [], macro = {}, vaultStats = null, pairs = [], token = "" } = {}) {
  if (!Array.isArray(scanSnapshots) || !scanSnapshots.length) return getTimingRadarForUi(vaultStats);

  const journal = loadTimingJournal();
  let isAnyKeySlotNow = false;
  const closedBySym = {};

  for (const snap of scanSnapshots) {
    const bar = getLastClosedBar(snap.candles);
    if (!bar?.ts) continue;
    const barTs = String(bar.ts);
    const dateStr = barTs.slice(0, 10);
    const slotTime = barTs.slice(11, 16);
    const watch = getWatchedSlotsForSymbol(snap.symbol, vaultStats);
    const isKey = watch.all.includes(slotTime);
    closedBySym[snap.symbol] = { bar, barTs, dateStr, slotTime, watch, isKey };
    if (isKey) isAnyKeySlotNow = true;
  }

  // Refresh Futures institutional flow on-demand at key timings or every 45s (zero API flood)
  if (pairs.length && (isAnyKeySlotNow || Date.now() - _lastFuturesFetchAt >= 45_000)) {
    const candlesBySymbol = {};
    const ocBySymbol = {};
    let refDate = "";
    for (const s of scanSnapshots) {
      candlesBySymbol[s.symbol] = s.candles || [];
      ocBySymbol[s.symbol] = s.rows || [];
      if (!refDate && closedBySym[s.symbol]?.dateStr) refDate = closedBySym[s.symbol].dateStr;
    }
    try {
      const fMap = await fetchFuturesInstitutionalFlow({
        pairs,
        token,
        candlesBySymbol,
        ocBySymbol,
        basedOnDate: refDate,
        mode: "LIVE_PRE_CLOSE_SCAN",
        force: isAnyKeySlotNow,
      });
      if (fMap && Object.keys(fMap).length) {
        _lastFuturesBySymbol = fMap;
        _lastFuturesFetchAt = Date.now();
      }
    } catch {
      // keep last cached futures
    }
  }

  let dirty = false;

  for (const snap of scanSnapshots) {
    const info = closedBySym[snap.symbol];
    if (!info) continue;
    const { bar, barTs, dateStr, slotTime, watch, isKey } = info;

    // Backfill earlier closed bars from today strictly causally in chronological order
    const todayClosed = (snap.candles || [])
      .filter((c) => String(c.ts).startsWith(dateStr) && String(c.ts) < barTs)
      .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    if (todayClosed.length) {
      const runningNormalVols = [];
      for (const hb of todayClosed) {
        const hTs = String(hb.ts);
        const hSlot = hTs.slice(11, 16);
        const hOpt = computeOptMetricsFromCandles(snap.optCandlesByKey, hTs);
        if (!watch.all.includes(hSlot)) {
          runningNormalVols.push(hOpt.optVolRatio);
          if (journal.normalBaselines[snap.symbol]?.date !== dateStr || journal.normalBaselines[snap.symbol].n < 2) {
            updateNormalBaseline(journal, snap.symbol, dateStr, hTs, {
              optVolRatio: hOpt.optVolRatio,
              ceBuyerPct: 50,
              peBuyerPct: 50,
              futBuyPct: 50,
              futBasis: 0,
              peMinusCeOiL: 0,
              hwPct: 0,
            });
            dirty = true;
          }
          continue;
        }
        const hId = `${dateStr}_${snap.symbol}_${hSlot}`;
        if (journal.snapshots.some((x) => x.id === hId)) continue;
        const normOptAvg = runningNormalVols.length
          ? Number((runningNormalVols.reduce((s, v) => s + v, 0) / runningNormalVols.length).toFixed(2))
          : journal.normalBaselines[snap.symbol]?.avgOptVolRatio ?? 1;
        const hVolDiff = Number((hOpt.optVolRatio - normOptAvg).toFixed(2));
        const hColor = hb.c >= hb.o ? "GREEN" : "RED";
        const hBr = Number((Math.abs(hb.c - hb.o) / Math.max(hb.h - hb.l, 0.01)).toFixed(2));
        const hFlow = hOpt.optVolRatio >= 1.25 || hVolDiff >= 0.25 ? (hColor === "GREEN" ? 2 : -2) : 0;
        const hVerdict =
          hFlow >= 2
            ? "INSTITUTIONAL_ACCUMULATION"
            : hFlow <= -2
              ? "INSTITUTIONAL_DISTRIBUTION"
              : hOpt.optVolRatio < 1.1
                ? "QUIET_MOVE"
                : "MIXED_FLOW";
        const hRole = watch.bullSet.has(hSlot) && watch.bearSet.has(hSlot) ? "G↑/R↓" : watch.bullSet.has(hSlot) ? "G↑" : watch.bearSet.has(hSlot) ? "R↓" : "★";
        journal.snapshots.unshift({
          id: hId,
          date: dateStr,
          symbol: snap.symbol,
          slotTime: hSlot,
          role: hRole,
          color: hColor,
          bodyRatio: hBr,
          spotClose: Number(hb.c.toFixed(2)),
          optVolRatio: hOpt.optVolRatio,
          ceBuyerPct: 50,
          peBuyerPct: 50,
          pcr: 1,
          peMinusCeOiL: 0,
          futBuildup: "HIST_OHLCV",
          futBuyPct: 50,
          futBasis: 0,
          futOiDayChgPct: 0,
          hwWeightedChgPct: 0,
          deltaVsNormal: {
            normalBarsSeen: runningNormalVols.length,
            volDiffX: hVolDiff,
            futBuyShiftPct: 0,
            futBasisShift: 0,
            oiFlowShiftL: 0,
            hwShiftPct: 0,
            optBuyImbalance: 0,
          },
          bigPlayerVerdict: hVerdict,
          orderFlowScore: hFlow,
          changeSummary: `Backfilled OptVol ${hOpt.optVolRatio}x (${hVolDiff >= 0 ? "+" : ""}${hVolDiff}x vs ${runningNormalVols.length} normal bars)`,
          capturedAt: `${hSlot} OHLCV`,
          verification: { status: "PENDING" },
        });
        journal.snapshots = journal.snapshots.slice(0, 250);
        dirty = true;
      }
    }

    const optM = computeOptMetricsFromCandles(snap.optCandlesByKey, barTs);
    const ocM = computeOcMicrostructure(snap.rows);
    const fut = _lastFuturesBySymbol[snap.symbol] || null;
    const hwInfo = macro?.constituents?.[snap.symbol] || {};
    const hwPct = Number(Number(hwInfo.weightedChangePct ?? 0).toFixed(2));
    const futBuyPct = Number(fut?.futBuyPct ?? 50);
    const futBasis = Number(fut?.futBasis ?? 0);

    const sample = {
      optVolRatio: optM.optVolRatio,
      ceBuyerPct: ocM.ceBuyerPct,
      peBuyerPct: ocM.peBuyerPct,
      futBuyPct,
      futBasis,
      peMinusCeOiL: ocM.peMinusCeOiL,
      hwPct,
    };

    if (!isKey) {
      const prevN = journal.normalBaselines[snap.symbol]?.n || 0;
      const baseAfter = updateNormalBaseline(journal, snap.symbol, dateStr, barTs, sample);
      if (baseAfter.n !== prevN) dirty = true;
      continue;
    }

    const id = `${dateStr}_${snap.symbol}_${slotTime}`;
    const existingIdx = journal.snapshots.findIndex((x) => x.id === id);
    const base = journal.normalBaselines[snap.symbol]?.date === dateStr ? journal.normalBaselines[snap.symbol] : sample;

    const rng = Math.max(bar.h - bar.l, 0.01);
    const bodyRatio = Number((Math.abs(bar.c - bar.o) / rng).toFixed(2));
    const color = bar.c >= bar.o ? "GREEN" : "RED";
    const volDiffX = Number((optM.optVolRatio - (base.avgOptVolRatio ?? 1)).toFixed(2));
    const futBuyShiftPct = Number((futBuyPct - (base.avgFutBuyPct ?? 50)).toFixed(1));
    const futBasisShift = Number((futBasis - (base.avgFutBasis ?? futBasis)).toFixed(2));
    const oiFlowShiftL = Number((ocM.peMinusCeOiL - (base.avgPeMinusCeOiL ?? ocM.peMinusCeOiL)).toFixed(2));
    const hwShiftPct = Number((hwPct - (base.avgHwPct ?? hwPct)).toFixed(2));
    const optBuyImbalance = Number((ocM.ceBuyerPct - ocM.peBuyerPct).toFixed(1));

    // Score actual big-player activity vs normal bars today
    let flowScore = 0;
    const isBull = color === "GREEN";
    const volSurge = optM.optVolRatio >= 1.25 || volDiffX >= 0.25;
    if (isBull) {
      if (volSurge) flowScore += 1;
      if (futBuyShiftPct >= 4 || (fut?.futScore ?? 0) >= 2) flowScore += 1;
      if (oiFlowShiftL >= 5 || futBasisShift >= 3) flowScore += 1;
      if (hwShiftPct >= 0.08 || optBuyImbalance >= 4) flowScore += 1;
    } else {
      if (volSurge) flowScore -= 1;
      if (futBuyShiftPct <= -4 || (fut?.futScore ?? 0) <= -2) flowScore -= 1;
      if (oiFlowShiftL <= -5 || futBasisShift <= -3) flowScore -= 1;
      if (hwShiftPct <= -0.08 || optBuyImbalance <= -4) flowScore -= 1;
    }

    let bigPlayerVerdict = "MIXED_FLOW";
    if (isBull && flowScore >= 2) bigPlayerVerdict = "INSTITUTIONAL_ACCUMULATION";
    else if (!isBull && flowScore <= -2) bigPlayerVerdict = "INSTITUTIONAL_DISTRIBUTION";
    else if (optM.optVolRatio < 1.1 && Math.abs(flowScore) <= 1) bigPlayerVerdict = "QUIET_MOVE";

    const role = watch.bullSet.has(slotTime) && watch.bearSet.has(slotTime)
      ? "G↑/R↓"
      : watch.bullSet.has(slotTime)
        ? "G↑"
        : watch.bearSet.has(slotTime)
          ? "R↓"
          : "★";

    const changeParts = [
      `OptVol ${optM.optVolRatio}x (${volDiffX >= 0 ? "+" : ""}${volDiffX}x vs avg)`,
      `FutBuy ${futBuyPct}% (${futBuyShiftPct >= 0 ? "+" : ""}${futBuyShiftPct}%)`,
      `OI Δ ${oiFlowShiftL >= 0 ? "+" : ""}${oiFlowShiftL}L`,
      fut?.buildupType ? `${fut.buildupType}` : null,
    ].filter(Boolean);

    const record = {
      id,
      date: dateStr,
      symbol: snap.symbol,
      slotTime,
      role,
      color,
      bodyRatio,
      spotClose: Number(bar.c.toFixed(2)),
      optVolRatio: optM.optVolRatio,
      ceBuyerPct: ocM.ceBuyerPct,
      peBuyerPct: ocM.peBuyerPct,
      pcr: ocM.pcr,
      peMinusCeOiL: ocM.peMinusCeOiL,
      futBuildup: fut?.buildupType || "NEUTRAL",
      futBuyPct,
      futBasis,
      futOiDayChgPct: Number(fut?.futOiDayChgPct ?? 0),
      hwWeightedChgPct: hwPct,
      deltaVsNormal: {
        normalBarsSeen: base.n || 0,
        volDiffX,
        futBuyShiftPct,
        futBasisShift,
        oiFlowShiftL,
        hwShiftPct,
        optBuyImbalance,
      },
      bigPlayerVerdict,
      orderFlowScore: Math.max(-4, Math.min(4, flowScore)),
      changeSummary: changeParts.join(" · "),
      capturedAt: new Date().toLocaleTimeString("en-IN"),
      verification: existingIdx >= 0 ? journal.snapshots[existingIdx].verification : { status: "PENDING" },
    };

    if (existingIdx >= 0) {
      journal.snapshots[existingIdx] = record;
    } else {
      journal.snapshots.unshift(record);
    }
    journal.snapshots = journal.snapshots.slice(0, 250);
    dirty = true;
  }

  if (dirty) {
    recomputeLearnedSummary(journal);
    saveTimingJournal(journal);
  }
  return getTimingRadarForUi(vaultStats);
}

/**
 * Automatically checks prior day key-timing snapshots against the actual next 09:15 Open
 * so the bot learns whether big-player order-flow confirmations really beat quiet candles.
 */
export function verifyPendingTimingSnapshots(candlesBySymbol = {}) {
  const journal = loadTimingJournal();
  const pending = journal.snapshots.filter((s) => s.verification?.status !== "VERIFIED");
  if (!pending.length) return journal;

  let changed = false;
  for (const s of pending) {
    const bars = candlesBySymbol[s.symbol] || [];
    if (!bars.length) continue;
    const prevBars = bars.filter((b) => String(b.ts).slice(0, 10) === s.date);
    const nextBar = bars.find((b) => String(b.ts).slice(0, 10) > s.date);
    if (!nextBar) continue;

    const prevClose = prevBars.length ? prevBars[prevBars.length - 1].c : s.spotClose;
    const nextOpen = nextBar.o;
    const nextDate = String(nextBar.ts).slice(0, 10);
    if (!(prevClose > 0) || !(nextOpen > 0)) continue;

    const gapPts = Number((nextOpen - prevClose).toFixed(2));
    const gapPct = Number(((gapPts / prevClose) * 100).toFixed(2));
    const expectedUp = s.color === "GREEN";
    const hit = expectedUp ? gapPct > 0.03 : gapPct < -0.03;

    s.verification = {
      status: "VERIFIED",
      targetDate: nextDate,
      prevClose: Number(prevClose.toFixed(2)),
      nextOpen: Number(nextOpen.toFixed(2)),
      actualGapPts: gapPts,
      actualGapPct: gapPct,
      hit,
      verifiedAt: new Date().toLocaleTimeString("en-IN"),
    };
    changed = true;
  }

  if (changed) {
    recomputeLearnedSummary(journal);
    saveTimingJournal(journal);
  }
  return journal;
}

/**
 * Provides dynamic order-flow confirmation adjustment for gap_predictor.js
 * from today's live key-timing captures + verified big-player & per-slot rolling accuracy
 * (automatically throttles slots/signals that repeatedly failed live verification).
 */
export function getTimingOrderFlowBoost(symbol, dateStr) {
  const journal = loadTimingJournal();
  const todayRows = journal.snapshots.filter((s) => s.symbol === symbol && s.date === dateStr);
  if (!todayRows.length) {
    return { orderFlowBoost: 0, flowEvents: 0, throttledSlots: [], bigPlayerAccPct: journal.learnedSummary?.bigPlayerAccPct ?? null, note: null };
  }

  const slotStats = journal.learnedSummary?.slotStats || {};
  let accCount = 0;
  let distCount = 0;
  let quietCount = 0;
  let scoreSum = 0;
  const throttledSlots = [];

  for (const r of todayRows) {
    const st = slotStats[`${symbol}_${r.slotTime}`];
    let w = 1.0;
    if (st && st.total >= 3 && st.accPct != null) {
      if (st.accPct < 45) {
        w = 0.25;
        throttledSlots.push(`${r.slotTime}(${st.accPct}%)`);
      } else if (st.accPct >= 62) {
        w = 1.2;
      }
    }
    scoreSum += Number(r.orderFlowScore || 0) * w;
    if (r.bigPlayerVerdict === "INSTITUTIONAL_ACCUMULATION") accCount += 1;
    else if (r.bigPlayerVerdict === "INSTITUTIONAL_DISTRIBUTION") distCount += 1;
    else if (r.bigPlayerVerdict === "QUIET_MOVE") quietCount += 1;
  }

  let boost = Math.max(-3, Math.min(3, Math.round(scoreSum / Math.max(1, todayRows.length * 0.6))));
  const bigVerified = journal.learnedSummary?.bigPlayerVerified || 0;
  const bigAccPct = journal.learnedSummary?.bigPlayerAccPct ?? null;
  if (bigVerified >= 3 && bigAccPct != null && bigAccPct < 45) {
    boost = Math.round(boost * 0.5);
  }
  if (quietCount > accCount + distCount) boost = 0;
  const latest = todayRows[0];
  return {
    orderFlowBoost: boost,
    flowEvents: todayRows.length,
    accCount,
    distCount,
    quietCount,
    throttledSlots,
    bigPlayerAccPct: bigAccPct,
    note: `${latest.slotTime} ${latest.bigPlayerVerdict}${throttledSlots.length ? ` · Throttled:${throttledSlots.join(",")}` : ""} (${latest.changeSummary})`,
  };
}

export function getTimingRadarForUi(vaultStats = null) {
  const journal = loadTimingJournal();
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const latestDate = journal.snapshots[0]?.date || todayStr;
  const activeSnapshots = journal.snapshots.filter((s) => s.date === latestDate).slice(0, 12);
  const recentVerified = journal.snapshots.filter((s) => s.verification?.status === "VERIFIED").slice(0, 9);

  const watchedSlotsBySymbol = {};
  if (vaultStats) {
    for (const sym of Object.keys(vaultStats)) {
      watchedSlotsBySymbol[sym] = getWatchedSlotsForSymbol(sym, vaultStats).all;
    }
  }

  return {
    activeDate: latestDate,
    isToday: latestDate === todayStr,
    watchedSlotsBySymbol,
    activeSnapshots,
    recentVerified,
    normalBaselines: journal.normalBaselines,
    learnedSummary: journal.learnedSummary,
  };
}
