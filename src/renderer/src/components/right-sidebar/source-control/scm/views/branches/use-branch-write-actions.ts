import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import {
  deleteRuntimeGitBranch,
  mergeRuntimeGitRef,
  rebaseRuntimeGitOntoRef,
  renameRuntimeGitBranch
} from '@/runtime/source-control/git/runtime-git-ref-actions-client'
import { fastForwardRuntimeGitBranch } from '@/runtime/source-control/git/runtime-git-remote-client'
import { isBranchNameValid } from '../../../../../../../../shared/git/branch-switch-target'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import { askRepositoryFields } from '../../repositories/repository-action-prompts'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmViewConfirm } from '../scm-view-confirm-dialog'
import { beginScmHeadMove, scmViewErrorMessage } from '../scm-view-write-outcomes'
import { isBranchNotMergedError, upstreamRemoteBranch } from '../scm-view-write-rules'
import { useScmViewWrite } from '../use-scm-view-write'
import { deleteRemoteBranch } from '../remotes/remote-branch-delete'
import { pushScmBranch } from './scm-branch-push'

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

  const push = (branch: GitHistoryItemRef): void => {
    void pushScmBranch(t, repo, branch, write, dialog.choose, failed).catch((error: unknown) =>
      toast.error(scmViewErrorMessage(error, failed))
    )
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
    fetchBranch: (remote: string, remoteBranch: string, branch?: string) =>
      void write.run(
        (context) => fastForwardRuntimeGitBranch(context, { remote, remoteBranch, branch }),
        branch === undefined
          ? t('sourceControl.views.remotes.fetched', 'Fetched {{name}}.', {
              name: `${remote}/${remoteBranch}`
            })
          : t('sourceControl.views.inlineActions.pulledBranch', 'Pulled {{branch}}.', { branch }),
        failed
      ),
    rename: (branch: GitHistoryItemRef) => void rename(branch),
    remove: (branch: GitHistoryItemRef) => void remove(branch),
    removeRemote
  }
}
