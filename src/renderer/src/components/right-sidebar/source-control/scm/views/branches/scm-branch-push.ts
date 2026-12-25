import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { worktreeCopyPushTarget } from '@/lib/workspace/ownership/worktree-git-copy'
import { listRuntimeGitBranches } from '@/runtime/source-control/git/runtime-git-branch-client'
import {
  listRuntimeGitRemotes,
  pushRuntimeGitRef
} from '@/runtime/source-control/git/runtime-git-remote-client'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { useScmViewConfirm } from '../scm-view-confirm-dialog'
import { scmRepoGitContext } from '../scm-view-repo-git'
import { pickScmPushRemote } from '../scm-view-write-outcomes'
import { branchPushPlan, onlyPushRemote, type BranchPushPlan } from '../scm-view-write-rules'
import type { ScmViewWrite } from '../use-scm-view-write'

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
  const local = await listRuntimeGitBranches(context, true)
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

/** Pushes or publishes a branch, resolving its upstream again when the action runs. */
export async function pushScmBranch(
  t: Translate,
  repo: ScmRepo,
  branch: GitHistoryItemRef,
  write: ScmViewWrite,
  choose: ReturnType<typeof useScmViewConfirm>['choose'],
  failed: string
): Promise<void> {
  const pushed = (branch: GitHistoryItemRef, remote: string): string =>
    t('sourceControl.views.branches.pushed', 'Pushed {{branch}} to {{remote}}.', {
      branch: branch.name,
      remote
    })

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
      choose({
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
