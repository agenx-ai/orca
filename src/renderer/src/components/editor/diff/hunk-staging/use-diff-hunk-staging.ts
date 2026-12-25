import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import type { editor } from 'monaco-editor'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { useScmHostReachable } from '@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable'
import { resolveDiffTabGitRoute } from '../../git-actions/editor-git-entry-route'
import { useRuntimeGitCapability } from '../../git-actions/use-runtime-git-capability'
import { hasReloadableStatusEntry } from '../../loading/editor-panel-diff-reload'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import { GIT_STAGE_CONTENT_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  installDiffHunkStaging,
  type DiffHunkBaselineSnapshot,
  type DiffHunkStaging,
  type HunkIndexWriter
} from './diff-hunk-staging'
import { blockDiffEditorRevert } from './diff-editor-revert-guard'
import {
  isGitIndexWriteInFlight,
  verifyGitIndexBaseline,
  writeGitIndexContent,
  type GitIndexBaselineExpectation
} from './git-index-content-write'

const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()

/**
 * Whether a single-file diff tab still has a matching status row (or status is unknown/truncated,
 * in which case pre-write baseline verification guards stale writes without hiding controls).
 */
export function hasLiveDiffTabStatusEntry(params: {
  diffSource: OpenFile['diffSource']
  relativePath: string
  statusEntries: readonly GitStatusEntry[] | undefined
  statusTruncated: boolean
}): boolean {
  const { diffSource, relativePath, statusEntries, statusTruncated } = params
  if ((diffSource !== 'unstaged' && diffSource !== 'staged') || statusTruncated) {
    return true
  }
  return hasReloadableStatusEntry(
    { diffSource },
    statusEntries?.filter((entry) => entry.path === relativePath)
  )
}

function useDiffTabGitRoute(file: OpenFile, enabled: boolean) {
  const repos = useScmViewStore((s) => s.repos)
  const {
    worktreeId,
    filePath,
    relativePath,
    diffSource,
    runtimeEnvironmentId,
    externalSshTargetId,
    operationProvenance
  } = file
  // Ownership reads are not reactive; recompute when the route's tab fields or the listed repos change.
  return useMemo(
    () =>
      enabled
        ? resolveDiffTabGitRoute(
            getAppStoreState(),
            {
              worktreeId,
              filePath,
              relativePath,
              diffSource,
              runtimeEnvironmentId,
              externalSshTargetId,
              operationProvenance
            },
            repos
          )
        : null,
    [
      enabled,
      worktreeId,
      filePath,
      relativePath,
      diffSource,
      runtimeEnvironmentId,
      externalSshTargetId,
      operationProvenance,
      repos
    ]
  )
}

/** Whether a single-file unstaged/staged diff tab still has a live status entry to act on. */
export function useDiffTabLiveStatusEntry(file: OpenFile, enabled: boolean): boolean {
  const route = useDiffTabGitRoute(file, enabled)
  const { diffSource, relativePath } = file
  const checkStatus =
    enabled && route !== null && (diffSource === 'unstaged' || diffSource === 'staged')
  const statusEntries = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    checkStatus ? gitStatusByWorktree[route.worktreeId] : undefined
  )
  const statusTruncated = useAppStoreKey('gitStatusHugeByWorktree', (gitStatusHugeByWorktree) =>
    checkStatus ? gitStatusHugeByWorktree[route.worktreeId] !== undefined : false
  )
  return hasLiveDiffTabStatusEntry({ diffSource, relativePath, statusEntries, statusTruncated })
}

/**
 * Index writes for a diff tab's repo, routed like its Stage / Unstage buttons. Null while the repo
 * is unresolved or its host lacks partial staging, so the entries stay hidden.
 */
