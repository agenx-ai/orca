import { useId, useMemo } from 'react'
import { CloudUpload, GitBranch, GitCommitHorizontal, RefreshCw } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { useScmActiveRepo } from '@/lib/source-control/scm-view/scm-view-store'
import { WorkspaceBranchPicker } from '@/components/right-sidebar/source-control/branches/WorkspaceBranchPicker'
import {
  localizedForcePushWithLease,
  localizedPullCount,
  localizedPushCount,
  localizedSyncCounts
} from '@/components/right-sidebar/source-control/panel/source-control-count-localized-copy'
import { buildScmRepoList } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-list'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import { useScmSingleRepoSource } from '@/components/right-sidebar/source-control/scm/repos/use-scm-single-repo'
import { conflictOperationLabel } from '@/components/sidebar/workspace-card/metadata/worktree-conflict-label'
import type { GitConflictOperation } from '../../../../shared/git/status/git-status-types'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { ScmStatusBarSync } from './scm-repo-status-view'
import { useScmRepoStatusBar } from './use-scm-repo-status-bar'

const ITEM_CLASS =
  'inline-flex min-w-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground'

/** The ordinary single-repo workspace, for when the Source Control panel never published a list. */
function useWorkspaceGitRepo(enabled: boolean): ScmRepo | null {
  const worktreeId = useAppStoreFields(['activeWorkspaceKey', 'activeWorktreeId'], (state) =>
    enabled && parseWorkspaceKey(state.activeWorkspaceKey ?? '')?.type !== 'folder'
      ? state.activeWorktreeId
      : null
  )
  const { single } = useScmSingleRepoSource(worktreeId)
  return useMemo(
    () =>
      single
        ? (buildScmRepoList({
            workspaceHostId: single.executionHostId,
            single,
            nested: [],
            owners: [],
            hostLabel: () => ''
          })[0] ?? null)
        : null,
    [single]
  )
}

/** VS Code's status bar SCM items: the active repository's branch and its sync/publish action. */
export function ScmRepoStatusSegment(): React.JSX.Element | null {
  const activeRepo = useScmActiveRepo()
  const workspaceRepo = useWorkspaceGitRepo(activeRepo === null)
  const repo = activeRepo ?? workspaceRepo
  return repo ? <ScmRepoStatusItems key={repo.key} repo={repo} /> : null
}

function operationNoun(operation: GitConflictOperation, t: Translate): string | null {
  switch (operation) {
    case 'merge':
      return t('auto.components.right.sidebar.checks.panel.content.operation.merge', 'Merge')
    case 'rebase':
      return t('auto.components.right.sidebar.checks.panel.content.operation.rebase', 'Rebase')
    case 'cherry-pick':
      return t(
        'auto.components.right.sidebar.checks.panel.content.operation.cherryPick',
        'Cherry-pick'
      )
    case 'revert':
      return t('gitGraph.revert', 'Revert')
    case 'unknown':
      return null
  }
}

/** The panel's primary-button copy for the same upstream action. */
function syncCopy(sync: ScmStatusBarSync, t: Translate): { label: string; title: string } {
  if (sync.action === 'publish') {
    return {
      label: t(
        'auto.components.right.sidebar.source.control.primary.action.7b4d02e6b8',
        'Publish Branch'
      ),
      title: t(
        'auto.components.right.sidebar.source.control.primary.action.1884cf34af',
        'Publish this branch to origin'
      )
    }
  }
  if (sync.action === 'force_push') {
    return {
      label: t(
        'auto.components.right.sidebar.source.control.primary.action.390abeab93',
        'Force Push'
      ),
      title: localizedForcePushWithLease(undefined, sync.upstreamName)
    }
  }
  const label = t('auto.components.right.sidebar.source.control.primary.action.795f1509c5', 'Sync')
  const title =
    sync.ahead > 0 && sync.behind > 0
      ? localizedSyncCounts(sync.ahead, sync.behind)
      : sync.behind > 0
        ? localizedPullCount(sync.behind)
        : sync.ahead > 0
          ? localizedPushCount(sync.ahead)
          : label
  return { label, title }
}

