import { useEffect, useMemo, type RefObject } from 'react'
import type { editor } from 'monaco-editor'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { useScmHostReachable } from '@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable'
import { resolveDiffTabGitRoute } from '../../git-actions/editor-git-entry-route'
import { useRuntimeGitCapability } from '../../git-actions/use-runtime-git-capability'
import { GIT_STAGE_CONTENT_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  installDiffHunkStaging,
  type DiffHunkStaging,
  type HunkIndexWriter
} from './diff-hunk-staging'
import { blockDiffEditorRevert } from './diff-editor-revert-guard'
import { isGitIndexWriteInFlight, writeGitIndexContent } from './git-index-content-write'

const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()

/**
 * Index writes for a diff tab's repo, routed like its Stage / Unstage buttons. Null while the repo
 * is unresolved or its host lacks partial staging, so the entries stay hidden.
 */
export function useDiffHunkIndexWriter(file: OpenFile, enabled: boolean): HunkIndexWriter | null {
  const t = useTranslate()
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
  const route = useMemo(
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
    if (!route || supported !== true) {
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
      options?: { unstagePath?: boolean }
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
        unstagePath: options?.unstagePath
      })
    }
    return Object.assign(write, {
      writing: (path: string) => isGitIndexWriteInFlight(git, path)
    })
  }, [route, supported, blockedReason])
}

/** Installs partial staging (and checkout-filter revert guard) on a mounted diff editor. */
export function useDiffHunkStaging(
  diffEditorRef: RefObject<editor.IStandaloneDiffEditor | null>,
  mountedEditor: editor.ICodeEditor | null,
  staging: Omit<DiffHunkStaging, 'write' | 'save' | 'mode'> & {
    mode: DiffHunkStaging['mode'] | null
    write: HunkIndexWriter | null
    /** Original side checkout filter failed: block Monaco's own revert commands too. */
    originalConversionFailed?: boolean
    save: () => void
  }
): void {
  const {
    mode,
    relativePath,
    write,
    canRevert,
    isRename,
    originalMissing,
    originalConversionFailed,
    save
  } = staging
  useEffect(() => {
    const diffEditor = diffEditorRef.current
    if (!diffEditor || !mountedEditor || !originalConversionFailed) {
      return
    }
    const guard = blockDiffEditorRevert(diffEditor, () => {
      toast.error(
        translate(
          'editor.hunkStaging.checkoutFilterFailed',
          'Git checkout filter failed for this file, so changes cannot be reverted from the diff.'
        )
      )
    })
    return () => guard.dispose()
  }, [diffEditorRef, mountedEditor, originalConversionFailed])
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
      originalMissing,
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
    originalMissing,
    save
  ])
}
