import { ScmInlineActionProvider, useScmInlineRemotes } from '../scm-inline-action-context'
import React, { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { revealInFileManager } from '@/lib/files/os-open/reveal-in-file-manager'
import { isRevealOrEditorOpenBlocked } from '@/lib/files/os-open/local-path-open-guard'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { listRuntimeGitWorktrees } from '@/runtime/source-control/git/runtime-git-repository-view-client'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { Worktree } from '../../../../../../../../shared/worktree/types'
import { isGitHistoryCommitId } from '../../../../../../../../shared/git/history/git-history-revisions'
import {
  GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY,
  GIT_WORKTREE_LIST_RUNTIME_CAPABILITY
} from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX } from '../scm-view-tree-row'
import { useScmViewBranches } from '../use-scm-view-branches'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { WorktreeNode } from './worktree-node'
import type { WorktreeNodeActions } from './worktree-node-menu'
import {
  catalogWorktreeRows,
  gitWorktreeRows,
  sameWorktreePath,
  worktreesOnHost,
  type WorktreeRow
} from './worktree-rows'

const NO_WORKTREES: Worktree[] = []

/** How a row opens and whose status says it has uncommitted changes. */
type WorktreeRowLink = { open: (() => void) | null; statusWorktreeId: string | null }

function Note({
  depth,
  text,
  tone = 'text-muted-foreground'
}: {
  depth: number
  text: string
  tone?: string
}): React.JSX.Element {
  return (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )
}

function WorktreeItem({
  row,
  link,
  ...props
}: Omit<React.ComponentProps<typeof WorktreeNode>, 'dirty' | 'actions'> & {
  link: WorktreeRowLink
}): React.JSX.Element {
  const t = useTranslate()
  const id = link.statusWorktreeId
  // Null (unknown) for a checkout whose status Orca does not read, or has not read yet.
  const dirty = useAppStore((state) =>
    id && Object.hasOwn(state.gitStatusByWorktree, id)
      ? state.gitStatusByWorktree[id].length > 0
      : null
  )
  const owner = props.repo.executionHostId
  const actions: WorktreeNodeActions = {
    open: link.open,
    copyPath: row.checkout
      ? () => {
          void window.api.ui.writeClipboardText(row.path).then(
            () =>
              toast.success(t('sourceControl.views.worktrees.pathCopied', 'Worktree path copied.')),
            (error: unknown) =>
              toast.error(
                error instanceof Error && error.message
                  ? error.message
                  : t('sourceControl.views.worktrees.copyFailed', 'Could not copy the path.')
              )
          )
        }
      : null,
    reveal:
      !row.checkout || isRevealOrEditorOpenBlocked(owner)
        ? null
        : () => void revealInFileManager(row.path, owner)
  }
  return <WorktreeNode row={row} dirty={dirty} actions={actions} {...props} />
}

/** The rows with each one's checked-out branch, its commits and their files. */
function WorktreeList({
  repo,
  refreshRevision,
  depth,
  rows,
  linkFor
}: ScmViewContentProps & {
  rows: readonly WorktreeRow[]
  linkFor: (row: WorktreeRow) => WorktreeRowLink
}): React.JSX.Element {
  const t = useTranslate()
  const branches = useScmViewBranches(repo, refreshRevision, 'worktrees')
  const remotes = useScmInlineRemotes(repo, refreshRevision)
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const commitActions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  // Older hosts accept only ref names in git.history, so their detached rows stay leaves.
  const commitRefs =
    useRuntimeTargetCapability(repo.target, GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY) === true
  if (rows.length === 0) {
    return (
      <Note depth={depth} text={t('sourceControl.views.worktrees.noWorktrees', 'No worktrees')} />
    )
  }
  const local = branches.data?.local ?? []
  const branchError = branches.state.status === 'error' ? branches.state : undefined
  const toggle = (path: string): void => {
    const next = new Set(expanded)
    if (!next.delete(path)) {
      next.add(path)
    }
    setExpanded(next)
  }
  const content = (
    <div data-testid="scm-worktrees-view" data-repo={repo.nested?.relativePath}>
      {rows.map((row) => {
        const branch: GitHistoryItemRef | null = row.branch
          ? (local.find((ref) => ref.name === row.branch) ?? {
              id: `refs/heads/${row.branch}`,
              name: row.branch,
              category: 'branches'
            })
          : null
        return (
          <WorktreeItem
            key={row.path}
            row={row}
            link={linkFor(row)}
            depth={depth}
            expanded={expanded.has(row.path)}
            branch={branch}
            branchExpanded={branch ? branches.expanded.has(branch.id) : false}
            commits={branch ? (branches.commits[branch.id] ?? branchError) : undefined}
            repo={repo}
            refreshRevision={refreshRevision}
            detachedCommits={commitRefs && isGitHistoryCommitId(row.head)}
            commitActions={commitActions}
            onToggle={() => toggle(row.path)}
            onToggleBranch={() => branch && branches.toggleBranch(branch)}
            onLoadMore={() => branch && branches.loadMore(branch)}
          />
        )
      })}
    </div>
  )
  return (
    <ScmInlineActionProvider
      repo={repo}
      refreshRevision={refreshRevision}
      remotes={remotes}
      currentBranch={branches.data?.local.find((ref) => ref.id === branches.data?.currentId)}
    >
      {content}
    </ScmInlineActionProvider>
  )
}

