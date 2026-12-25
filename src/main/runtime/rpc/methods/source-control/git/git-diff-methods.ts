import { defineMethod } from '../../../core'
import {
  remoteRpcContentBudget,
  remoteRpcResultExceedsContentBudget
} from '../../../../../../shared/remote-runtime/rpc/remote-rpc-content-budget'
import {
  GitBranchDiff,
  GitCommitDiff,
  GitCommitLineDiff,
  GitBlame,
  GitDiff
} from '../../../../../../shared/rpc-contract/source-control/git-params'

// Only WebSocket callers set clientKind; local/in-process diffs retain uncapped fidelity.
export function remoteDiffContentBudget(
  clientKind: 'mobile' | 'runtime' | undefined,
  requestId: string | undefined
): number | undefined {
  return clientKind && requestId ? remoteRpcContentBudget(requestId) : undefined
}

export const GIT_DIFF_METHODS = [
  defineMethod({
    name: 'git.diff',
    permission: 'workspace',
    share: 'not-shared',
    params: GitDiff,
    handler: async (params, { runtime, clientKind, requestId }) =>
      runtime.getRuntimeGitDiff(
        params.worktree,
        params.filePath,
        params.staged,
        params.compareAgainstHead,
        remoteDiffContentBudget(clientKind, requestId),
        params.oldPath,
        params.encoding,
        params.wakeWslDistro === true
      )
  }),
  defineMethod({
    name: 'git.branchDiff',
    permission: 'workspace',
    share: 'not-shared',
    params: GitBranchDiff,
    handler: async (params, { runtime, clientKind, requestId }) =>
      runtime.getRuntimeGitBranchDiff(
        params.worktree,
        params.compare,
        params.filePath,
        params.oldPath,
        remoteDiffContentBudget(clientKind, requestId),
        params.encoding,
        params.wakeWslDistro === true
      )
  }),
  defineMethod({
    name: 'git.commitDiff',
    permission: 'workspace',
    share: 'not-shared',
    params: GitCommitDiff,
    handler: async (params, { runtime, clientKind, requestId }) =>
      runtime.getRuntimeGitCommitDiff(
        params.worktree,
        {
          commitOid: params.commitOid,
          parentOid: params.parentOid,
          filePath: params.filePath,
          oldPath: params.oldPath
        },
        remoteDiffContentBudget(clientKind, requestId),
        params.encoding,
        params.wakeWslDistro === true
      )
  }),
  defineMethod({
    name: 'git.commitLineDiff',
    permission: 'workspace',
    share: 'not-shared',
    params: GitCommitLineDiff,
    handler: async ({ worktree, ...params }, { runtime, clientKind, requestId }) => {
      const result = await runtime.getRuntimeGitCommitLineDiff(worktree, params)
      const budget = remoteDiffContentBudget(clientKind, requestId)
      return budget !== undefined &&
        remoteRpcResultExceedsContentBudget(result, budget, ['oldLine', 'newLine'])
        ? null
        : result
    }
  }),
  defineMethod({
    name: 'git.blame',
    permission: 'workspace',
    share: 'not-shared',
    params: GitBlame,
    handler: async (params, { runtime, clientKind, requestId }) => {
      const result = await runtime.getRuntimeGitBlame(
        params.worktree,
        params.filePath,
        params.knownHeadOid,
        params.includeWorkingTree,
        params.revision
      )
      const budget = remoteDiffContentBudget(clientKind, requestId)
      // The reply carries the HEAD text; past the remote reply budget it would be refused anyway.
      if (
        budget === undefined ||
        !remoteRpcResultExceedsContentBudget(result, budget, ['headText', 'indexText'])
      ) {
        return result
      }
      let baseline = result
      if (result.kind === 'ready' && result.origins) {
        const { origins: _origins, ...withoutOrigins } = result
        baseline = withoutOrigins
        if (!remoteRpcResultExceedsContentBudget(baseline, budget, ['headText', 'indexText'])) {
          return baseline
        }
      }
      const { indexText, ...withoutIndex } = baseline
      return indexText !== undefined &&
        !remoteRpcResultExceedsContentBudget(withoutIndex, budget, ['headText'])
        ? withoutIndex
        : { kind: 'too-large' as const }
    }
  })
]