function ScmRepoStatusItems({ repo }: { repo: ScmRepo }): React.JSX.Element | null {
  const t = useTranslate()
  const reasonId = useId()
  const { view, reachable, repoId, canWrite, busyKind, runSync, onBranchLanded } =
    useScmRepoStatusBar(repo)
  if (!view) {
    return null
  }
  const disconnectedReason = reachable
    ? null
    : t(
        'auto.components.right.sidebar.FolderRepoScm.hostDisconnected',
        'The host is disconnected. Reconnect to manage repositories.'
      )
  const rootUnverifiedReason =
    repo.rootVerified === false
      ? t(
          'sourceControl.repositories.rootUnverified',
          "Confirming this folder's location. Repository actions are unavailable until it is confirmed."
        )
      : null
  const blockedReason = disconnectedReason ?? rootUnverifiedReason
  const operation = operationNoun(view.operation, t)
  const branchLabel = t('sourceControl.branchPicker.switch', 'Switch branch: {{branch}}', {
    branch: view.branch
  })
  const canSwitch =
    reachable && repo.rootVerified !== false && canWrite && repoId !== null && repo.target !== null
  const BranchIcon = view.detached ? GitCommitHorizontal : GitBranch
  const branchTrigger = (
    <TooltipTrigger asChild>
      <button
        type="button"
        aria-label={branchLabel}
        aria-disabled={canSwitch ? undefined : true}
        aria-describedby={blockedReason ? reasonId : undefined}
        className={ITEM_CLASS}
      >
        <BranchIcon className="size-3 shrink-0" />
        <span className="max-w-48 truncate">
          {view.branch}
          {view.markers}
        </span>
        {view.rebasing ? (
          <span className="shrink-0">({conflictOperationLabel('rebase', t)})</span>
        ) : null}
      </button>
    </TooltipTrigger>
  )

  const sync = view.sync
  const copy = sync ? syncCopy(sync, t) : null
  const busy = busyKind !== null
  const noRemoteTitle = sync?.blockedReason
    ? t('sourceControl.changes.noRemote', 'No remote is configured for this repository.')
    : null
  const canSync =
    reachable &&
    repo.rootVerified !== false &&
    canWrite &&
    repo.target !== null &&
    !busy &&
    !sync?.blockedReason
  const syncTitle = copy
    ? noRemoteTitle
      ? noRemoteTitle
      : busy
        ? t(
            'auto.components.right.sidebar.source.control.primary.action.484f45c439',
            '{{value0}} in progress…',
            { value0: copy.label }
          )
        : copy.title
    : null
  const SyncIcon = sync?.action === 'publish' ? CloudUpload : RefreshCw

  return (
    <div className="inline-flex shrink-0 items-center gap-0.5">
      {blockedReason ? (
        <span id={reasonId} className="sr-only">
          {blockedReason}
        </span>
      ) : null}
      <Tooltip>
        {canSwitch && repoId && repo.target ? (
          <WorkspaceBranchPicker
            worktreeId={repo.worktreeId}
            worktreePath={repo.worktreePath}
            hostId={repo.executionHostId}
            repoId={repoId}
            target={repo.target}
            branch={view.branch}
            refreshOnOpen
            onLanded={onBranchLanded}
            trigger={branchTrigger}
          />
        ) : (
          // Unmounting the picker closes an open popover, so a disconnect stops its writes too.
          branchTrigger
        )}
        <TooltipContent side="top" sideOffset={4} className="max-w-80 whitespace-pre-line">
          {[
            repo.name,
            branchLabel,
            operation
              ? t(
                  'auto.components.right.sidebar.checks.panel.empty.state.d77c513c1e',
                  '{{value0}} in progress',
                  {
                    value0: operation
                  }
                )
              : null,
            blockedReason
          ]
            .filter(Boolean)
            .join('\n')}
        </TooltipContent>
      </Tooltip>
      {sync && copy ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={
                sync.counts
                  ? t('sourceControl.statusBar.syncWithCounts', '{{action}} {{counts}}', {
                      action: copy.label,
                      counts: sync.counts
                    })
                  : copy.label
              }
              aria-disabled={canSync ? undefined : true}
              aria-describedby={blockedReason ? reasonId : undefined}
              className={ITEM_CLASS}
              onClick={canSync ? runSync : undefined}
            >
              <SyncIcon className={cn('size-3 shrink-0', busy && 'animate-spin')} />
              {sync.action === 'force_push' ? <span>{copy.label}</span> : null}
              {sync.counts ? <span className="tabular-nums">{sync.counts}</span> : null}
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4} className="max-w-80 whitespace-pre-line">
            {[syncTitle, blockedReason].filter(Boolean).join('\n')}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}
