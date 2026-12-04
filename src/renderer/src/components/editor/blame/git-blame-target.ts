import {
  folderReposRootKey,
  loadFolderRepos,
  peekFolderRepos
} from '@/components/right-sidebar/source-control/folder/folder-repos-cache'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import {
  createFolderNestedGitSelector,
  folderNestedRepoPath
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import {
  FOLDER_REPOS_RUNTIME_CAPABILITY,
  FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { getFolderFileConnectionOwnerFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { selectScmScopeKey, useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { findFileHistoryRepo } from '@/components/right-sidebar/source-control/scm/views/file-history/file-history-repo'
import {
  getOpenFileExecutionHostId,
  hasOpenFileExecutionHostEvidence
} from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'

const openFileIndexes = new WeakMap<readonly OpenFile[], Map<string, OpenFile>>()

/** O(1) per store write: the index is rebuilt only when `openFiles` changes identity. */
export function openFileById(openFiles: readonly OpenFile[], fileId: string): OpenFile | undefined {
  let index = openFileIndexes.get(openFiles)
  if (!index) {
    index = new Map(openFiles.map((file) => [file.id, file]))
    openFileIndexes.set(openFiles, index)
  }
  return index.get(fileId)
}

/** With `revision`, `relativePath` is the repo-relative path at that commit. */
export type GitBlameTarget = { git: RuntimeGitContext; relativePath: string; revision?: string }

function fileScmRepos(state: AppState, file: OpenFile) {
  const { scopeKey, repos } = useScmViewStore.getState()
  return scopeKey?.split('\0')[1] === file.worktreeId && scopeKey === selectScmScopeKey(state)
    ? repos
    : undefined
}

/**
 * The repo that owns the file. Use the same host and innermost checkout as File History, including
 * scanned repos that have a synthetic worktree id rather than a catalog row.
 */
export function resolveGitBlameTarget(state: AppState, file: OpenFile): GitBlameTarget | null {
  if (file.gitRevision) {
    const { git, path, oid } = file.gitRevision
    return { git, relativePath: path, revision: oid }
  }
  const scope = parseWorkspaceKey(file.worktreeId)
  try {
    const repos = fileScmRepos(state, file)
    if (repos) {
      const match = findFileHistoryRepo(repos, {
        filePath: file.filePath,
        executionHostId: hasOpenFileExecutionHostEvidence(file)
          ? getOpenFileExecutionHostId(file)
          : getResolvedExecutionHostIdForWorktree(state, file.worktreeId)
      })
      if (match === 'ambiguous') {
        return null
      }
      if (match?.repo.target) {
        const { target, worktreeId, worktreePath, connectionId } = match.repo
        return {
          git: { target, worktreeId, worktreePath, connectionId: connectionId ?? undefined },
          relativePath: match.relativePath
        }
      }
    }
    if (scope?.type !== 'folder') {
      const worktreePath = file.filePath.slice(
        0,
        file.filePath.length - file.relativePath.length - 1
      )
      const { target, connectionId } = getEditorFileReadContext(state, file, worktreePath)
      return {
        git: { target, worktreeId: file.worktreeId, worktreePath, connectionId },
        relativePath: file.relativePath
      }
    }
    const repo = getFolderFileConnectionOwnerFromState(
      state,
      scope.folderWorkspaceId,
      file.filePath
    )?.repo
    if (!repo || file.filePath.length <= repo.path.length) {
      return null
    }
    const { target, connectionId } = getEditorFileReadContext(state, file, repo.path)
    const worktreeId =
      selectWorktreesByRepo(state)[repo.id]?.find((worktree) => worktree.path === repo.path)?.id ??
      null
    // Remote calls address the repo by worktree id; without one only the local route works.
    if (!worktreeId && target.kind !== 'local') {
      return null
    }
    return {
      git: { target, worktreeId, worktreePath: repo.path, connectionId },
      relativePath: file.filePath.slice(repo.path.length + 1)
    }
  } catch {
    // The file's owner is unresolved or changed; blame stays hidden.
    return null
  }
}

/** While SCM is closed, only the active editor may load the same host-qualified scan on demand. */
export function loadUnpublishedFolderBlameTarget(
  state: AppState,
  file: OpenFile
): Promise<GitBlameTarget | null> | null {
  const scope = parseWorkspaceKey(file.worktreeId)
  const hostId = getResolvedExecutionHostIdForWorktree(state, file.worktreeId)
  if (
    file.gitRevision ||
    !hostId ||
    (hasOpenFileExecutionHostEvidence(file) && getOpenFileExecutionHostId(file) !== hostId)
  ) {
    return null
  }
  const target = ipcOrRuntimeTargetForHostId(hostId)
  if (!target || parseExecutionHostId(hostId)?.kind === 'ssh') {
    return null
  }
  const folder =
    scope?.type === 'folder'
      ? selectFolderWorkspaceOnHost(state, scope.folderWorkspaceId, hostId)
      : undefined
  const worktree =
    scope?.type !== 'folder' ? state.getKnownWorktreeById(file.worktreeId, hostId) : undefined
  const repo = worktree
    ? findIndexedRepoOwnerForHost(state.repos, worktree.repoId, hostId)
    : undefined
  const folderPath = folder?.folderPath ?? (repo && isFolderRepo(repo) ? worktree?.path : undefined)
  if (!folderPath || fileScmRepos(state, file)?.some((entry) => entry.nested !== null)) {
    return null
  }

  return (async () => {
    const [supported, includeRootRepo] =
      target.kind === 'environment'
        ? await Promise.all([
            runtimeEnvironmentSupportsCapability(
              target.environmentId,
              FOLDER_REPOS_RUNTIME_CAPABILITY
            ),
            runtimeEnvironmentSupportsCapability(
              target.environmentId,
              FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
            )
          ])
        : [true, true]
    if (!supported) {
      return null
    }
    const rootKey = folderReposRootKey(hostId, folderPath, includeRootRepo)
    const scan =
      peekFolderRepos(rootKey)?.result ??
      (
        await loadFolderRepos({
          rootKey,
          target,
          folderWorktree: file.worktreeId,
          options: { includeRootRepo }
        })
      ).result
    const match = findFileHistoryRepo(
      scan.repos.map(({ relativePath }) => ({
        worktreePath: folderNestedRepoPath(folderPath, relativePath),
        executionHostId: hostId,
        worktreeId: createFolderNestedGitSelector(file.worktreeId, relativePath)
      })),
      { filePath: file.filePath, executionHostId: hostId }
    )
    return match && match !== 'ambiguous'
      ? {
          git: { target, worktreeId: match.repo.worktreeId, worktreePath: match.repo.worktreePath },
          relativePath: match.relativePath
        }
      : null
  })().catch(() => null)
}

export function sameBlameTarget(a: GitBlameTarget | null, b: GitBlameTarget | null): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.relativePath === b.relativePath &&
      a.revision === b.revision &&
      a.git.worktreeId === b.git.worktreeId &&
      a.git.worktreePath === b.git.worktreePath &&
      a.git.connectionId === b.git.connectionId &&
      a.git.target.kind === b.git.target.kind &&
      (a.git.target.kind === 'local' ||
        (b.git.target.kind === 'environment' &&
          a.git.target.environmentId === b.git.target.environmentId)))
  )
}

function gitBlameIndexEntries(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string
): GitStatusEntry[] {
  return (entries ?? []).filter(
    (entry) =>
      entry.path === relativePath &&
      (entry.area === 'staged' || entry.conflictStatus === 'unresolved')
  )
}

export function didGitBlameIndexStatusChange(
  state: Pick<AppState, 'gitStatusByWorktree'>,
  previous: Pick<AppState, 'gitStatusByWorktree'>,
  target: GitBlameTarget
): boolean {
  const {
    relativePath,
    git: { worktreeId }
  } = target
  if (!worktreeId) {
    return false
  }
  const currentEntries = state.gitStatusByWorktree[worktreeId]
  const previousEntries = previous.gitStatusByWorktree[worktreeId]
  if (currentEntries === previousEntries) {
    return false
  }
  const currentIndex = gitBlameIndexEntries(currentEntries, relativePath)
  const previousIndex = gitBlameIndexEntries(previousEntries, relativePath)
  if (currentIndex.length === 0 && previousIndex.length === 0) {
    return false
  }
  if (currentIndex.length !== previousIndex.length) {
    return true
  }
  // Unresolved conflicts lack a single indexOid; older orcad hosts omit indexOid on staged rows.
  if (
    currentIndex.some(
      (entry) => entry.conflictStatus === 'unresolved' || entry.indexOid === undefined
    ) ||
    previousIndex.some(
      (entry) => entry.conflictStatus === 'unresolved' || entry.indexOid === undefined
    )
  ) {
    return true
  }
  return currentIndex.some(
    (entry, index) =>
      entry.indexOid !== previousIndex[index].indexOid ||
      entry.status !== previousIndex[index].status ||
      entry.oldPath !== previousIndex[index].oldPath
  )
}
