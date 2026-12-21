/**
 * Repository Static Import & Dependency Mapper (agent_platform/repository/dependency_mapper.js)
 *
 * Maps ESM / React relative imports so Lead Engineer & Developer see upstream/downstream blast radius
 * before planning or touching any backend or frontend file.
 */

import fs from "fs";
import path from "path";
import { buildWholeProjectIndex } from "./project_indexer.js";

export function buildDependencyGraph() {
  const idx = buildWholeProjectIndex();
  const byAbs = new Map(idx.files.map((f) => [path.normalize(f.absPath), f.relPath]));
  const importsOf = new Map();
  const importedBy = new Map();

  for (const f of idx.files) {
    if (f.kind !== "BACKEND" && f.kind !== "FRONTEND" && f.kind !== "SCRIPT" && f.kind !== "TEST") continue;
    importsOf.set(f.relPath, []);
    let txt = "";
    try { txt = fs.readFileSync(f.absPath, "utf8"); } catch { continue; }
    const deps = new Set();
    for (const m of txt.matchAll(/(?:from|import\s*\()\s*["'](\.[^"']+)["']/g)) {
      const target = path.normalize(path.resolve(path.dirname(f.absPath), m[1]));
      const depRel = byAbs.get(target) || byAbs.get(`${target}.js`) || byAbs.get(`${target}.jsx`);
      if (depRel) deps.add(depRel);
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
