/**
 * Multi-JSON Dataset Split Integrity & Version Tracker (agent_platform/data_store/dataset_versioner.js)
 *
 * Keeps immutable SHA-256 dataset split manifests across multi-JSON shards (no SQL required)
 * and guarantees TRAIN_EVEN, HOLDOUT_ODD, and HOLDOUT_FINAL_BLIND have zero file overlap.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { appendToJsonShard, queryJsonShard } from "./json_shard_store.js";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const INDEX_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "dataset_versions_latest.json");

export function partitionVaultFilesDisjoint(symFiles = []) {
  const sorted = [...symFiles].sort();
  const trainFiles = [];
  const valHoldoutFiles = [];
  const blindHoldoutFiles = [];

  for (let idx = 0; idx < sorted.length; idx += 1) {
    const mod = idx % 6;
    if (mod === 5) blindHoldoutFiles.push(sorted[idx]);
    else if (mod === 1 || mod === 3) valHoldoutFiles.push(sorted[idx]);
    else trainFiles.push(sorted[idx]);
  }
  return { trainFiles, valHoldoutFiles, blindHoldoutFiles };
}

export function verifyDatasetSplitIntegrity(trainFiles = [], valHoldoutFiles = [], blindHoldoutFiles = []) {
  const trainSet = new Set(trainFiles);
  const valSet = new Set(valHoldoutFiles);
  const blindSet = new Set(blindHoldoutFiles);

  const overlapTrainVal = [...trainSet].filter((f) => valSet.has(f));
  const overlapTrainBlind = [...trainSet].filter((f) => blindSet.has(f));
  const overlapValBlind = [...valSet].filter((f) => blindSet.has(f));
  const totalOverlap = overlapTrainVal.length + overlapTrainBlind.length + overlapValBlind.length;

  return {
    ok: totalOverlap === 0,
    totalOverlap,
    counts: {
      train: trainSet.size,
      validation: valSet.size,
      blindHoldout: blindSet.size,
    },
    overlaps: {
      trainVal: overlapTrainVal,
      trainBlind: overlapTrainBlind,
      valBlind: overlapValBlind,
    },
  };
}

export function computeSplitSignature({ configHash = "", trainCount = 0, valCount = 0, blindCount = 0, trainFiles = [], blindFiles = [] } = {}) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ configHash, trainCount, valCount, blindCount, headTrain: trainFiles.slice(0, 6), headBlind: blindFiles.slice(0, 6) }))
    .digest("hex")
    .slice(0, 16);
}

function itemKey(d, idx) {
  return d?.unitKey || `${d?.symbol || "SYM"}_${d?.expiry || d?.label || d?.date || d?.idxCandles?.[0]?.ts || idx}`;
}

export function recordDatasetVersion({ configHash = "", trainVault = null, holdoutVault = null, blindVault = null } = {}) {
  ensureDir(path.dirname(INDEX_FILE));
  const trainFiles = (trainVault?.all?.dataset || []).map(itemKey);
  const valFiles = (holdoutVault?.all?.dataset || []).map(itemKey);
  const blindFiles = (blindVault?.all?.dataset || []).map(itemKey);

  const integrity = verifyDatasetSplitIntegrity(trainFiles, valFiles, blindFiles);
  const shortCfgHash = crypto.createHash("sha256").update(String(configHash || "")).digest("hex").slice(0, 16);
  const signature = computeSplitSignature({
    configHash: shortCfgHash,
    trainCount: trainVault?.filesCount || 0,
    valCount: holdoutVault?.filesCount || 0,
    blindCount: blindVault?.filesCount || 0,
    trainFiles,
    blindFiles,
  });

  const entry = {
    versionId: `DS_${Date.now()}`,
    signature,
    configHash: shortCfgHash,
    integrityOk: integrity.ok,
    counts: {
      trainFiles: trainVault?.filesCount || 0,
      trainCandles: trainVault?.all?.totalCandles || 0,
      valFiles: holdoutVault?.filesCount || 0,
      valCandles: holdoutVault?.all?.totalCandles || 0,
      blindFiles: blindVault?.filesCount || 0,
      blindCandles: blindVault?.all?.totalCandles || 0,
    },
    recordedAt: new Date().toISOString(),
  };

  appendToJsonShard("dataset_versions", entry);
  writeJsonAtomic(INDEX_FILE, entry);
  return entry;
}

export function getLatestDatasetVersion() {
  return readJsonSafe(INDEX_FILE, null);
}

export function listDatasetVersions(limit = 15) {
  return queryJsonShard("dataset_versions", { limit });
}
