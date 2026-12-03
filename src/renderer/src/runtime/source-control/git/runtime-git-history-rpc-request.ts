import type { GitHistoryOptions } from '../../../../../shared/git/history/git-history-types'
import { getFixedGitHistoryRange } from '../../../../../shared/git/history/git-history-revisions'
import { GIT_READ_TIMEOUT_MS } from '../../../../../shared/git/commands/git-command-timeout'
import {
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
  GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RuntimeGitContext } from './runtime-git-client-context'
import { assertRuntimeGitCapability } from './runtime-git-commit-actions-client'
import { gateRuntimeGitHistoryAuthorExact } from './runtime-git-history-author'

// A filter can walk the whole history before a page fills; outlast the host's Git read timeout.
const FILTERED_HISTORY_TIMEOUT_MS = GIT_READ_TIMEOUT_MS + 10_000

/** `git.history` params and call options; filters and fixed ranges need a host that supports them. */
export async function runtimeGitHistoryRpcRequest(
  context: Pick<RuntimeGitContext, 'target'>,
  options: GitHistoryOptions
) {
  const filtered =
    options.path !== undefined || options.follow !== undefined || options.author !== undefined
  const capability = options.ancestryPath
    ? GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY
    : getFixedGitHistoryRange(options)
      ? GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY
      : GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY
  const pinned =
    filtered ||
    capability === GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY ||
    capability === GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY
      ? await assertRuntimeGitCapability(context, capability, GIT_VIEW_UPDATE_REQUIRED_MESSAGE)
      : {}
  const params = await gateRuntimeGitHistoryAuthorExact(context.target, options)
  return {
    params,
    callOptions: {
      timeoutMs: filtered || options.ancestryPath ? FILTERED_HISTORY_TIMEOUT_MS : 15_000,
      ...pinned
    }
  }
}