export function useDiffHunkIndexWriter(file: OpenFile, enabled: boolean): HunkIndexWriter | null {
  const t = useTranslate()
  const route = useDiffTabGitRoute(file, enabled)
  const { diffSource, relativePath } = file
  const checkStatus = route !== null && (diffSource === 'unstaged' || diffSource === 'staged')
  const statusEntries = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    checkStatus ? gitStatusByWorktree[route.worktreeId] : undefined
  )
  const statusTruncated = useAppStoreKey('gitStatusHugeByWorktree', (gitStatusHugeByWorktree) =>
    checkStatus ? gitStatusHugeByWorktree[route.worktreeId] !== undefined : false
  )
  const hasLiveStatusEntry = hasLiveDiffTabStatusEntry({
    diffSource,
    relativePath,
    statusEntries,
    statusTruncated
  })
  const supported = useRuntimeGitCapability(
    route?.target ?? null,
    GIT_STAGE_CONTENT_RUNTIME_CAPABILITY
  )
  const reachable = useScmHostReachable(route?.target ?? null, route?.connectionId ?? null)
  const blockedReason = reachable
    ? null
    : t(
        'auto.components.right.sidebar.FolderRepoScm.hostDisconnected',
        'The host is disconnected. Reconnect to manage repositories.'
      )
  return useMemo(() => {
    if (!route || supported !== true || !hasLiveStatusEntry) {
      return null
    }
    const git = {
      target: route.target,
      worktreeId: route.worktreeId,
      worktreePath: route.worktreePath,
      connectionId: route.connectionId ?? undefined
    }
    const write = async (
      path: string,
      content: string,
      operation: 'stage' | 'unstage',
      options?: { unstagePath?: boolean; baseline?: GitIndexBaselineExpectation }
    ): Promise<boolean> => {
      if (blockedReason !== null) {
        toast.error(blockedReason)
        return false
      }
      return writeGitIndexContent({
        git,
        statusTarget: route,
        relativePath: path,
        content,
        operation,
        unstagePath: options?.unstagePath,
        baseline: options?.baseline
      })
    }
    return Object.assign(write, {
      writing: (path: string) => isGitIndexWriteInFlight(git, path),
      verifyBaseline: async (
        path: string,
        baseline: GitIndexBaselineExpectation
      ): Promise<boolean> => {
        if (blockedReason !== null) {
          toast.error(blockedReason)
          return false
        }
        return verifyGitIndexBaseline({
          git,
          statusTarget: route,
          relativePath: path,
          baseline,
          operation: 'revert'
        })
      }
    })
  }, [route, supported, hasLiveStatusEntry, blockedReason])
}

/** Installs partial staging (and checkout-filter revert guard) on a mounted diff editor. */
export function useDiffHunkStaging(
  diffEditorRef: RefObject<editor.IStandaloneDiffEditor | null>,
  mountedEditor: editor.ICodeEditor | null,
  staging: Omit<DiffHunkStaging, 'write' | 'save' | 'mode' | 'readBaseline'> & {
    mode: DiffHunkStaging['mode'] | null
    write: HunkIndexWriter | null
    /** Original side checkout filter failed: block Monaco's own revert commands too. */
    originalConversionFailed?: boolean
    /** Tab lost its live status entry (staged/committed); block Monaco's own revert commands too. */
    disableRevert?: boolean
    indexContent?: string
    headContent?: string
    save: () => void
  }
): void {
  const {
    mode,
    relativePath,
    write,
    canRevert,
    isRename,
    oldPath,
    originalMissing,
    originalConversionFailed,
    disableRevert,
    indexContent,
    headContent,
    save
  } = staging
  const baselineRef = useRef<DiffHunkBaselineSnapshot>({ indexContent, headContent })
  useLayoutEffect(() => {
    baselineRef.current = { indexContent, headContent }
  }, [indexContent, headContent])
  useEffect(() => {
    const diffEditor = diffEditorRef.current
    if (!diffEditor || !mountedEditor || (!originalConversionFailed && !disableRevert)) {
      return
    }
    const guard = blockDiffEditorRevert(diffEditor, () => {
      if (originalConversionFailed) {
        toast.error(
          translate(
            'editor.hunkStaging.checkoutFilterFailed',
            'Git checkout filter failed for this file, so changes cannot be reverted from the diff.'
          )
        )
      } else {
        toast.info(
          translate('editor.hunkStaging.indexChangedRefreshed', 'Index has changed, refreshed.')
        )
      }
    })
    return () => guard.dispose()
  }, [diffEditorRef, mountedEditor, originalConversionFailed, disableRevert])
  useEffect(() => {
    const diffEditor = diffEditorRef.current
    if (!diffEditor || !mountedEditor || !mode || !write) {
      return
    }
    const installed = installDiffHunkStaging(diffEditor, {
      mode,
      relativePath,
      write,
      canRevert,
      isRename,
      oldPath,
      originalMissing,
      readBaseline: () => baselineRef.current,
      save
    })
    return () => installed.dispose()
  }, [
    diffEditorRef,
    mountedEditor,
    mode,
    relativePath,
    write,
    canRevert,
    isRename,
    oldPath,
    originalMissing,
    save
  ])
}
