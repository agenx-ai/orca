import React, { createContext, useContext } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { worktreeCopyPushTarget } from '@/lib/workspace/ownership/worktree-git-copy'
import {
  cherryPickRuntimeGit,
  createRuntimeGitBranch,
  revertRuntimeGit
} from '@/runtime/source-control/git/runtime-git-commit-actions-client'
import {
  resetRuntimeGit,
  undoRuntimeGitCommit
} from '@/runtime/source-control/git/runtime-git-ref-actions-client'
import { createRuntimeGitTag } from '@/runtime/source-control/git/runtime-git-tag-client'
import { listRuntimeGitBranches } from '@/runtime/source-control/git/runtime-git-branch-client'
import { pushRuntimeGitCommit } from '@/runtime/source-control/git/runtime-git-remote-client'
import {
  getWorktreeOperationStore,
  writeWorktreeCommitDraft
} from '../../../panel/worktree-operation-store'
import { upstreamRemoteBranch } from '../scm-view-write-rules'
import { isBranchNameValid } from '../../../../../../../../shared/git/branch-switch-target'
import type { GitResetMode } from '../../../../../../../../shared/git/commands/git-ref-actions'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import { isSafeGitTagName } from '../../../../../../../../shared/git/tags/git-tag'
import {
  askRepositoryFields,
  readUndoPushedPrompt
} from '../../repositories/repository-action-prompts'
import { requireScmRepoHeadMovable } from '../../repos/scm-repo-head-move-blocker'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmViewConfirm } from '../scm-view-confirm-dialog'
import { beginScmHeadMove, scmLandedWithWarning } from '../scm-view-write-outcomes'
import { useScmViewWrite } from '../use-scm-view-write'

function shortId(item: GitHistoryItem): string {
  return item.displayId ?? item.id.slice(0, 7)
}

