import type { AppState } from '@/store/types'
import type { EditorOpenTargetOptions, OpenFile } from '@/store/slices/editor/types/open-file'
import { editorViewTab } from '@/store/slices/editor/tabs/editor-view-placement'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'

/** The repo a single-file diff tab reads, as its content loader addresses it; null when unresolved. */
export function diffTabGitContext(state: AppState, file: OpenFile): RuntimeGitContext | null {
  const worktreePath = file.filePath.slice(0, file.filePath.length - file.relativePath.length - 1)
  try {
    const { target, connectionId } = getEditorFileReadContext(state, file, worktreePath)
    return { target, worktreeId: file.worktreeId, worktreePath, connectionId }
  } catch {
    // The tab's owner is unresolved or changed; revision navigation stays hidden.
    return null
  }
}

/** Beside the view the action ran from, on the repo's host. */
export function revisionOpenOptions(
  state: AppState,
  git: RuntimeGitContext,
  file: OpenFile,
  viewStateId: string,
  preview?: boolean
): EditorOpenTargetOptions {
  const tab = editorViewTab(state, file.id, viewStateId)
  return {
    ...listingHost(git),
    placementWorkspaceId: tab?.worktreeId ?? file.worktreeId,
    targetGroupId: tab?.groupId,
    ...(preview ? { preview } : {})
  }
}

/** The host to name in an update hint: a paired runtime's name, or empty for this machine. */
export function revisionHostName(state: AppState, git: RuntimeGitContext | null): string {
  const target = git?.target
  if (target?.kind !== 'environment') {
    return ''
  }
  return (
    state.runtimeEnvironments?.find((entry) => entry.id === target.environmentId)?.name ??
    target.environmentId
  )
}
