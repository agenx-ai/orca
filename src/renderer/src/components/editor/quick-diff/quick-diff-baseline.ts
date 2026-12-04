import type { AppState } from '@/store/types'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { shouldPollActiveGitStatus } from '@/app-shell/platform/passive-macos-app-data-access'
import {
  resolveScmSelection,
  selectScmScopeKey,
  useScmViewStore
} from '@/lib/source-control/scm-view/scm-view-store'
import { selectScmPanelVisible } from '@/components/right-sidebar/source-control/scm/repos/scm-panel-visibility'
import { getRuntimeGitDiff } from '@/runtime/source-control/git/runtime-git-diff-client'
import { getRuntimeGitIgnoredPaths } from '@/runtime/source-control/git/runtime-git-status-client'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { basename, dirname } from '@/lib/path'
import {
  loadUnpublishedFolderBlameTarget,
  openFileById,
  resolveGitBlameTarget,
  type GitBlameTarget
} from '../blame/git-blame-target'
import { canUseChangesModeForFile } from '../view-mode/editor-panel-file-mode'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import { getRuntimeGitBlame } from '@/runtime/source-control/git/runtime-git-blame-client'
import {
  isQuickDiffStatusObserved,
  quickDiffBlameIndexes,
  quickDiffStatusSkips,
  quickDiffStatusTracks
} from './quick-diff-status'

/** The repo file a working copy is compared against; revision tabs and virtual pages have none. */
export async function resolveQuickDiffTarget(
  state: AppState,
  fileId: string,
  scanFolder: boolean
): Promise<GitBlameTarget | null> {
  const file = openFileById(state.openFiles, fileId)
  if (!file || file.gitRevision || !canUseChangesModeForFile(file)) {
    return null
  }
  const scanning = scanFolder ? loadUnpublishedFolderBlameTarget(state, file) : null
  return (scanning && (await scanning)) ?? resolveGitBlameTarget(state, file)
}

/** Undefined while the repo's status isn't observed. */
export function quickDiffStatusEntries(
  state: AppState,
  target: GitBlameTarget
): GitStatusEntry[] | undefined {
  const { worktreeId } = target.git
  return worktreeId ? state.gitStatusByWorktree[worktreeId] : undefined
}

function isActiveWorktreeStatusPolled(state: AppState, worktreeId: string | undefined): boolean {
  if (!worktreeId || state.activeWorktreeId !== worktreeId) {
    return false
  }
  const activeWorktree = findWorktreeById(state, worktreeId)
  if (!activeWorktree?.path) {
    return false
  }
  const activeRepo = state.repos.find((repo) => repo.id === activeWorktree.repoId)
  if (!activeRepo || !isGitRepoKind(activeRepo)) {
    return false
  }
  return shouldPollActiveGitStatus({
    activeWorktreeId: worktreeId,
    worktreePath: activeWorktree.path,
    rightSidebarOpen: state.rightSidebarOpen,
    rightSidebarTab: state.rightSidebarTab,
    rightSidebarExplorerView: state.rightSidebarExplorerView,
    openFiles: state.openFiles
  })
}

/** True while `target`'s repository status is actively observed (by active polling or open SCM). */
export function isQuickDiffTargetObserved(state: AppState, target: GitBlameTarget | null): boolean {
  if (!target) {
    return false
  }
  const worktreeId = target.git.worktreeId ?? undefined
  const scm = useScmViewStore.getState()
  const { selectedKeys } = resolveScmSelection(
    scm.repos,
    scm.requestedSelection,
    scm.requestedActive
  )
  return isQuickDiffStatusObserved({
    panelVisible: selectScmPanelVisible(state),
    hasStatusEntries: quickDiffStatusEntries(state, target) !== undefined,
    statusTruncated:
      worktreeId !== undefined && state.gitStatusHugeByWorktree[worktreeId] !== undefined,
    activeWorktreePolled: isActiveWorktreeStatusPolled(state, worktreeId),
    liveScopeKey: selectScmScopeKey(state),
    publishedScopeKey: scm.scopeKey,
    repos: scm.repos,
    selectedKeys,
    worktreeId
  })
}

/**
 * Like VS Code, a symbolic link has no quick diff: its index blob is the link path while the editor
 * shows the target's text.
 */
export async function isQuickDiffSymlink(state: AppState, fileId: string): Promise<boolean> {
  const file = openFileById(state.openFiles, fileId)
  if (!file) {
    return false
  }
  const worktreePath = file.filePath.slice(0, file.filePath.length - file.relativePath.length - 1)
  const name = basename(file.filePath)
  try {
    const context = getEditorFileReadContext(state, file, worktreePath)
    const entries = await readRuntimeDirectory(context, dirname(file.filePath), {
      followSymlinks: false
    })
    return entries.some((entry) => entry.name === name && entry.isSymlink)
  } catch {
    return false
  }
}

/**
 * An empty index side is also what a file without one reads as. The file's own repo answers first:
 * a folder's unselected repo keeps stale status that misses new untracked files. Otherwise, with
 * status observed, a tracked row proves the entry; with no row, a file that is neither untracked
 * nor ignored is clean and tracked, since status lists every untracked file.
 */
async function hasEmptyIndexEntry(
  target: GitBlameTarget,
  statusEntries: () => GitStatusEntry[] | undefined
): Promise<boolean> {
  const { relativePath } = target
  const blame = await getRuntimeGitBlame(target.git, relativePath, undefined, true)
  const indexed = quickDiffBlameIndexes(blame)
  if (indexed !== undefined) {
    return indexed
  }
  if (quickDiffStatusTracks(statusEntries(), relativePath)) {
    return true
  }
  if (!statusEntries()) {
    return false
  }
  const ignored = await getRuntimeGitIgnoredPaths(target.git, [relativePath]).catch(() => null)
  const entries = statusEntries()
  return (
    ignored !== null &&
    ignored.length === 0 &&
    !!entries &&
    !entries.some((entry) => entry.path === relativePath)
  )
}

export type QuickDiffBaseline = {
  text: string
  /** False when checkout conversion (`cat-file --filters`) failed, so `text` is display-only. */
  canRevert: boolean
}

/**
 * The index version of the file, or HEAD when it isn't staged: VS Code's working-tree quick diff.
 * Null when the file has none, or when the diff is over the render limit and comes back as a
 * placeholder.
 */
export async function loadQuickDiffBaseline(
  target: GitBlameTarget,
  statusEntries: () => GitStatusEntry[] | undefined
): Promise<QuickDiffBaseline | null> {
  const skip = (): boolean => quickDiffStatusSkips(statusEntries(), target.relativePath)
  if (skip()) {
    return null
  }
  const result = await getRuntimeGitDiff(target.git, {
    filePath: target.relativePath,
    staged: false
  }).catch(() => null)
  if (
    !result ||
    result.kind !== 'text' ||
    result.largeDiffRenderLimit ||
    result.originalMissing === true ||
    skip()
  ) {
    return null
  }
  if (result.originalContent === '' && !(await hasEmptyIndexEntry(target, statusEntries))) {
    return null
  }
  return { text: result.originalContent, canRevert: result.originalConversionFailed !== true }
}
