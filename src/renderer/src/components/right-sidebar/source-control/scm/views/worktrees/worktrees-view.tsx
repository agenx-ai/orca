import { ScmInlineActionProvider, useScmInlineRemotes } from '../scm-inline-action-context'
import React, { useEffect, useMemo } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { revealInFileManager } from '@/lib/files/os-open/reveal-in-file-manager'
import { isRevealOrEditorOpenBlocked } from '@/lib/files/os-open/local-path-open-guard'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { listRuntimeGitWorktrees } from '@/runtime/source-control/git/runtime-git-repository-view-client'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { Worktree } from '../../../../../../../../shared/worktree/types'
import { isGitHistoryCommitId } from '../../../../../../../../shared/git/history/git-history-revisions'
import { createLinkedWorktreeGitSelector } from '../../../../../../../../shared/git/worktrees/git-linked-worktree-selector'
import {
  GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY,
  GIT_LINKED_WORKTREE_SELECTOR_RUNTIME_CAPABILITY,
  GIT_WORKTREE_LIST_RUNTIME_CAPABILITY
} from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { useScmPaneCollapsed } from '../../panes/scm-pane-collapsed'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useCompareBlockedReason } from '../branches/use-compare-blocked-reason'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX } from '../scm-view-tree-row'
import { useScmViewBranches } from '../use-scm-view-branches'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { WorktreeNode } from './worktree-node'
import { useWorktreeChanges, type WorktreeRowLink } from './use-worktree-changes'
import type { WorktreeNodeActions } from './worktree-node-menu'
import {
  catalogWorktreeRows,
  gitWorktreeRows,
  sameWorktreePath,
  worktreesOnHost,
  type WorktreeRow
} from './worktree-rows'

const NO_WORKTREES: Worktree[] = []

const worktreeExpansionKey = (path: string): string => `worktree:${path}`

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
}: Omit<
  React.ComponentProps<typeof WorktreeNode>,
  'dirty' | 'actions' | 'changes' | 'statusRepo' | 'onRetryChanges'
> & {
  link: WorktreeRowLink
}): React.JSX.Element {
  const t = useTranslate()
  const { repo, refreshRevision } = props
  const { changes, dirty, retry } = useWorktreeChanges(link, props.expanded, repo, refreshRevision)
  const owner = repo.executionHostId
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
  return (
    <WorktreeNode
      row={row}
      dirty={dirty}
      changes={changes}
      statusRepo={link.statusRepo}
      changesUpgradeReason={link.changesUpgradeReason}
      onRetryChanges={retry}
      actions={actions}
      {...props}
    />
  )
}

