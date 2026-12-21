/**
 * Git & Worktree Inspection Tool Contracts (agent_platform/tools/git_tools.js)
 */

import {
  createIsolatedWorktree,
  getGitContext,
  getGitDiff,
  getWorktreeStatusAndDiff,
  removeIsolatedWorktree,
} from "../repository/git_manager.js";

export const GIT_TOOLS = {
  git_context: () => getGitContext(),
  git_diff: (args = {}) => getGitDiff(args),
  worktree_create: (taskId) => createIsolatedWorktree(taskId),
  worktree_diff: (wtPath) => getWorktreeStatusAndDiff(wtPath),
  worktree_remove: (taskId) => removeIsolatedWorktree(taskId),
};
