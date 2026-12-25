import type { PreloadApi } from '../../../../../preload/api-types'
import { toRuntimeWorktreeSelector } from '../../../runtime/rpc/targets/runtime-worktree-selector'
import { resolveRuntimeWorktreeByPath } from '../workspaces/web-runtime-worktree-catalog'
import { callRuntimeResult, getRemoteRuntimeStatus } from '../../runtime/client/web-runtime-calls'
import {
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
  GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { assertWebRuntimeGitCapability } from './web-git-commit-actions-api'
import { GIT_READ_TIMEOUT_MS } from '../../../../../shared/git/commands/git-command-timeout'

export function createGitHistoryApi(): Pick<
  PreloadApi['git'],
  'history' | 'refs' | 'blame' | 'commitLineDiff'
> {
  return {
    refs: async ({ worktreePath, query }) => {
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult('git.refs', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        query
      })
    },
    history: async ({
      worktreePath,
      limit,
      baseRef,
      branchOnly,
      branchListOnly,
      ancestryPath,
      skip,
      refs,
      historyToken,
      wakeWslDistro,
      path,
      follow,
      author,
      authorExact
    }) => {
      const filtered = path !== undefined || follow !== undefined || author !== undefined
      if (ancestryPath === true) {
        await assertWebRuntimeGitCapability(
          GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
          GIT_VIEW_UPDATE_REQUIRED_MESSAGE
        )
      } else if (filtered) {
        await assertWebRuntimeGitCapability(
          GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
          GIT_VIEW_UPDATE_REQUIRED_MESSAGE
        )
      }
      // Hosts without the exact author match keep matching a substring, as before.
      const exact =
        authorExact === true &&
        (await getRemoteRuntimeStatus()).capabilities?.includes(
          GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY
        ) === true
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult(
        'git.history',
        {
          worktree: toRuntimeWorktreeSelector(worktree.id),
          limit,
          baseRef,
          branchOnly,
          branchListOnly,
          ancestryPath,
          refs,
          historyToken,
          skip,
          path,
          follow,
          author,
          ...(exact ? { authorExact: true } : {}),
          ...(wakeWslDistro ? { wakeWslDistro: true } : {})
        },
        // A filter can walk the whole history; outlast the host's Git read timeout.
        filtered || ancestryPath ? GIT_READ_TIMEOUT_MS + 10_000 : undefined
      )
    },
    blame: async ({ worktreePath, filePath, knownHeadOid, includeWorkingTree, revision }) => {
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult(
        'git.blame',
        {
          worktree: toRuntimeWorktreeSelector(worktree.id),
          filePath,
          knownHeadOid,
          includeWorkingTree,
          revision
        },
        // Large files with long history take seconds to blame, past the 30s default.
        120_000
      )
    },
    commitLineDiff: async ({ worktreePath, oid, path, originalLine }) => {
      const worktree = await resolveRuntimeWorktreeByPath(worktreePath)
      return callRuntimeResult('git.commitLineDiff', {
        worktree: toRuntimeWorktreeSelector(worktree.id),
        oid,
        path,
        originalLine
      })
    }
  }
}
