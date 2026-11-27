import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { worktreeCopyPushTarget } from '@/lib/workspace/ownership/worktree-git-copy'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import {
  deleteRuntimeGitBranch,
  mergeRuntimeGitRef,
  rebaseRuntimeGitOntoRef,
  renameRuntimeGitBranch
} from '@/runtime/source-control/git/runtime-git-ref-actions-client'
import {
  listRuntimeGitRemotes,
  pushRuntimeGitRef
} from '@/runtime/source-control/git/runtime-git-remote-client'
import { listRuntimeGitBranches } from '@/runtime/source-control/git/runtime-git-branch-client'
import { isBranchNameValid } from '../../../../../../../../shared/git/branch-switch-target'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import { askRepositoryFields } from '../../repositories/repository-action-prompts'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmViewConfirm } from '../scm-view-confirm-dialog'
import { scmRepoGitContext } from '../scm-view-repo-git'
import {
  beginScmHeadMove,
  pickScmPushRemote,
  scmViewErrorMessage
} from '../scm-view-write-outcomes'
import {
  branchPushPlan,
  isBranchNotMergedError,
  onlyPushRemote,
  upstreamRemoteBranch,
  type BranchPushPlan
} from '../scm-view-write-rules'
import { useScmViewWrite } from '../use-scm-view-write'
import { deleteRemoteBranch } from '../remotes/remote-branch-delete'

/** `git branch -d`, reporting a branch Git keeps because it is not merged instead of failing. */
async function deleteMergedBranch(
  context: RuntimeGitContext,
  name: string
): Promise<'deleted' | 'unmerged'> {
  try {
    await deleteRuntimeGitBranch(context, name)
    return 'deleted'
  } catch (error) {
    if (error instanceof Error && isBranchNotMergedError(error.message)) {
      return 'unmerged'
    }
    throw error
  }
}

/** Why Push is off for a branch whose upstream pushRef cannot reach; null when it can push. */
export function branchPushBlockedReason(t: Translate, plan: BranchPushPlan): string | null {
  if (plan.kind !== 'blocked') {
    // 'resolve' is decided against the remote list when the push runs.
    return null
  }
  const upstream = { upstream: plan.upstream }
  switch (plan.why) {
    case 'renamed':
      return t(
        'sourceControl.views.branches.pushRenamed',
        'Its upstream {{upstream}} has another name; push it from a terminal.',
        upstream
      )
    case 'local':
      return t(
        'sourceControl.views.branches.pushLocalUpstream',
        'Its upstream {{upstream}} is a local branch; push it from a terminal.',
        upstream
      )
    case 'unknown':
      return t(
        'sourceControl.views.branches.pushUnknownRemote',
        'Cannot tell which remote {{upstream}} is on. Update Orca on the host, or push from a terminal.',
        upstream
      )
  }
}

/** The branch's push plan from a branch list read now, and whether it is the checked-out branch. */
async function readBranchPush(
  repo: ScmRepo,
  name: string
): Promise<{ plan: BranchPushPlan; current: boolean }> {
  const context = scmRepoGitContext(repo)
  const local = await listRuntimeGitBranches(context)
  const upstreams = local.upstreams ?? {}
  const upstream = Object.hasOwn(upstreams, name) ? upstreams[name] : undefined
  let plan = branchPushPlan({ name, upstream })
  if (plan.kind === 'resolve') {
    // An older host names the upstream only by its short form; match it against the remotes.
    const remotes = (await listRuntimeGitRemotes(context)).map((remote) => remote.name)
    plan = branchPushPlan({ name, upstream }, remotes)
  }
  return { plan, current: local.current === name }
}

