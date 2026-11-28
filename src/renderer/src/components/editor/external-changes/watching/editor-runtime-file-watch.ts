import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import { FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  FOLDER_ROOT_REPO_PATH,
  parseFolderNestedGitSelector
} from '../../../../../../shared/folder-workspaces/folder-nested-git'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { subscribeRuntimeFileChanges } from '@/runtime/files/watching/runtime-file-watch-client'
import { recordRuntimeNestedFileSelectorSupport } from '@/runtime/files/addressing/runtime-nested-file-address'
import { subscribeRuntimeHostContactRegained } from '@/runtime/hosts/connections/runtime-host-contact-regained'
import { onRuntimeEnvironmentsRetired } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { isRuntimeEnvironmentPairingChangedError } from '@/runtime/rpc/environment-revisions/runtime-environment-pairing-refresh'
import type { EditorExternalWatchTarget } from './editor-external-watch-targets'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

// A reconnect can refuse the re-watch mid transport swap; without a retry Source Control waits for its 60 s poll.
const PAIRING_REFUSAL_RETRY_DELAYS_MS = [250, 1_000, 4_000]

function isAtOrUnder(path: string, root: string): boolean {
  const normalized = normalizeRuntimePathForComparison(path)
  return normalized === root || normalized.startsWith(`${root}/`)
}

/** Narrows a folder-root payload to one nested repo, reported under the repo's own path. */
function scopeToNestedRepo(payload: FsChangedPayload, repoPath: string): FsChangedPayload | null {
  const root = normalizeRuntimePathForComparison(repoPath)
  const events = payload.events.flatMap((event) =>
    event.kind === 'overflow'
      ? [{ ...event, absolutePath: repoPath }]
      : isAtOrUnder(event.absolutePath, root) ||
          (event.oldAbsolutePath !== undefined && isAtOrUnder(event.oldAbsolutePath, root))
        ? [event]
        : []
  )
  return events.length > 0 ? { ...payload, worktreePath: repoPath, events } : null
}

/** Hosts without nested selectors watch the folder root; null means the nested selector works. */
async function resolveNestedFallback(
  target: EditorExternalWatchTarget & { runtimeEnvironmentId: string }
): Promise<EditorExternalWatchTarget['nestedFallback'] | null> {
  const fallback = target.nestedFallback
  if (!fallback) {
    return null
  }
  // A root repo and its owning folder watch the same path, even on hosts that predate `.`.
  if (parseFolderNestedGitSelector(target.worktreeId)?.relativePath === FOLDER_ROOT_REPO_PATH) {
    return fallback
  }
  const supported = await runtimeEnvironmentSupportsCapability(
    target.runtimeEnvironmentId,
    FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY
  ).then(
    (answer) => {
      // Reloads and disk checks of this host's nested tabs then read through the folder too.
      recordRuntimeNestedFileSelectorSupport(target.runtimeEnvironmentId, answer)
      return answer
    },
    () => false
  )
  return supported ? null : fallback
}

export function subscribeEditorRuntimeFileWatch(
  target: EditorExternalWatchTarget & { runtimeEnvironmentId: string },
  onPayload: (payload: FsChangedPayload) => void,
  onError: (error: unknown) => void,
  onCatchUp: () => void
): () => void {
  let disposed = false
  let attempt = 0
  let unsubscribe: (() => void) | null = null
  let pairingRetries = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const clearRetry = (): void => {
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }
  const retryAfterPairingRefusal = (error: unknown, failedAttempt: number): boolean => {
    if (retryTimer) {
      return true
    }
    const delayMs = PAIRING_REFUSAL_RETRY_DELAYS_MS[pairingRetries]
    if (delayMs === undefined || !isRuntimeEnvironmentPairingChangedError(error)) {
      return false
    }
    pairingRetries += 1
    // No catalog read per watch: main re-reads the current pairing on every subscribe.
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (!disposed && attempt === failedAttempt) {
        start(true)
      }
    }, delayMs)
    return true
  }

  const start = (recovering: boolean): void => {
    if (disposed) {
      return
    }
    clearRetry()
    const currentAttempt = ++attempt
    unsubscribe?.()
    unsubscribe = null
    const isCurrent = (): boolean => !disposed && attempt === currentAttempt
    // Writes between a directory read and the host watcher's install reach neither, so every
    // install re-reads. A recovery also re-reads on acceptance, since install can stay pending.
    let acceptancePending = recovering
    let installPending = true
    const settleInstall = (catchUp: boolean): void => {
      acceptancePending = false
      if (!installPending) {
        return
      }
      installPending = false
      if (catchUp) {
        onCatchUp()
      }
    }
    const fail = (error: unknown): void => {
      if (!isCurrent() || retryAfterPairingRefusal(error, currentAttempt)) {
        return
      }
      settleInstall(recovering)
      onError(error)
    }
    void resolveNestedFallback(target)
      .then((fallback) => {
        if (!isCurrent()) {
          return
        }
        return subscribeRuntimeFileChanges(
          {
            target: runtimeTargetForOwnerEnvironment(target.runtimeEnvironmentId),
            worktreeId: fallback?.worktreeId ?? target.worktreeId,
            worktreePath: fallback?.worktreePath ?? target.worktreePath,
            connectionId: target.connectionId
          },
          (payload) => {
            const scoped = fallback ? scopeToNestedRepo(payload, target.worktreePath) : payload
            if (scoped && isCurrent()) {
              onPayload(scoped)
            }
          },
          fail,
          () => {
            if (isCurrent()) {
              pairingRetries = 0
              settleInstall(true)
            }
          }
        )
      })
      .then((stop) => {
        if (!stop) {
          return
        }
        if (!isCurrent()) {
          stop()
          return
        }
        unsubscribe = stop
        if (acceptancePending) {
          acceptancePending = false
          onCatchUp()
        }
      })
      .catch(fail)
  }
  const stopContact = subscribeRuntimeHostContactRegained(target.runtimeEnvironmentId, () => {
    pairingRetries = 0
    start(true)
  })
  const stopRetirement = onRuntimeEnvironmentsRetired((ids) => {
    if (ids.includes(target.runtimeEnvironmentId)) {
      dispose()
    }
  })
  function dispose(): void {
    if (disposed) {
      return
    }
    disposed = true
    attempt += 1
    clearRetry()
    unsubscribe?.()
    unsubscribe = null
    stopContact()
    stopRetirement()
  }
  start(false)
  return dispose
}
