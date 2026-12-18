import { useEffect, useState } from 'react'
import { Check, FolderGit2 } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { basename } from '@/lib/path'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { listRuntimeGitWorktrees } from '@/runtime/source-control/git/runtime-git-repository-view-client'
import { findWorktreeByPath } from '@/store/slices/worktrees/listing/worktree-head-identity-apply'
import type { GitWorktreeListEntry } from '../../../../../../../shared/git/worktrees/git-worktree-list-entry'
import { normalizeRuntimePathForComparison } from '../../../../../../../shared/file-access/cross-platform-path'
import type { ScmRepo } from '../repos/scm-repo-types'
import { shortBranchName } from '../repos/scm-repo-list'
import { worktreesOnHost } from '../views/worktrees/worktree-rows'

type Listing =
  | { status: 'loading' }
  | { status: 'ready'; entries: GitWorktreeListEntry[] }
  | { status: 'failed'; error: string }

/**
 * The repository's worktrees, read when the submenu opens. Opening one focuses it here when it is
 * listed, or switches to its Orca workspace; others are only listed (worktrees are created through
 * Orca's workspace flow).
 */
export function RepositoryWorktreesMenu({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const t = useTranslate()
  const [listing, setListing] = useState<Listing>({ status: 'loading' })
  const listedRepos = useScmViewStore((state) => state.repos)
  const selectRepo = useScmViewStore((state) => state.selectRepo)
  const catalogRepoId = useAppStore((state) =>
    repo.origin === 'nested'
      ? null
      : (repo.scope?.repoId ??
        state.getKnownWorktreeById(repo.worktreeId, repo.executionHostId)?.repoId ??
        null)
  )
  const catalogWorktrees = useAppStore((state) =>
    catalogRepoId ? selectWorktreesByRepo(state)[catalogRepoId] : undefined
  )
  // Only this host's copies: the same project on another host can reuse paths.
  const hostWorktrees = catalogWorktrees
    ? worktreesOnHost(catalogWorktrees, repo.executionHostId)
    : undefined

  const { target, worktreeId } = repo
  useEffect(() => {
    if (!target) {
      return
    }
    let stale = false
    void listRuntimeGitWorktrees({ target, worktreeId }).then(
      (entries) => {
        if (!stale) {
          setListing({ status: 'ready', entries })
        }
      },
      (error: unknown) => {
        if (!stale) {
          setListing({
            status: 'failed',
            error: error instanceof Error && error.message ? error.message : String(error)
          })
        }
      }
    )
    return () => {
      stale = true
    }
  }, [target, worktreeId])

  if (listing.status !== 'ready') {
    return (
      <DropdownMenuItem disabled className="max-w-72">
        <span className="truncate">
          {listing.status === 'loading'
            ? t('sourceControl.repositories.loadingWorktrees', 'Loading worktrees…')
            : listing.error}
        </span>
      </DropdownMenuItem>
    )
  }
  const entries = listing.entries.filter((entry) => !entry.isBare)
  if (entries.length === 0) {
    return (
      <DropdownMenuItem disabled>
        {t('sourceControl.repositories.noWorktrees', 'No worktrees')}
      </DropdownMenuItem>
    )
  }
  return (
    <>
      {entries.map((entry) => {
        const path = normalizeRuntimePathForComparison(entry.path)
        const listed = listedRepos.find(
          (candidate) =>
            candidate.executionHostId === repo.executionHostId &&
            normalizeRuntimePathForComparison(candidate.worktreePath) === path
        )
        const workspace =
          !listed && hostWorktrees ? findWorktreeByPath(hostWorktrees, entry.path) : undefined
        const open = listed
          ? listed.rootVerified === false
            ? null
            : () => selectRepo(listed.key, 'single')
          : workspace
            ? () =>
                activateAndRevealWorktree(workspace.id, {
                  navigationIntent: 'user-open',
                  executionHostId: repo.executionHostId,
                  clearSidebarFilters: false
                })
            : null
        const branch = entry.detached ? entry.head.slice(0, 8) : shortBranchName(entry.branch)
        return (
          <DropdownMenuItem
            key={entry.path}
            disabled={!open}
            title={entry.path}
            onSelect={() => open?.()}
          >
            {entry.isCurrent ? <Check className="size-3.5" /> : <FolderGit2 className="size-3.5" />}
            <span className="min-w-0 truncate">{basename(entry.path)}</span>
            {branch ? (
              <span className="ml-auto max-w-32 truncate pl-3 text-2xs text-muted-foreground">
                {branch}
              </span>
            ) : null}
          </DropdownMenuItem>
        )
      })}
    </>
  )
}