/** Branches-view writes on a local branch: merge, rebase, push, rename and delete. */
export function useBranchWriteActions(repo: ScmRepo) {
  const t = useTranslate()
  const write = useScmViewWrite(repo)
  const dialog = useScmViewConfirm()
  const prompt = useConfirmationDialog()
  const failed = t('sourceControl.views.branches.actionFailed', 'Branch action failed.')

  // Merge and rebase move HEAD; a conflict leaves them paused for Changes to continue or abort.
  const integrate = (branch: GitHistoryItemRef, operation: 'merge' | 'rebase'): void => {
    void write.run(
      async (context) => {
        const settle = await beginScmHeadMove(t, repo)
        const run = operation === 'merge' ? mergeRuntimeGitRef : rebaseRuntimeGitOntoRef
        return settle(await run(context, branch.id))
      },
      operation === 'merge'
        ? t('sourceControl.views.branches.merged', 'Merged {{branch}} into the current branch.', {
            branch: branch.name
          })
        : t('sourceControl.views.branches.rebased', 'Rebased the current branch onto {{branch}}.', {
            branch: branch.name
          }),
      failed
    )
  }

  const pushed = (branch: GitHistoryItemRef, remote: string): string =>
    t('sourceControl.views.branches.pushed', 'Pushed {{branch}} to {{remote}}.', {
      branch: branch.name,
      remote
    })

  // The upstream is read again now: the row may predate a fetch, publish or `branch -u`.
  const pushNow = async (branch: GitHistoryItemRef): Promise<void> => {
    const { plan, current } = await readBranchPush(repo, branch.name)
    const blocked = branchPushBlockedReason(t, plan)
    if (blocked) {
      throw new Error(blocked)
    }
    if (plan.kind === 'upstream') {
      await write.run(
        (context) => pushRuntimeGitRef(context, plan.remote, { kind: 'branch', name: branch.name }),
        pushed(branch, plan.remote),
        failed
      )
      return
    }
    // As the status bar's Publish: the checked-out branch goes where Orca set this worktree to push.
    const target = current
      ? worktreeCopyPushTarget(useAppStore.getState(), repo.worktreeId, repo.executionHostId)
      : undefined
    if (target) {
      await write.run(
        () =>
          useAppStore
            .getState()
            .pushBranch(
              repo.worktreeId,
              repo.worktreePath,
              false,
              repo.connectionId ?? undefined,
              target,
              { runtimeTarget: repo.target }
            )
            // pushBranch toasts its own failure.
            .then(
              () => undefined,
              () => ({ quiet: true as const })
            ),
        pushed(branch, target.remoteName),
        failed
      )
      return
    }
    const remote = await pickScmPushRemote(
      repo,
      (remotes) =>
        dialog.choose({
          title: t('sourceControl.views.branches.publishTitle', 'Publish Branch'),
          description: t(
            'sourceControl.views.branches.publishDescription',
            'Choose the remote to publish this branch to. It becomes the branch upstream.'
          ),
          subject: branch.name,
          confirmLabel: t('sourceControl.views.branches.publish', 'Publish'),
          choice: { label: t('sourceControl.views.remoteLabel', 'Remote'), options: remotes }
        }),
      onlyPushRemote
    )
    if (remote) {
      await write.run(
        (context) =>
          pushRuntimeGitRef(
            context,
            remote,
            { kind: 'branch', name: branch.name },
            { setUpstream: true }
          ),
        pushed(branch, remote),
        failed
      )
    }
  }

  const push = (branch: GitHistoryItemRef): void => {
    void pushNow(branch).catch((error: unknown) => toast.error(scmViewErrorMessage(error, failed)))
  }

  const rename = async (branch: GitHistoryItemRef): Promise<void> => {
    const values = await askRepositoryFields(prompt, {
      title: t('sourceControl.views.branches.renameTitle', 'Rename Branch'),
      confirmLabel: t('sourceControl.views.branches.renameConfirm', 'Rename'),
      inputs: [
        {
          id: 'name',
          label: t('sourceControl.views.branches.branchName', 'Branch name'),
          defaultValue: branch.name
        }
      ]
    })
    const name = values?.name.trim() ?? ''
    if (!values || !name || name === branch.name) {
      return
    }
    if (!isBranchNameValid(name)) {
      toast.error(t('sourceControl.views.branches.invalidName', 'Invalid branch name.'))
      return
    }
    await write.run(
      (context) => renameRuntimeGitBranch(context, branch.name, name),
      t('sourceControl.views.branches.renamed', 'Renamed {{branch}} to {{name}}.', {
        branch: branch.name,
        name
      }),
      failed
    )
  }

  const deleted = (branch: GitHistoryItemRef): string =>
    t('sourceControl.views.branches.deleted', 'Branch {{branch}} deleted.', { branch: branch.name })

  // Git keeps unmerged branches on a plain delete; dropping their commits takes a second confirm.
  const remove = async (branch: GitHistoryItemRef): Promise<void> => {
    const confirmed = await dialog.confirm({
      title: t('sourceControl.views.branches.deleteTitle', 'Delete this branch?'),
      description: t(
        'sourceControl.views.branches.deleteDescription',
        'The branch will be deleted locally. Its remote branch is kept.'
      ),
      subject: branch.name,
      confirmLabel: t('sourceControl.views.branches.deleteConfirm', 'Delete Branch'),
      destructive: true
    })
    if (!confirmed) {
      return
    }
    let unmerged = false
    await write.run(
      async (context) => {
        if ((await deleteMergedBranch(context, branch.name)) === 'unmerged') {
          unmerged = true
          return { quiet: true }
        }
        return undefined
      },
      deleted(branch),
      failed
    )
    if (!unmerged) {
      return
    }
    const force = await dialog.confirm({
      title: t('sourceControl.views.branches.forceDeleteTitle', 'Delete an unmerged branch?'),
      description: t(
        'sourceControl.views.branches.forceDeleteDescription',
        'This branch has commits that are not merged into any other branch. Deleting it loses them. This cannot be undone.'
      ),
      subject: branch.name,
      confirmLabel: t('sourceControl.views.branches.forceDeleteConfirm', 'Force Delete'),
      destructive: true
    })
    if (force) {
      await write.run(
        (context) => deleteRuntimeGitBranch(context, branch.name, { force: true }),
        deleted(branch),
        failed
      )
    }
  }

  // The upstream as the row read it; Git deletes exactly the branch the dialog names.
  const removeRemote = (branch: GitHistoryItemRef): void => {
    const target = upstreamRemoteBranch(branch)
    if (target) {
      void deleteRemoteBranch(t, write, dialog.confirm, target.remote, target.name)
    }
  }

  return {
    busy: write.busy,
    dialog: dialog.dialog(write.busy || write.blocked !== null),
    merge: (branch: GitHistoryItemRef) => integrate(branch, 'merge'),
    rebase: (branch: GitHistoryItemRef) => integrate(branch, 'rebase'),
    push,
    rename: (branch: GitHistoryItemRef) => void rename(branch),
    remove: (branch: GitHistoryItemRef) => void remove(branch),
    removeRemote
  }
}
