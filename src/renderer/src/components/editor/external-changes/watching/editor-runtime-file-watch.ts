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
import type { EditorExternalWatchTarget } from './editor-external-watch-targets'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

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

  const start = (recovering: boolean): void => {
    if (disposed) {
      return
    }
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
      if (isCurrent()) {
        settleInstall(recovering)
        onError(error)
      }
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
  const stopContact = subscribeRuntimeHostContactRegained(target.runtimeEnvironmentId, () =>
    start(true)
  )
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
    unsubscribe?.()
    unsubscribe = null
    stopContact()
    stopRetirement()
  }
  start(false)
  return dispose
}