function useCommitWrites(repo: ScmRepo) {
  const t = useTranslate()
  const write = useScmViewWrite(repo)
  const dialog = useScmViewConfirm()
  const prompt = useConfirmationDialog()
  const failed = t('sourceControl.views.commits.actionFailed', 'Commit action failed.')
  const subject = (item: GitHistoryItem): string => `${shortId(item)}  ${item.subject}`

  // Undo keeps the commit's changes staged; one the upstream may have needs a force push after.
  const undo = async (item: GitHistoryItem, unpushed: boolean): Promise<void> => {
    const pushTarget = worktreeCopyPushTarget(
      useAppStore.getState(),
      repo.worktreeId,
      repo.executionHostId
    )
    const pushed = unpushed ? null : await readUndoPushedPrompt(t, repo, pushTarget)
    if (pushed) {
      const confirmed = await dialog.confirm({
        ...pushed,
        subject: subject(item),
        confirmLabel: t('sourceControl.views.commits.undo', 'Undo Commit'),
        destructive: true
      })
      if (!confirmed) {
        return
      }
    }
    const draftStore = getWorktreeOperationStore(
      repo.worktreeId,
      repo.executionHostId,
      repo.scope?.worktree.instanceId
    )
    const done = await write.run(
      async (context) => {
        await requireScmRepoHeadMovable(t, repo)
        await undoRuntimeGitCommit(context, item.id)
      },
      t('sourceControl.views.commits.undone', 'Commit {{commit}} undone.', {
        commit: shortId(item)
      }),
      failed
    )
    if (done) {
      writeWorktreeCommitDraft(draftStore, item.message || item.subject)
    }
  }

  const pushTo = async (
    item: GitHistoryItem,
    branch: string,
    target: { remote: string; name: string }
  ): Promise<void> => {
    const remoteBranch = `${target.remote}/${target.name}`
    const confirmed = await dialog.confirm({
      title: t('sourceControl.views.inlineActions.pushToTitle', 'Push to This Commit?'),
      description: t(
        'sourceControl.views.inlineActions.pushToDescription',
        'Push up to this commit to {{remoteBranch}}. Newer commits stay local.',
        { remoteBranch }
      ),
      subject: subject(item),
      confirmLabel: t('sourceControl.views.inlineActions.push', 'Push')
    })
    if (!confirmed) {
      return
    }
    await write.run(
      async (context) => {
        const local = await listRuntimeGitBranches(context, true)
        const upstreams = local.upstreams ?? {}
        const upstream = Object.hasOwn(upstreams, branch) ? upstreams[branch] : undefined
        const now = upstreamRemoteBranch({ upstream })
        if (local.current !== branch || now?.remote !== target.remote || now.name !== target.name) {
          throw new Error(
            t(
              'sourceControl.views.inlineActions.upstreamChanged',
              'The current branch or its upstream changed. Try again.'
            )
          )
        }
        await pushRuntimeGitCommit(context, {
          commitId: item.id,
          remote: target.remote,
          remoteBranch: target.name
        })
      },
      t(
        'sourceControl.views.inlineActions.pushedToCommit',
        'Pushed through {{commit}} to {{remoteBranch}}.',
        { commit: shortId(item), remoteBranch }
      ),
      failed
    )
  }

  const reset = async (item: GitHistoryItem, mode: GitResetMode): Promise<void> => {
    if (mode === 'hard') {
      const confirmed = await dialog.confirm({
        title: t('sourceControl.views.commits.resetHardTitle', 'Reset hard to this commit?'),
        description: t(
          'sourceControl.views.commits.resetHardDescription',
          'The current branch moves to this commit and all uncommitted changes are discarded. This cannot be undone.'
        ),
        subject: subject(item),
        confirmLabel: t('sourceControl.views.commits.resetHardConfirm', 'Reset Hard'),
        destructive: true
      })
      if (!confirmed) {
        return
      }
    }
    await write.run(
      async (context) => {
        await requireScmRepoHeadMovable(t, repo)
        await resetRuntimeGit(context, item.id, mode)
      },
      t('sourceControl.views.commits.resetDone', 'Reset to {{commit}}.', { commit: shortId(item) }),
      failed
    )
  }

  const integrate = (item: GitHistoryItem, action: 'cherry-pick' | 'revert'): Promise<boolean> =>
    write.run(
      async (context) => {
        const settle = await beginScmHeadMove(t, repo)
        const run = action === 'cherry-pick' ? cherryPickRuntimeGit : revertRuntimeGit
        return settle(await scmLandedWithWarning(() => run(context, item.id)), action)
      },
      action === 'cherry-pick'
        ? t('sourceControl.views.commits.cherryPicked', 'Cherry-picked {{commit}}.', {
            commit: shortId(item)
          })
        : t('sourceControl.views.commits.reverted', 'Reverted {{commit}}.', {
            commit: shortId(item)
          }),
      failed
    )

  const createBranch = async (item: GitHistoryItem): Promise<void> => {
    const values = await askRepositoryFields(prompt, {
      title: t('sourceControl.views.commits.createBranchTitle', 'Create Branch at {{commit}}', {
        commit: shortId(item)
      }),
      confirmLabel: t('sourceControl.views.commits.create', 'Create'),
      inputs: [{ id: 'name', label: t('sourceControl.views.commits.branchName', 'Branch name') }]
    })
    const name = values?.name.trim() ?? ''
    if (!values || !name) {
      return
    }
    if (!isBranchNameValid(name)) {
      toast.error(t('sourceControl.views.commits.invalidBranchName', 'Invalid branch name.'))
      return
    }
    await write.run(
      async (context) => {
        await createRuntimeGitBranch(context, name, item.id)
      },
      t('sourceControl.views.commits.branchCreated', 'Branch {{name}} created at {{commit}}.', {
        name,
        commit: shortId(item)
      }),
      failed
    )
  }

  const createTag = async (item: GitHistoryItem): Promise<void> => {
    const values = await askRepositoryFields(prompt, {
      title: t('sourceControl.views.commits.createTagTitle', 'Create Tag at {{commit}}', {
        commit: shortId(item)
      }),
      confirmLabel: t('sourceControl.views.commits.create', 'Create'),
      inputs: [
        { id: 'name', label: t('sourceControl.views.commits.tagName', 'Tag name') },
        { id: 'message', label: t('sourceControl.views.commits.tagMessage', 'Message (optional)') }
      ]
    })
    const name = values?.name.trim() ?? ''
    if (!values || !name) {
      return
    }
    if (!isSafeGitTagName(name)) {
      toast.error(t('sourceControl.views.commits.invalidTagName', 'Invalid tag name.'))
      return
    }
    const message = values.message.trim()
    await write.run(
      (context) => createRuntimeGitTag(context, name, message || undefined, item.id),
      t('sourceControl.views.commits.tagCreated', 'Tag {{name}} created at {{commit}}.', {
        name,
        commit: shortId(item)
      }),
      failed
    )
  }

  return {
    busy: write.busy,
    dialog: dialog.dialog(write.busy || write.blocked !== null),
    undo,
    pushTo,
    reset,
    cherryPick: (item: GitHistoryItem) => void integrate(item, 'cherry-pick'),
    revert: (item: GitHistoryItem) => void integrate(item, 'revert'),
    createBranch,
    createTag
  }
}

export type CommitWriteActions = Omit<ReturnType<typeof useCommitWrites>, 'dialog'>

const CommitWriteActionsContext = createContext<CommitWriteActions | null>(null)

/** Commit-row writes for one repository's views (undo, reset, cherry-pick, revert, branch/tag here). */
export function CommitWriteActionsProvider({
  repo,
  children
}: {
  repo: ScmRepo
  children: React.ReactNode
}): React.JSX.Element {
  const { dialog, ...actions } = useCommitWrites(repo)
  return (
    <CommitWriteActionsContext.Provider value={actions}>
      {children}
      {dialog}
    </CommitWriteActionsContext.Provider>
  )
}

/** Null outside a repository's views scope (rows there offer no writes). */
export function useCommitWriteActions(): CommitWriteActions | null {
  return useContext(CommitWriteActionsContext)
}
