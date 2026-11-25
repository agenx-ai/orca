import type { GitHistoryOptions } from '../../../../../shared/git/history/git-history-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { runtimeEnvironmentSupportsCapability } from '../../rpc/compatibility/runtime-capability-proof'

/**
 * `options` without `authorExact` for a paired host that predates it, which then keeps matching
 * `author` as a substring; local runtimes ship with this client.
 */
export async function gateRuntimeGitHistoryAuthorExact(
  target: RuntimeClientTarget,
  options: GitHistoryOptions
): Promise<GitHistoryOptions> {
  const { authorExact, ...rest } = options
  if (!authorExact) {
    return rest
  }
  const supported =
    target.kind !== 'environment' ||
    (await runtimeEnvironmentSupportsCapability(
      target.environmentId,
      GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY
    ))
  return supported ? options : rest
}
