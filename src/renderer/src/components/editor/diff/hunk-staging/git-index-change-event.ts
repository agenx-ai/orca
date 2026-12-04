import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  resolveDiffTabGitRoute,
  type DiffTabRouteFile
} from '../../git-actions/editor-git-entry-route'

/** A path's index entry changed; unlike an external file change, the working file did not. */
export const ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT = 'orca:editor-git-index-change'

/** One index entry: the host Git ran on, the repo root, and the path inside it. */
export type EditorGitIndexChange = {
  executionHostId: ExecutionHostId
  worktreePath: string
  relativePath: string
}

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- WindowEventMap requires declaration merging.
  interface WindowEventMap {
    'orca:editor-git-index-change': CustomEvent<EditorGitIndexChange>
  }
}

/** The index entry a write through `git` changes, named as diff tabs match it. */
export function gitIndexEntry(git: RuntimeGitContext, relativePath: string): EditorGitIndexChange {
  return {
    executionHostId: listingHost(git).executionHostId,
    worktreePath: git.worktreePath,
    relativePath
  }
}

export function sameGitIndexEntry(a: EditorGitIndexChange, b: EditorGitIndexChange): boolean {
  return (
    a.executionHostId === b.executionHostId &&
    normalizeRuntimePathForComparison(a.worktreePath) ===
      normalizeRuntimePathForComparison(b.worktreePath) &&
    a.relativePath === b.relativePath
  )
}

export function notifyEditorGitIndexChange(change: EditorGitIndexChange): void {
  window.dispatchEvent(new CustomEvent(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, { detail: change }))
}

/**
 * The index entry of `relativePath` in the repo a diff tab writes to, routed like its partial
 * staging writes; null while the tab's repo is unresolved.
 */
export function diffTabGitIndexEntry(
  file: DiffTabRouteFile,
  relativePath: string
): EditorGitIndexChange | null {
  const route = resolveDiffTabGitRoute(
    useAppStore.getState(),
    file,
    useScmViewStore.getState().repos
  )
  return (
    route &&
    gitIndexEntry(
      {
        target: route.target,
        worktreeId: route.worktreeId,
        worktreePath: route.worktreePath,
        connectionId: route.connectionId ?? undefined
      },
      relativePath
    )
  )
}

/** Whether a single-file diff tab reads the changed index entry. */
export function diffTabShowsGitIndexChange(
  file: Pick<OpenFile, 'mode'> & DiffTabRouteFile,
  change: EditorGitIndexChange
): boolean {
  if (
    file.mode !== 'diff' ||
    (file.diffSource !== 'unstaged' && file.diffSource !== 'staged') ||
    file.relativePath !== change.relativePath
  ) {
    return false
  }
  const entry = diffTabGitIndexEntry(file, file.relativePath)
  return entry !== null && sameGitIndexEntry(entry, change)
}
