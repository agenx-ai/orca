import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useAppStore } from '@/store/index'
import { selectSshConnectionSnapshot } from '@/store/slices/ssh/runtime-environment-ssh-selectors'
import {
  isWindowVisible,
  windowPollSlowdown
} from '@/lib/window-activity/window-visibility-interval'
import {
  ORCA_WORKTREE_FILE_CHANGE_EVENT,
  type WorktreeFileChangeEventDetail
} from '@/runtime/files/watching/worktree-file-change-event'
import { subscribeRuntimeHostContactRegained } from '@/runtime/hosts/connections/runtime-host-contact-regained'
import { normalizeRuntimePathForComparison } from '../../../../../../../shared/file-access/cross-platform-path'
import {
  invalidateOwnerRepoRefs,
  readFolderRepoRefsRevision,
  subscribeFolderRepoRefs
} from '../../folder/folder-repo-refs-invalidation'
import { payloadAffectedRepoPaths } from '../../folder/folder-repos-watch-filter'
import {
  useFolderRepoAutofetch,
  type FolderRepoAutofetchEntry
} from '../../folder/use-folder-repo-autofetch'
import { scmOwnerRefresher } from './scm-owner-status-observers'
import { selectScmPanelVisible } from './scm-panel-visibility'
import {
  readScmRepoStatus,
  sampleScmRepoRefs,
  type ScmStatusReadTarget
} from './scm-repo-status-read'
import type { ScmRepo } from './scm-repo-types'
import { ScmStatusScheduler } from './scm-status-scheduler'
import type { ScmStatusSchedulerDeps } from './scm-status-types'
import type { ScmFolderRoot } from './use-scm-folder-root'
import { isScmHostUnreachable } from './use-scm-repo-reachable'

export type ScmFolderRefreshSettings = {
  /** git.autorefresh: off means one read per selection and on demand only. */
  autorefresh: boolean
  autofetch: boolean | 'all'
  autofetchPeriod: number
}

/** Where a repository's status reads go. */
export function scmRepoStatusTarget(repo: ScmRepo): ScmStatusReadTarget {
  const pushTarget = repo.scope?.worktree.pushTarget
  return {
    worktreeId: repo.worktreeId,
    connectionId: repo.connectionId,
    worktreePath: repo.worktreePath,
    executionHostId: repo.executionHostId,
    gitCopy: repo.scope?.gitCopy ?? null,
    ...(pushTarget ? { pushTarget } : {})
  }
}

function createSchedulerDeps(): ScmStatusSchedulerDeps {
  return {
    readStatus: (repo, request) =>
      readScmRepoStatus(scmRepoStatusTarget(repo), {
        admissionTier: request.tier,
        signal: request.signal,
        shouldApply: request.shouldApply
      }),
    sampleRefs: (repo, request) => sampleScmRepoRefs(repo.key, scmRepoStatusTarget(repo), request),
    ownerRefresh: scmOwnerRefresher,
    isReachable: (repo) =>
      !isScmHostUnreachable(useAppStore.getState(), repo.target, repo.connectionId),
    isHuge: (repo) => useAppStore.getState().gitStatusHugeByWorktree[repo.worktreeId] !== undefined,
    hasStatus: (repo) => Object.hasOwn(useAppStore.getState().gitStatusByWorktree, repo.worktreeId),
    refsRevision: readFolderRepoRefsRevision,
    windowVisible: isWindowVisible,
    pollSlowdown: windowPollSlowdown,
    subscribeWindow: (onVisibilityChange, onFocus) => {
      document.addEventListener('visibilitychange', onVisibilityChange)
      window.addEventListener('focus', onFocus)
      return () => {
        document.removeEventListener('visibilitychange', onVisibilityChange)
        window.removeEventListener('focus', onFocus)
      }
    },
    now: Date.now
  }
}

/** Scanned checkouts, including project-group members found by the scan, with a fetch route. */
function autofetchEntriesOf(
  repos: readonly ScmRepo[],
  settings: ScmFolderRefreshSettings | null
): FolderRepoAutofetchEntry[] {
  return repos.flatMap((repo): FolderRepoAutofetchEntry[] => {
    if (!repo.nested || !repo.scope) {
      return []
    }
    const effective = repo.nested.refreshSettings ?? settings
    if (!effective || effective.autofetch === false) {
      return []
    }
    const gitCopy =
      repo.scope.gitCopy ??
      (repo.target && {
        worktreeId: repo.worktreeId,
        hostId: repo.executionHostId,
        connectionId: repo.connectionId ?? undefined,
        transport: repo.target
      })
    return gitCopy
      ? [
          {
            scope: { ...repo.scope, gitCopy },
            autofetch: effective.autofetch,
            autofetchPeriod: effective.autofetchPeriod
          }
        ]
      : []
  })
}

/**
 * Keeps every listed repository's status and refs current while the Source Control panel and the
 * window are visible (see ScmStatusScheduler for the cadences). Selected project-group members are
 * read by their observers (ScmOwnerStatusObservers, mounted beside this hook); the single-repo
 * workspace keeps the global status observer and shares this hook's refs sampling.
 */
