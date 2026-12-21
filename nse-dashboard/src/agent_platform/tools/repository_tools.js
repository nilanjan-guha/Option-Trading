/**
 * Repository Read & Search Tool Contracts (agent_platform/tools/repository_tools.js)
 */

import { grepRepository, searchWholeRepository } from "../repository/code_search.js";
import { getFileDependencies } from "../repository/dependency_mapper.js";
import { listRepoTree, readRepoFile } from "../repository/file_reader.js";
import { getWholeProjectIndexStats } from "../repository/project_indexer.js";

export const REPOSITORY_TOOLS = {
  repo_stats: () => getWholeProjectIndexStats(),
  repo_tree: (args = {}) => listRepoTree(args),
  repo_read: (args = {}) => readRepoFile(args.relPath, args),
  repo_search: (args = {}) => searchWholeRepository(args.query, args),
  repo_grep: (args = {}) => grepRepository(args.pattern, args),
  repo_deps: (args = {}) => getFileDependencies(args.relPath),
};
