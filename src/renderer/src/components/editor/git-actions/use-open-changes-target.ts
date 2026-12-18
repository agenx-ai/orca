import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { readScmRepoStatus } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import {
  loadUnpublishedFolderBlameTarget,
  resolveGitBlameTarget,
  type GitBlameTarget
} from '../blame/git-blame-target'

/** One status read for a scanned repo Source Control does not list, so nothing else keeps it. */
function readScannedRepoStatus(target: GitBlameTarget): void {
  const { git } = target
  if (!git.worktreeId) {
    return
  }
  const { executionHostId } = listingHost(git)
  void readScmRepoStatus(
    {
      worktreeId: git.worktreeId,
      worktreePath: git.worktreePath,
      connectionId: git.connectionId ?? null,
      executionHostId,
      gitCopy: {
        worktreeId: git.worktreeId,
        hostId: executionHostId,
        connectionId: git.connectionId,
        transport: git.target
      }
    },
    { admissionTier: 'status' }
  ).catch((error: unknown) => console.warn('[EditorOpenChanges] status read failed', error))
}

/** The resolver reads the listed repos from their store; `_repos` re-resolves when they change. */
function resolveListedTarget(file: OpenFile, _repos: readonly ScmRepo[]): GitBlameTarget | null {
  return resolveGitBlameTarget(useAppStore.getState(), file)
}

/**
 * The repo file an editor's Open Changes reads, resolved as blame resolves it: a folder's nested
 * repo comes from the on-demand scan while Source Control has not listed it, and that repo's
 * status is read when the scan resolves and after each save.
 */
export function useOpenChangesTarget(file: OpenFile): GitBlameTarget | null {
  const repos = useScmViewStore((s) => s.repos)
  const listed = useMemo(() => resolveListedTarget(file, repos), [file, repos])
  const [scanned, setScanned] = useState<{
    fileId: string
    repos: readonly ScmRepo[]
    target: GitBlameTarget
  } | null>(null)
  useEffect(() => {
    // Unsaved edits are not on disk yet; the read after the save sees them.
    if (file.isDirty) {
      return
    }
    const scanning = loadUnpublishedFolderBlameTarget(useAppStore.getState(), file)
    if (!scanning) {
      return
    }
    let stale = false
    void scanning.then((target) => {
      if (stale) {
        return
      }
      setScanned(target && { fileId: file.id, repos, target })
      if (target) {
        readScannedRepoStatus(target)
      }
    })
    return () => {
      stale = true
    }
  }, [file, repos])
  // A scan answers only for the file and repo list it ran against; once listed, Source Control's wins.
  return scanned?.fileId === file.id && scanned.repos === repos ? scanned.target : listed
}