/** The rows with each one's changes, branch comparison, commits and their files. */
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
  const paneCollapsed = useScmPaneCollapsed()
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
  // Older hosts accept only ref names in git.history, so their detached rows stay leaves.
  const commitRefs =
    useRuntimeTargetCapability(repo.target, GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY) === true
  // Other worktrees compare their branch by name, which needs a host that reads it.
  const compareBlockedReason = useCompareBlockedReason(repo)
  // Rows expand by worktree, so a branch switch or a branch in two worktrees moves nothing.
  const { expanded, loadCommits } = branches
  const local = branches.data?.local
  useEffect(() => {
    if (!local || paneCollapsed) {
      return
    }
    for (const row of rows) {
      const ref = row.branch ? local.find((candidate) => candidate.name === row.branch) : null
      if (ref && expanded.has(worktreeExpansionKey(row.path))) {
        loadCommits(ref)
      }
    }
  }, [expanded, loadCommits, local, paneCollapsed, rows])
  if (rows.length === 0) {
    return (
      <Note depth={depth} text={t('sourceControl.views.worktrees.noWorktrees', 'No worktrees')} />
    )
  }
  const branchError = branches.state.status === 'error' ? branches.state : undefined
  const content = (
    <div data-testid="scm-worktrees-view" data-repo={repo.nested?.relativePath}>
      {rows.map((row) => {
        const branch: GitHistoryItemRef | null = row.branch
          ? (local?.find((ref) => ref.name === row.branch) ?? {
              id: `refs/heads/${row.branch}`,
              name: row.branch,
              category: 'branches'
            })
          : null
        const key = worktreeExpansionKey(row.path)
        return (
          <WorktreeItem
            key={row.path}
            row={row}
            link={linkFor(row)}
            depth={depth}
            expanded={expanded.has(key)}
            branch={branch}
            compareBlockedReason={row.current ? null : compareBlockedReason}
            commits={branch ? (branches.commits[branch.id] ?? branchError) : undefined}
            repo={repo}
            refreshRevision={refreshRevision}
            detachedCommits={commitRefs && isGitHistoryCommitId(row.head)}
            commitActions={commitActions}
            onToggle={() => branches.toggleExpanded(key)}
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
  const listedRepos = useScmViewStore((state) => state.repos)
  const linkFor = (row: WorktreeRow): WorktreeRowLink => {
    const id = row.catalogId
    const listed = listedRepos.find(
      (candidate) =>
        candidate.worktreeId === id && candidate.executionHostId === repo.executionHostId
    )
    return {
      open: id
        ? () =>
            activateAndRevealWorktree(id, {
              navigationIntent: 'user-open',
              executionHostId: repo.executionHostId,
              clearSidebarFilters: false
            })
        : null,
      statusRepo: row.current
        ? repo
        : (listed ??
          (id
            ? // Keyed by host and path, so no other host's copy of the id shares its reads.
              { ...repo, key: `${repo.key}\0${row.path}`, worktreeId: id, worktreePath: row.path }
            : null)),
      inStore: row.current || listed !== undefined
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
  const linkedWorktreeCapability = useRuntimeTargetCapability(
    repo.target,
    GIT_LINKED_WORKTREE_SELECTOR_RUNTIME_CAPABILITY
  )
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  const hostOffline = useAppStoreKey(
    'runtimeStatusByEnvironmentId',
    (runtimeStatusByEnvironmentId) => {
      if (!environmentId) {
        return false
      }
      const envStatus = runtimeStatusByEnvironmentId?.get(environmentId)
      return envStatus !== undefined && envStatus.status === null
    }
  )
  const directSsh = repo.target?.kind === 'local' && Boolean(repo.connectionId)
  const externalChangesUpgradeReason =
    !directSsh && linkedWorktreeCapability === false && !hostOffline
      ? t('sourceControl.views.updateHost', 'Update Orca on {{host}} to use {{view}}', {
          host: hostName ?? environmentId ?? '',
          view: t('sourceControl.views.worktrees.uncommitted', 'Uncommitted changes')
        })
      : null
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
    const isExternalCheckout = !listed && !row.current && row.checkout && !directSsh
    const externalRepo: ScmRepo | null =
      isExternalCheckout && linkedWorktreeCapability === true
        ? {
            ...repo,
            key: `${repo.key}\0${row.path}`,
            worktreeId: createLinkedWorktreeGitSelector(repo.worktreeId, row.path),
            worktreePath: row.path,
            name: row.name,
            nested: null
          }
        : null
    return {
      open: listed
        ? listed.rootVerified === false
          ? null
          : () => selectRepo(listed.key, 'single')
        : null,
      statusRepo: listed ?? (row.current ? repo : externalRepo),
      inStore: listed !== undefined || row.current,
      ...(externalRepo ? { readWhenCollapsed: true } : {}),
      ...(isExternalCheckout && externalChangesUpgradeReason
        ? { changesUpgradeReason: externalChangesUpgradeReason }
        : {})
    }
  }
  return <WorktreeList {...props} rows={rows} linkFor={linkFor} />
}

function GitWorktrees(props: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const { repo, depth } = props
  const supported = useRuntimeTargetCapability(repo.target, GIT_WORKTREE_LIST_RUNTIME_CAPABILITY)
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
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
 * Worktrees view for one repository: each worktree expands to its uncommitted changes, the
 * comparison of its branch and its commits (GitLens' WorktreeNode), the commits to their files. Orca projects list their catalog worktrees; scanned folder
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