/** An Orca project's worktrees, from its catalog; Open switches to the worktree's workspace. */
function CatalogWorktrees({
  repoId,
  ...props
}: ScmViewContentProps & { repoId: string }): React.JSX.Element {
  const { repo } = props
  const worktrees = useAppStore((state) => selectWorktreesByRepo(state)[repoId] ?? NO_WORKTREES)
  const hostId = repo.executionHostId
  const rows = useMemo(
    () => catalogWorktreeRows(worktreesOnHost(worktrees, hostId), repo.worktreeId),
    [hostId, repo.worktreeId, worktrees]
  )
  const linkFor = (row: WorktreeRow): WorktreeRowLink => {
    const id = row.catalogId
    return {
      open: id
        ? () =>
            activateAndRevealWorktree(id, {
              navigationIntent: 'user-open',
              executionHostId: repo.executionHostId,
              clearSidebarFilters: false
            })
        : null,
      statusWorktreeId: id
    }
  }
  return <WorktreeList {...props} rows={rows} linkFor={linkFor} />
}

/** A scanned repository's worktrees from `git worktree list`; Open focuses one listed in this workspace. */
function GitWorktreeRows(props: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const { repo, refreshRevision, depth } = props
  const listing = useScmViewRepoRead(
    repo,
    refreshRevision,
    listRuntimeGitWorktrees,
    t('sourceControl.views.worktrees.loadFailed', 'Failed to load worktrees')
  )
  const listedRepos = useScmViewStore((state) => state.repos)
  const selectRepo = useScmViewStore((state) => state.selectRepo)
  const parentPath =
    repo.kind === 'worktree' && repo.parentKey
      ? (listedRepos.find((candidate) => candidate.key === repo.parentKey)?.worktreePath ?? null)
      : null
  const entries = listing.data
  const rows = useMemo(
    () => (entries ? gitWorktreeRows(entries, parentPath) : null),
    [entries, parentPath]
  )
  if (!rows) {
    return listing.error ? (
      <Note depth={depth} text={listing.error} tone="text-destructive" />
    ) : (
      <Note depth={depth} text={t('sourceControl.views.loading', 'Loading…')} />
    )
  }
  const linkFor = (row: WorktreeRow): WorktreeRowLink => {
    const listed: ScmRepo | undefined = listedRepos.find(
      (candidate) =>
        candidate.executionHostId === repo.executionHostId &&
        sameWorktreePath(candidate.worktreePath, row.path)
    )
    return {
      open: listed ? () => selectRepo(listed.key, 'single') : null,
      statusWorktreeId: listed?.worktreeId ?? (row.current ? repo.worktreeId : null)
    }
  }
  return <WorktreeList {...props} rows={rows} linkFor={linkFor} />
}

function GitWorktrees(props: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const { repo, depth } = props
  const supported = useRuntimeTargetCapability(repo.target, GIT_WORKTREE_LIST_RUNTIME_CAPABILITY)
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStore((state) =>
    environmentId
      ? (state.runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  if (supported === false) {
    return (
      <Note
        depth={depth}
        text={t('sourceControl.views.updateHost', 'Update Orca on {{host}} to use {{view}}', {
          host: hostName ?? environmentId ?? '',
          view: t('sourceControl.views.worktrees.title', 'Worktrees')
        })}
      />
    )
  }
  return <GitWorktreeRows {...props} />
}

/**
 * Worktrees view for one repository: each worktree expands to its branch, the branch to its
 * commits and those to their files. Orca projects list their catalog worktrees; scanned folder
 * repositories (and catalog repositories without catalog rows) ask Git. Nothing is created here.
 */
export function WorktreesView(props: ScmViewContentProps): React.JSX.Element {
  const { repo } = props
  const catalogRepoId = useAppStore((state) => {
    if (repo.origin === 'nested') {
      return null
    }
    const repoId =
      repo.scope?.repoId ??
      state.getKnownWorktreeById(repo.worktreeId, repo.executionHostId)?.repoId ??
      null
    // Only this host's copies: the same project on another host lists its own worktrees.
    return repoId &&
      worktreesOnHost(selectWorktreesByRepo(state)[repoId] ?? NO_WORKTREES, repo.executionHostId)
        .length > 0
      ? repoId
      : null
  })
  return catalogRepoId ? (
    <CatalogWorktrees {...props} repoId={catalogRepoId} />
  ) : (
    <GitWorktrees {...props} />
  )
}
