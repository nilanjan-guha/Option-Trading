/**
 * Repository Static Import, Python Dependency & Architecture Mapper
 * (agent_platform/repository/dependency_mapper.js)
 *
 * Maps ESM / React / TypeScript relative imports AND Python `ml_service` imports
 * so Lead Engineer, Architect & Developers see full blast radius and API maps
 * before touching any backend, frontend, test, or ML file.
 */

import fs from "fs";
import path from "path";
import { buildWholeProjectIndex, REPO_ROOT } from "./project_indexer.js";

const JS_EXTS = ["", ".js", ".mjs", ".jsx", ".ts", ".tsx", "/index.js", "/index.jsx", "/index.ts", "/index.tsx"];

export function buildDependencyGraph() {
  const idx = buildWholeProjectIndex();
  const byAbs = new Map(idx.files.map((f) => [path.normalize(f.absPath), f.relPath]));
  const importsOf = new Map();
  const importedBy = new Map();

  for (const f of idx.files) {
    if (!["BACKEND", "FRONTEND", "SCRIPT", "TEST", "PYTHON"].includes(f.kind)) continue;
    importsOf.set(f.relPath, []);
    let txt = "";
    try { txt = fs.readFileSync(f.absPath, "utf8"); } catch { continue; }
    const deps = new Set();

    if (f.kind === "PYTHON") {
      for (const m of txt.matchAll(/^(?:from|import)\s+([a-zA-Z0-9_.]+)/gm)) {
        const modPath = m[1].replace(/\./g, "/");
        const candidates = [
          path.normalize(path.join(REPO_ROOT, `${modPath}.py`)),
          path.normalize(path.join(REPO_ROOT, modPath, "__init__.py")),
          path.normalize(path.join(path.dirname(f.absPath), `${modPath}.py`)),
        ];
        for (const c of candidates) {
          const depRel = byAbs.get(c);
          if (depRel && depRel !== f.relPath) deps.add(depRel);
        }
      }
    } else {
      for (const m of txt.matchAll(/(?:from|import\s*\()\s*["'](\.[^"']+)["']/g)) {
        const baseTarget = path.normalize(path.resolve(path.dirname(f.absPath), m[1]));
        for (const ext of JS_EXTS) {
          const depRel = byAbs.get(ext.startsWith("/") ? path.normalize(baseTarget + ext) : `${baseTarget}${ext}`);
          if (depRel) {
            deps.add(depRel);
            break;
          }
        }
      }
    }

    const list = [...deps];
    importsOf.set(f.relPath, list);
    for (const d of list) {
      if (!importedBy.has(d)) importedBy.set(d, []);
      importedBy.get(d).push(f.relPath);
    }
  }

  return { importsOf, importedBy };
}

export function getFileDependencies(relPath = "") {
  const clean = String(relPath || "").replace(/\\/g, "/").replace(/^nse-dashboard\//, "");
  const { importsOf, importedBy } = buildDependencyGraph();
  return {
    relPath: clean,
    imports: importsOf.get(clean) || [],
    importedBy: importedBy.get(clean) || [],
  };
}

export function buildArchitectureMap() {
  const idx = buildWholeProjectIndex();
  const { importsOf, importedBy } = buildDependencyGraph();
  const apiEndpoints = [];
  for (const f of idx.files) {
    for (const sym of f.symbols || []) {
      if (/^(GET|POST|PUT|DELETE)\s+\//.test(sym)) {
        apiEndpoints.push({ endpoint: sym, file: f.relPath });
      }
    }
  }
  const modules = {};
  for (const f of idx.files) {
    if (!modules[f.repoModule]) modules[f.repoModule] = { files: 0, lines: 0, kinds: {} };
    modules[f.repoModule].files += 1;
    modules[f.repoModule].lines += f.lines || 0;
    modules[f.repoModule].kinds[f.kind] = (modules[f.repoModule].kinds[f.kind] || 0) + 1;
  }
  const hubs = [...importedBy.entries()]
    .map(([relPath, dependents]) => ({ relPath, fanIn: dependents.length, fanOut: (importsOf.get(relPath) || []).length }))
    .sort((a, b) => b.fanIn - a.fanIn)
    .slice(0, 12);

  return {
    gitHead: idx.gitHead,
    totalFiles: idx.files.length,
    totalChunks: idx.chunks.length,
    modules,
    topHubs: hubs,
    apiEndpointsCount: apiEndpoints.length,
    apiEndpoints: apiEndpoints.slice(0, 40),
  };
}
