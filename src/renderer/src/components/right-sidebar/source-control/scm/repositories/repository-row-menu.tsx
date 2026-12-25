import type React from 'react'
import {
  Archive,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  CircleStop,
  CloudUpload,
  ArrowUpFromLine,
  Check,
  Copy,
  EyeOff,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  Globe,
  PenLine,
  RefreshCw,
  Tag,
  Undo2,
  Unlink
} from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectWorktreeAgentActivitySummary } from '@/components/sidebar/workspace-card/activity/worktree-agent-activity-summary'
import type { ScmRepoStatusBarModel } from '@/components/status-bar/use-scm-repo-status-bar'
import {
  FOLDER_REPO_EXCLUDE_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
  GIT_REMOTES_RUNTIME_CAPABILITY,
  GIT_STASH_RUNTIME_CAPABILITY,
  GIT_TAGS_RUNTIME_CAPABILITY,
  GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_WORKTREE_LIST_RUNTIME_CAPABILITY
} from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../folder/use-runtime-target-capability'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import { useScmWriteGate } from '../repos/scm-write-gate'
import { useTaskFolderMemberReviewFor } from '../../panel/task-folder-member-review-context'
import { requestScmCommit } from '../changes/scm-changes-commit-requests'
import { branchSwitchBlocker } from '../../branches/branch-switch-blocker'
import { repositoryActionCopy } from './repository-action-prompts'
import { RepositoryWorktreesMenu } from './repository-worktrees-menu'
import { SubmoduleActionsMenuItems, type SubmoduleActions } from './submodule-actions-menu'
import { ActionItem } from './repository-action-item'
import {
  BranchPickItems,
  RemotePickItems,
  StashPickItems,
  TagPickItems
} from './repository-ref-menu-items'
import { useLatestStash } from './use-latest-stash'
import { UNBORN_HEAD, type RepositoryActions } from './use-repository-actions'

type Icon = React.ComponentType<{ className?: string }>

