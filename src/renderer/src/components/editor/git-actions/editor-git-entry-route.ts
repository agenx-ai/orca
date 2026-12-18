import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { WorktreeGitCopy } from '@/lib/workspace/ownership/worktree-git-copy'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import {
  getOpenFileExecutionHostId,
  hasOpenFileExecutionHostEvidence
} from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { isFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'

/** The repo an editor-side Git action writes to, routed like its Source Control row. */
export type EditorGitRoute = {
  target: RuntimeClientTarget
  worktreeId: string
  worktreePath: string
  connectionId: string | null
  executionHostId: ExecutionHostId
  /** Synthetic nested repos carry their status route; catalog worktrees resolve theirs. */
  gitCopy: WorktreeGitCopy | null
}

/** The tab fields its Git route depends on. */
export type DiffTabRouteFile = Pick<
  OpenFile,
  | 'worktreeId'
  | 'filePath'
  | 'relativePath'
  | 'diffSource'
  | 'runtimeEnvironmentId'
  | 'externalSshTargetId'
  | 'operationProvenance'
>

/** A combined diff names its repo root; a single-file diff names the file inside it. */
function diffTabRepoRoot(file: DiffTabRouteFile): string {
  return file.diffSource?.startsWith('combined-')
    ? file.filePath
    : file.filePath.slice(0, file.filePath.length - file.relativePath.length - 1)
}

/**
 * The listed repo at `worktreePath` on the tab's host, as File History matches it: a same-id copy
 * on another host is not this repo, and with the host unknown only a single candidate counts.
 */
export function findDiffTabScmRepo<
  R extends Pick<ScmRepo, 'worktreeId' | 'worktreePath' | 'executionHostId'>
>(
  repos: readonly R[],
  worktreeId: string,
  worktreePath: string,
  hostId: string | null
): R | undefined {
  const matches = repos.filter(
    (candidate) =>
      candidate.worktreeId === worktreeId &&
      candidate.worktreePath === worktreePath &&
      (hostId === null || candidate.executionHostId === hostId)
  )
  return matches.length === 1 ? matches[0] : undefined
}

/**
 * The repo a diff tab reads from: its Source Control repo when listed (nested folder repos carry
 * their own route there), else the same route the diff content loader reads through.
 */
export function resolveDiffTabGitRoute(
  state: AppState,
  file: DiffTabRouteFile,
  repos: readonly ScmRepo[]
): EditorGitRoute | null {
  const worktreePath = diffTabRepoRoot(file)
  const hostId = hasOpenFileExecutionHostEvidence(file)
    ? getOpenFileExecutionHostId(file)
    : getResolvedExecutionHostIdForWorktree(state, file.worktreeId)
  const repo = findDiffTabScmRepo(repos, file.worktreeId, worktreePath, hostId)
  if (repo?.target) {
    return {
      target: repo.target,
      worktreeId: repo.worktreeId,
      worktreePath,
      connectionId: repo.connectionId,
      executionHostId: repo.executionHostId,
      gitCopy: repo.scope?.gitCopy ?? null
    }
  }
  try {
    const { target, connectionId } = getEditorFileReadContext(state, file, worktreePath)
    const { executionHostId } = listingHost({
      target,
      worktreeId: file.worktreeId,
      worktreePath,
      connectionId
    })
    return {
      target,
      worktreeId: file.worktreeId,
      worktreePath,
      connectionId: connectionId ?? null,
      executionHostId,
      // A scanned repo has no catalog row to resolve its status route from.
      gitCopy: isFolderNestedGitSelector(file.worktreeId)
        ? { worktreeId: file.worktreeId, hostId: executionHostId, connectionId, transport: target }
        : null
    }
  } catch {
    // The tab's owner is unresolved; its Git actions stay hidden.
    return null
  }
}

/** The live status row a single-file uncommitted diff shows, matching its captured area. */
export function findDiffTabStatusEntry(
  entries: readonly GitStatusEntry[] | undefined,
  file: Pick<OpenFile, 'diffSource' | 'relativePath'>
): GitStatusEntry | null {
  if (file.diffSource !== 'staged' && file.diffSource !== 'unstaged') {
    return null
  }
  return (
    entries?.find(
      (entry) =>
        entry.path === file.relativePath &&
        (file.diffSource === 'staged'
          ? entry.area === 'staged'
          : entry.area === 'unstaged' || entry.area === 'untracked')
    ) ?? null
  )
}

/** VS Code's git.openChange order: working tree first, then the index. */
export function findOpenChangesEntry(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string
): GitStatusEntry | null {
  const forPath = entries?.filter((entry) => entry.path === relativePath) ?? []
  return (
    forPath.find((entry) => entry.area === 'unstaged' || entry.area === 'untracked') ??
    forPath.find((entry) => entry.area === 'staged') ??
    null
  )
}

/** The live status row a multi-file diff section shows; only uncommitted sections carry an area. */
export function findDiffSectionStatusEntry(
  entries: readonly GitStatusEntry[] | undefined,
  section: { path: string; area?: GitStatusEntry['area'] }
): GitStatusEntry | null {
  if (!section.area) {
    return null
  }
  return (
    entries?.find((entry) => entry.path === section.path && entry.area === section.area) ?? null
  )
}
