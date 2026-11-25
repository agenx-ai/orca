import {
  normalizeRuntimePathForComparison,
  relativePathInsideRoot
} from '../../../../../../../../shared/file-access/cross-platform-path'
import type { ScmRepo } from '../../repos/scm-repo-types'

/**
 * A file File History shows; a null host matches repositories on any host. A pinned file also
 * keeps the repository it was pinned in (`repoPath` on `executionHostId`).
 */
export type FileHistoryFile = {
  filePath: string
  executionHostId: string | null
  repoPath?: string
}

export type FileHistoryRepoMatch<R> = { repo: R; relativePath: string }

/**
 * The innermost repository containing `file` on its host, with the file's '/'-separated path in
 * it; 'ambiguous' when the host is unknown and repositories on several hosts contain the path.
 * Windows drive/UNC roots compare without case, POSIX and WSL paths with it.
 */
export function findFileHistoryRepo<R extends Pick<ScmRepo, 'worktreePath' | 'executionHostId'>>(
  repos: readonly R[],
  file: FileHistoryFile
): FileHistoryRepoMatch<R> | 'ambiguous' | null {
  const pinnedRoot =
    file.repoPath === undefined ? null : normalizeRuntimePathForComparison(file.repoPath)
  const byHost = new Map<string, FileHistoryRepoMatch<R> & { rootLength: number }>()
  for (const repo of repos) {
    if (file.executionHostId !== null && repo.executionHostId !== file.executionHostId) {
      continue
    }
    const root = normalizeRuntimePathForComparison(repo.worktreePath)
    if (pinnedRoot !== null && root !== pinnedRoot) {
      continue
    }
    const relativePath = relativePathInsideRoot(repo.worktreePath, file.filePath)
    if (!relativePath) {
      continue
    }
    const best = byHost.get(repo.executionHostId)
    if (!best || root.length > best.rootLength) {
      byHost.set(repo.executionHostId, { repo, relativePath, rootLength: root.length })
    }
  }
  if (byHost.size > 1) {
    return 'ambiguous'
  }
  const [match] = byHost.values()
  return match ? { repo: match.repo, relativePath: match.relativePath } : null
}

/** What Pin saves: the file with the repository and host it resolved to. */
export function pinnedFileHistoryFile(
  file: FileHistoryFile,
  match: FileHistoryRepoMatch<Pick<ScmRepo, 'worktreePath' | 'executionHostId'>>
): FileHistoryFile {
  return {
    filePath: file.filePath,
    executionHostId: match.repo.executionHostId,
    repoPath: match.repo.worktreePath
  }
}