function Submenu({
  icon: ItemIcon,
  label,
  children
}: {
  icon: Icon
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <ItemIcon className="size-3.5" />
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-[180px]">{children}</DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** Apply / Pop Latest Stash, off while the stash list is read and when it is empty. */
function LatestStashItems({
  repo,
  actions,
  reason
}: {
  repo: ScmRepo
  actions: RepositoryActions
  reason: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const latest = useLatestStash(repo, reason === null)
  const items = [
    { pop: false, label: t('sourceControl.repositories.applyLatestStash', 'Apply Latest Stash') },
    { pop: true, label: t('sourceControl.repositories.popLatestStash', 'Pop Latest Stash') }
  ]
  return (
    <>
      {items.map(({ pop, label }) => (
        <ActionItem
          key={label}
          icon={Archive}
          label={label}
          reason={reason}
          disabled={actions.busy || !latest}
          onSelect={() => void (latest && actions.applyLatestStash(latest, pop))}
        />
      ))}
    </>
  )
}

/** The row's "…" menu, mounted only while open so its host capability probes run on demand. */
export function RepositoryRowMenu({
  repo,
  summary,
  actions,
  status,
  onSync,
  submodules
}: {
  repo: ScmRepo
  summary: ScmRepoSummary
  actions: RepositoryActions
  /** The status bar's model for the same repository: one Publish / Force Push decision. */
  status: ScmRepoStatusBarModel
  onSync: () => void
  submodules: SubmoduleActions | null
}): React.JSX.Element {
  const t = useTranslate()
  const copy = repositoryActionCopy(t)
  const gate = useScmWriteGate()
  const target = repo.target
  const isTaskMember = useTaskFolderMemberReviewFor(repo.worktreePath) !== null
  const capable = {
    refActions: useRuntimeTargetCapability(target, GIT_REF_ACTIONS_RUNTIME_CAPABILITY),
    refActionsV2: useRuntimeTargetCapability(target, GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY),
    remotes: useRuntimeTargetCapability(target, GIT_REMOTES_RUNTIME_CAPABILITY),
    stash: useRuntimeTargetCapability(target, GIT_STASH_RUNTIME_CAPABILITY),
    tags: useRuntimeTargetCapability(target, GIT_TAGS_RUNTIME_CAPABILITY),
    worktrees: useRuntimeTargetCapability(target, GIT_WORKTREE_LIST_RUNTIME_CAPABILITY),
    amend: useRuntimeTargetCapability(
      target,
      isTaskMember
        ? GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY
        : GIT_COMMIT_AMEND_RUNTIME_CAPABILITY
    ),
    exclude: useRuntimeTargetCapability(target, FOLDER_REPO_EXCLUDE_RUNTIME_CAPABILITY)
  }
  const unresolved = t(
    'sourceControl.repositories.hostUnresolved',
    "Orca couldn't resolve this repository's host."
  )
  const upgrade = t(
    'sourceControl.repositories.hostUpgrade',
    'Update Orca on the host to use this action.'
  )
  // Unknown (still probing) counts as supported; the client refuses older hosts itself.
  const writeReason = (capability: boolean | null = true): string | null =>
    !target ? unresolved : (gate.reason ?? (capability === false ? upgrade : null))
  const busy = actions.busy
  const onBranch = summary.detached === false && summary.branch !== null
  const branch = summary.branch
  const syncAction = status.view?.sync?.action ?? null
  const agentWorking = useAppStore(
    (state) => selectWorktreeAgentActivitySummary(state, repo.worktreeId).hasLiveWorking
  )
  const branchBlocker = branchSwitchBlocker(t, {
    agentWorking,
    statusKnown: summary.statusKnown,
    readError: summary.readError,
    operation: summary.operation,
    changedCount: 0
  })
  const abortable =
    summary.operation === 'rebase' || summary.operation === 'merge' ? summary.operation : null
  // A paused merge or rebase continues from Changes; nothing to commit leaves only Amend.
  const commitBlocked =
    summary.operation !== 'unknown' || (summary.statusKnown && summary.changeCount === 0)
  const commitItems = [
    {
      kind: 'commit',
      icon: Check,
      label: t('auto.components.right.sidebar.source.control.dropdown.items.2b8e6595fd', 'Commit')
    },
    {
      kind: 'commit_push',
      icon: ArrowUp,
      label: t(
        'auto.components.right.sidebar.source.control.dropdown.items.commitPush',
        'Commit & Push'
      )
    },
    {
      kind: 'commit_sync',
      icon: RefreshCw,
      label: t(
        'auto.components.right.sidebar.source.control.dropdown.items.323bb614aa',
        'Commit & Sync'
      )
    }
  ] as const

  return (
    <>
      <ActionItem
        icon={ArrowDown}
        label={t('sourceControl.repositories.pull', 'Pull')}
        reason={writeReason()}
        disabled={busy}
        onSelect={() => void actions.remote('pull')}
      />
      <ActionItem
        icon={ArrowUp}
        label={t('sourceControl.repositories.push', 'Push')}
        reason={writeReason()}
        disabled={busy}
        onSelect={() => void actions.remote('push')}
      />
      {syncAction === 'force_push' ? (
        <ActionItem
          icon={ArrowUpFromLine}
          label={t(
            'auto.components.right.sidebar.source.control.primary.action.390abeab93',
            'Force Push'
          )}
          reason={writeReason()}
          disabled={busy}
          onSelect={onSync}
        />
      ) : null}
      <ActionItem
        icon={ArrowDownToLine}
        label={t('sourceControl.repositories.fetch', 'Fetch')}
        reason={writeReason()}
        disabled={busy}
        onSelect={() => void actions.remote('fetch')}
      />
      <DropdownMenuSeparator />
      <Submenu icon={GitCommitHorizontal} label={t('sourceControl.repositories.commit', 'Commit')}>
        {commitItems.map((item) => (
          <ActionItem
            key={item.kind}
            icon={item.icon}
            label={item.label}
            reason={writeReason()}
            disabled={busy || commitBlocked}
            onSelect={() => requestScmCommit(repo.key, item.kind)}
          />
        ))}
        <ActionItem
          icon={PenLine}
          label={t('sourceControl.changes.commitAmend', 'Commit (Amend)')}
          reason={writeReason(capable.amend)}
          disabled={
            busy || summary.operation !== 'unknown' || !summary.head || summary.head === UNBORN_HEAD
          }
          onSelect={() => requestScmCommit(repo.key, 'commit_amend')}
        />
        <DropdownMenuSeparator />
        <ActionItem
          icon={Undo2}
          label={copy.undoCommit}
          reason={writeReason(capable.refActions)}
          disabled={busy || !summary.head || summary.head === UNBORN_HEAD}
          onSelect={() => void actions.undoCommit(summary)}
        />
        {abortable ? (
          <ActionItem
            icon={CircleStop}
            label={
              abortable === 'rebase'
                ? t('sourceControl.repositories.abortRebase', 'Abort Rebase')
                : t('sourceControl.repositories.abortMerge', 'Abort Merge')
            }
            reason={writeReason()}
            disabled={busy}
            onSelect={() => void actions.abortOperation(abortable)}
          />
        ) : null}
      </Submenu>
      <Submenu icon={GitBranch} label={t('sourceControl.repositories.branch', 'Branch')}>
        <ActionItem
          icon={GitBranch}
          label={copy.createBranch}
          reason={writeReason() ?? branchBlocker}
          disabled={busy}
          onSelect={() => void actions.createBranch(summary)}
        />
        <ActionItem
          icon={GitBranch}
          label={copy.renameBranch}
          reason={writeReason(capable.refActions)}
          disabled={busy || !onBranch}
          onSelect={() => {
            if (branch) {
              void actions.renameBranch(branch)
            }
          }}
        />
        {syncAction === 'publish' ? (
          <ActionItem
            icon={CloudUpload}
            label={t('sourceControl.repositories.publishBranch', 'Publish Branch')}
            reason={writeReason()}
            disabled={busy}
            onSelect={onSync}
          />
        ) : null}
        <DropdownMenuSeparator />
        <BranchPickItems
          repo={repo}
          actions={actions}
          reason={writeReason(capable.refActions)}
          headMove={branchBlocker}
        />
      </Submenu>
      <Submenu icon={Globe} label={t('sourceControl.repositories.remote', 'Remote')}>
        <ActionItem
          icon={Globe}
          label={copy.addRemote}
          reason={writeReason(capable.remotes)}
          disabled={busy}
          onSelect={() => void actions.addRemote()}
        />
        <RemotePickItems repo={repo} actions={actions} reason={writeReason(capable.remotes)} />
      </Submenu>
      <Submenu icon={Archive} label={t('sourceControl.repositories.stashMenu', 'Stash')}>
        {[
          { label: copy.stash, untracked: false, staged: false },
          { label: copy.stashIncludeUntracked, untracked: true, staged: false },
          { label: copy.stashStaged, untracked: false, staged: true }
        ].map((item) => (
          <ActionItem
            key={item.label}
            icon={Archive}
            label={item.label}
            reason={writeReason(item.staged ? capable.refActionsV2 : capable.stash)}
            disabled={busy}
            onSelect={() => void actions.stash(item.untracked, item.staged)}
          />
        ))}
        <DropdownMenuSeparator />
        <LatestStashItems repo={repo} actions={actions} reason={writeReason(capable.stash)} />
        <DropdownMenuSeparator />
        <StashPickItems repo={repo} actions={actions} reason={writeReason(capable.stash)} />
      </Submenu>
      <Submenu icon={Tag} label={t('sourceControl.repositories.tags', 'Tags')}>
        <ActionItem
          icon={Tag}
          label={copy.createTag}
          reason={writeReason(capable.tags)}
          disabled={busy}
          onSelect={() => void actions.createTag()}
        />
        <TagPickItems repo={repo} actions={actions} reason={writeReason(capable.tags)} />
      </Submenu>
      <Submenu icon={FolderGit2} label={t('sourceControl.repositories.worktrees', 'Worktrees')}>
        {target && capable.worktrees !== false ? (
          <RepositoryWorktreesMenu repo={repo} />
        ) : (
          <DropdownMenuItem disabled>{target ? upgrade : unresolved}</DropdownMenuItem>
        )}
      </Submenu>
      {submodules ? (
        <Submenu
          icon={GitFork}
          label={t('sourceControl.repositories.submodulesMenu', 'Submodules')}
        >
          <SubmoduleActionsMenuItems actions={submodules} disabled={!gate.writable} />
        </Submenu>
      ) : null}
      <DropdownMenuSeparator />
      {actions.reveal ? (
        <DropdownMenuItem onSelect={actions.reveal}>
          <FolderOpen className="size-3.5" />
          {t('sourceControl.repositories.reveal', 'Reveal in Explorer')}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onSelect={actions.copyPath}>
        <Copy className="size-3.5" />
        {t('sourceControl.repositories.copyPath', 'Copy Path')}
      </DropdownMenuItem>
      {repo.origin === 'nested' && capable.exclude === true ? (
        <ActionItem
          icon={EyeOff}
          label={t('sourceControl.repositories.exclude', 'Exclude Repository')}
          reason={writeReason()}
          disabled={busy}
          onSelect={() => void actions.exclude()}
        />
      ) : null}
      {actions.removeFromParent ? (
        <DropdownMenuItem onSelect={actions.removeFromParent}>
          <Unlink className="size-3.5" />
          {t('auto.components.sidebar.WorktreeContextMenu.579b1a8e61', 'Remove from Parent')}
        </DropdownMenuItem>
      ) : null}
    </>
  )
}
