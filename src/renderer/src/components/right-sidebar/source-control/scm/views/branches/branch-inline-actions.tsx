import type React from 'react'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUp,
  CloudUpload,
  FolderOpen,
  GitCompare,
  GitCompareArrows,
  GitPullRequest
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'
import { WorkspaceBranchPicker } from '../../../branches/WorkspaceBranchPicker'
import { buildSourceControlManualReviewUrl } from './manual-review-url'
import { useScmRepoCopyStatus } from '../../changes/use-scm-repo-copy-status'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import { branchInlineActionOffers } from '../scm-inline-action-offers'
import { useScmInlineActionContext } from '../scm-inline-action-context'
import { ScmViewRowAction } from '../scm-view-row-action'
import { ScmCurrentBranchRemoteAction } from '../scm-current-branch-remote-action'
import { upstreamRemoteBranch } from '../scm-view-write-rules'
import { useScmAltPressed } from '../use-scm-alt-pressed'
import { settleScmViewWrite } from '../use-scm-view-write'
import { sameWorktreePath, worktreesOnHost } from '../worktrees/worktree-rows'
import { useBranchPushReason, type BranchNodeActions } from './branch-node-menu'

function CurrentBranchPicker({
  repo,
  branch,
  busy
}: {
  repo: ScmRepo
  branch: GitHistoryItemRef
  busy: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const status = useScmRepoCopyStatus(repo)
  const repoId = useAppStore(
    (state) =>
      repo.scope?.repo.id ??
      state.getKnownWorktreeById(repo.worktreeId, repo.executionHostId)?.repoId
  )
  const trigger = (
    <ScmViewRowAction
      data-testid="scm-branch-switch"
      label={t('sourceControl.views.inlineActions.switchBranch', 'Switch Branch…')}
      blockedReason={gate.reason}
      disabled={busy || !repoId || !repo.target}
    >
      <ArrowRightLeft className="size-3" />
    </ScmViewRowAction>
  )
  if (!gate.writable || !repoId || !repo.target) {
    return trigger
  }
  return (
    <WorkspaceBranchPicker
      worktreeId={repo.worktreeId}
      worktreePath={repo.worktreePath}
      hostId={repo.executionHostId}
      repoId={repoId}
      target={repo.target}
      branch={branch.name}
      status={status}
      trigger={trigger}
      onLanded={() => settleScmViewWrite(repo)}
    />
  )
}

function OpenBranchWorktree({ repo, path }: { repo: ScmRepo; path: string }): React.JSX.Element {
  const t = useTranslate()
  const listed = useScmViewStore((state) =>
    state.repos.find(
      (candidate) =>
        candidate.executionHostId === repo.executionHostId &&
        sameWorktreePath(candidate.worktreePath, path)
    )
  )
  const catalogId = useAppStore((state) => {
    if (repo.origin === 'nested') {
      return null
    }
    const repoId =
      repo.scope?.repo.id ??
      state.getKnownWorktreeById(repo.worktreeId, repo.executionHostId)?.repoId
    return repoId
      ? worktreesOnHost(selectWorktreesByRepo(state)[repoId] ?? [], repo.executionHostId).find(
          (candidate) => !candidate.isBare && sameWorktreePath(candidate.path, path)
        )?.id
      : null
  })
  return (
    <ScmViewRowAction
      data-testid="scm-branch-open-worktree"
      label={t('sourceControl.views.worktrees.open', 'Open Worktree')}
      blockedReason={
        listed?.rootVerified === false
          ? t(
              'sourceControl.repositories.rootUnverified',
              "Confirming this folder's location. Repository actions are unavailable until it is confirmed."
            )
          : listed || catalogId
            ? null
            : t(
                'sourceControl.views.worktrees.notOpenable',
                'Not a repository of this workspace or an Orca workspace'
              )
      }
      onClick={() => {
        if (listed?.rootVerified === false) {
          return
        }
        if (listed && listed.origin !== 'workspace') {
          useScmViewStore.getState().selectRepo(listed.key, 'single')
        } else if (catalogId) {
          activateAndRevealWorktree(catalogId, {
            navigationIntent: 'user-open',
            executionHostId: repo.executionHostId,
            clearSidebarFilters: false
          })
        }
      }}
    >
      <FolderOpen className="size-3" />
    </ScmViewRowAction>
  )
}

function BranchPushAction({
  branch,
  repo,
  actions,
  publish
}: {
  branch: GitHistoryItemRef
  repo: ScmRepo
  actions: BranchNodeActions
  publish: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ScmViewRowAction
      data-testid={publish ? 'scm-branch-publish' : 'scm-branch-push'}
      data-branch={branch.name}
      label={
        publish
          ? t('sourceControl.views.inlineActions.publishBranch', 'Publish Branch')
          : t('sourceControl.views.inlineActions.push', 'Push')
      }
      blockedReason={useBranchPushReason(repo, branch)}
      disabled={actions.writeBusy}
      onClick={() => actions.push(branch)}
    >
      {publish ? <CloudUpload className="size-3" /> : <ArrowUp className="size-3" />}
    </ScmViewRowAction>
  )
}

type BranchActionSource =
  | { kind: 'local'; current: boolean; actions: BranchNodeActions }
  | {
      kind: 'remote'
      remote: GitRemoteEntry
      branchName: string | null
      busy: boolean
      fetch: (branch: string) => void
    }

export function BranchInlineActions({
  branch,
  repo,
  source
}: {
  branch: GitHistoryItemRef
  repo: ScmRepo
  source: BranchActionSource
}): React.JSX.Element {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const alt = useScmAltPressed()
  const inline = useScmInlineActionContext()
  const current = source.kind === 'local' && source.current
  const upstream = source.kind === 'local' && !branch.upstream?.gone ? branch.upstream : undefined
  const tracking = upstreamRemoteBranch(branch)
  const remote =
    source.kind === 'remote'
      ? source.remote
      : inline.remotes?.find((entry) => entry.name === tracking?.remote)
  const remoteBranch = source.kind === 'remote' ? source.branchName : tracking?.name
  const remoteUrl = remote?.fetchUrl ?? remote?.pushUrl
  const reviewUrl =
    remote && remoteUrl && remoteBranch
      ? buildSourceControlManualReviewUrl({
          baseRef: null,
          useDefaultBase: true,
          branchName: remoteBranch,
          repoRemoteName: remote.name,
          repoRemoteUrl: remoteUrl,
          pushTarget: { remoteName: remote.name, branchName: remoteBranch }
        })
      : null
  const offers = branchInlineActionOffers({
    kind:
      source.kind === 'remote'
        ? 'remote'
        : current
          ? 'current'
          : branch.worktreePath
            ? 'occupied'
            : 'local',
    upstream,
    hasRemote: Boolean(inline.remotes?.length),
    hasReviewUrl: reviewUrl !== null,
    alt
  })
  return (
    <>
      {offers.map((action) => {
        switch (action) {
          case 'switch-to':
            return source.kind === 'local' ? (
              <ScmViewRowAction
                key={action}
                data-testid="folder-branch-checkout"
                data-branch={branch.name}
                label={t('sourceControl.views.inlineActions.switchToBranch', 'Switch to Branch…')}
                blockedReason={gate.reason}
                disabled={source.actions.switchBusy}
                onClick={() => source.actions.switchTo(branch)}
              >
                <ArrowRightLeft className="size-3" />
              </ScmViewRowAction>
            ) : null
          case 'switch':
            return source.kind === 'local' ? (
              <CurrentBranchPicker
                key={action}
                branch={branch}
                repo={repo}
                busy={source.actions.switchBusy}
              />
            ) : null
          case 'open-worktree':
            return branch.worktreePath ? (
              <OpenBranchWorktree key={action} repo={repo} path={branch.worktreePath} />
            ) : null
          case 'push':
          case 'publish':
            if (source.kind === 'local' && current && action === 'push') {
              return (
                <ScmCurrentBranchRemoteAction
                  key={action}
                  repo={repo}
                  action="push"
                  label={t('sourceControl.views.inlineActions.push', 'Push')}
                  testId="scm-branch-push"
                  branch={branch.name}
                  disabled={source.actions.writeBusy}
                />
              )
            }
            return source.kind === 'local' ? (
              <BranchPushAction
                key={action}
                branch={branch}
                repo={repo}
                actions={source.actions}
                publish={action === 'publish'}
              />
            ) : null
          case 'pull':
          case 'fetch': {
            const pull = action === 'pull'
            const label = pull
              ? t('sourceControl.views.inlineActions.pull', 'Pull')
              : t('sourceControl.views.remotes.fetch', 'Fetch')
            if (source.kind === 'local' && current && pull) {
              return (
                <ScmCurrentBranchRemoteAction
                  key="sync"
                  repo={repo}
                  action="pull"
                  label={label}
                  testId="scm-branch-pull"
                  disabled={source.actions.writeBusy}
                />
              )
            }
            const blocked =
              gate.reason ??
              inline.fastForwardBlocked ??
              (remoteBranch
                ? null
                : t(
                    'sourceControl.views.inlineActions.noTrackingBranch',
                    'Could not determine which remote branch to use.'
                  ))
            return (
              <ScmViewRowAction
                key="sync"
                data-testid={`scm-branch-${action}`}
                label={label}
                blockedReason={blocked}
                disabled={source.kind === 'remote' ? source.busy : source.actions.writeBusy}
                onClick={() => {
                  if (source.kind === 'remote') {
                    if (remoteBranch) {
                      source.fetch(remoteBranch)
                    }
                  } else if (tracking) {
                    source.actions.fetchBranch(
                      tracking.remote,
                      tracking.name,
                      pull ? branch.name : undefined
                    )
                  }
                }}
              >
                {pull ? <ArrowDown className="size-3" /> : <ArrowDownToLine className="size-3" />}
              </ScmViewRowAction>
            )
          }
          case 'create-review':
            return reviewUrl ? (
              <ScmViewRowAction
                key={action}
                data-testid="scm-branch-create-review"
                label={t('sourceControl.views.inlineActions.createReview', 'Create Pull Request…')}
                onClick={() => openAppHttpLink(reviewUrl)}
              >
                <GitPullRequest className="size-3" />
              </ScmViewRowAction>
            ) : null
          case 'compare-head':
            return (
              <ScmViewRowAction
                key="compare"
                data-testid="scm-branch-compare-head"
                label={t('sourceControl.views.branches.compareWithHead', 'Compare with HEAD')}
                blockedReason={inline.branchCompareBlocked}
                onClick={() =>
                  source.kind === 'local'
                    ? source.actions.compareWithHead(branch)
                    : void inline.compareHead(branch.id)
                }
              >
                <GitCompare className="size-3" />
              </ScmViewRowAction>
            )
          case 'compare-working':
            return (
              <ScmViewRowAction
                key="compare"
                data-testid="scm-branch-compare-working"
                label={t(
                  'sourceControl.views.inlineActions.compareWorking',
                  'Compare Working Tree with Here'
                )}
                blockedReason={inline.compareWorkingBlocked}
                onClick={() => void inline.compareWorktree(branch.id, branch.name)}
              >
                <GitCompareArrows className="size-3" />
              </ScmViewRowAction>
            )
        }
      })}
    </>
  )
}