export function useScmStatusRefresh(args: {
  scopeKey: string | null
  repos: readonly ScmRepo[]
  selectedKeys: readonly string[]
  folder: ScmFolderRoot | null
  /** Last verified folder settings; null until the scan confirmed them. */
  settings: ScmFolderRefreshSettings | null
  /** Bumps after a manual folder rescan completes so unchanged repo identities still re-read status. */
  rescanVersion?: number
}): { refreshRepo: (key: string) => Promise<void> } {
  const { scopeKey, repos, selectedKeys, folder, settings, rescanVersion = 0 } = args
  const panelVisible = useAppStore(selectScmPanelVisible)
  const autorefresh = settings?.autorefresh ?? false
  const schedulerRef = useRef<ScmStatusScheduler | null>(null)
  const lastRescanVersionRef = useRef(rescanVersion)
  const reposRef = useRef(repos)
  useEffect(() => {
    reposRef.current = repos
  })

  useEffect(() => {
    const scheduler = new ScmStatusScheduler(createSchedulerDeps())
    schedulerRef.current = scheduler
    const stopRefs = subscribeFolderRepoRefs(() => scheduler.refsChanged())
    const stopSsh = useAppStore.subscribe((state, previous) => {
      if (
        state.sshConnectionStates !== previous.sshConnectionStates ||
        state.sshStateByEnvironment !== previous.sshStateByEnvironment
      ) {
        // The mounted worktree observers resume their own SSH reads.
        scheduler.hostRegained(({ target, connectionId }) => {
          if (!connectionId) {
            return false
          }
          const environmentId = target?.kind === 'environment' ? target.environmentId : null
          const prior = selectSshConnectionSnapshot(previous, environmentId, connectionId)
          return (
            prior !== undefined &&
            prior.status !== 'connected' &&
            selectSshConnectionSnapshot(state, environmentId, connectionId)?.status === 'connected'
          )
        }, true)
      }
    })
    return () => {
      stopRefs()
      stopSsh()
      scheduler.dispose()
      schedulerRef.current = null
    }
  }, [])

  useEffect(() => {
    schedulerRef.current?.update({ scopeKey, repos, selectedKeys, autorefresh, panelVisible })
  }, [autorefresh, panelVisible, repos, scopeKey, selectedKeys])

  useEffect(() => {
    if (rescanVersion === lastRescanVersionRef.current) {
      return
    }
    lastRescanVersionRef.current = rescanVersion
    schedulerRef.current?.refreshAll()
  }, [rescanVersion])

  // Runtime contact regained (new session, WSL ready): reread that host's repos.
  const environmentIds = [
    ...new Set(
      repos.flatMap((repo) =>
        repo.target?.kind === 'environment' ? [repo.target.environmentId] : []
      )
    )
  ]
    .sort()
    .join('\n')
  useEffect(() => {
    if (environmentIds === '') {
      return
    }
    const stops = environmentIds
      .split('\n')
      .map((environmentId) =>
        subscribeRuntimeHostContactRegained(environmentId, () =>
          schedulerRef.current?.hostRegained(
            ({ target }) => target?.kind === 'environment' && target.environmentId === environmentId
          )
        )
      )
    return () => {
      for (const stop of stops) {
        stop()
      }
    }
  }, [environmentIds])

  // Working-tree edits under the folder root, mapped to the innermost repo that owns them and,
  // for a submodule, its parents.
  const folderPath = folder?.folderPath ?? null
  const folderEnvironmentId =
    folder?.target?.kind === 'environment' ? folder.target.environmentId : null
  const folderConnectionId = folder?.folderRepo.connectionId ?? null
  useEffect(() => {
    if (folderPath === null) {
      return
    }
    const handleFsChanged = (event: Event): void => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the source-control watch only dispatches events of this detail shape.
      const detail = (event as CustomEvent<WorktreeFileChangeEventDetail>).detail
      const payload = detail?.payload
      if (
        !payload ||
        (detail.runtimeEnvironmentId ?? null) !== folderEnvironmentId ||
        (payload.connectionId ?? null) !== folderConnectionId ||
        normalizeRuntimePathForComparison(payload.worktreePath) !==
          normalizeRuntimePathForComparison(folderPath)
      ) {
        return
      }
      const nestedRepos = reposRef.current.flatMap((repo) => (repo.nested ? [repo.nested] : []))
      const touched = payloadAffectedRepoPaths(payload, folderPath, nestedRepos)
      if (touched.size > 0) {
        schedulerRef.current?.filesChanged(touched)
      }
    }
    window.addEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleFsChanged)
    return () => window.removeEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleFsChanged)
  }, [folderConnectionId, folderEnvironmentId, folderPath])

  const autofetchEntries = useMemo(
    () => (panelVisible ? autofetchEntriesOf(repos, settings) : []),
    [panelVisible, repos, settings]
  )
  const onOwnerRefsMoved = useCallback((worktreeId: string) => {
    for (const repo of reposRef.current) {
      if (repo.origin === 'owner' && repo.worktreeId === worktreeId) {
        invalidateOwnerRepoRefs(repo.key)
      }
    }
    schedulerRef.current?.ownerRefsMoved(worktreeId)
  }, [])
  useFolderRepoAutofetch(autofetchEntries, onOwnerRefsMoved)

  const refreshRepo = useCallback(
    (key: string): Promise<void> => schedulerRef.current?.refresh(key) ?? Promise.resolve(),
    []
  )
  return { refreshRepo }
}
