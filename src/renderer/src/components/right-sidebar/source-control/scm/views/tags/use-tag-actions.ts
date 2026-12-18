import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import {
  deleteRuntimeGitRemoteRef,
  pushRuntimeGitRef
} from '@/runtime/source-control/git/runtime-git-remote-client'
import {
  createRuntimeGitTag,
  deleteRuntimeGitTag
} from '@/runtime/source-control/git/runtime-git-tag-client'
import type { GitTagEntry } from '../../../../../../../../shared/git/tags/git-tag'
import { requireScmRepoSwitchable } from '../../repos/scm-repo-switch-blocker'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmViewConfirm } from '../scm-view-confirm-dialog'
import { pickScmPushRemote, scmViewErrorMessage } from '../scm-view-write-outcomes'
import { useScmViewWrite } from '../use-scm-view-write'

const CHECKOUT_TIMEOUT_MS = 30_000

/**
 * Detached checkout of `commit`; resolves the warning when HEAD moved but a hook or follow-up step
 * failed, which is not a failed switch.
 */
async function checkoutDetached(
  context: RuntimeGitContext,
  worktreeId: string,
  commit: string
): Promise<string | null> {
  try {
    await callRuntimeRpc(
      context.target,
      'git.checkout',
      { worktree: toRuntimeWorktreeSelector(worktreeId), branch: commit, detached: true },
      { timeoutMs: CHECKOUT_TIMEOUT_MS }
    )
    return null
  } catch (error) {
    const data = error instanceof RuntimeRpcCallError ? error.response.error.data : undefined
    if (
      error instanceof RuntimeRpcCallError &&
      data !== null &&
      typeof data === 'object' &&
      'outcome' in data &&
      data.outcome === 'landed-with-warning'
    ) {
      return error.message
    }
    throw error
  }
}

/** Tag writes for one repository: Switch (detached checkout of the tagged commit), Push, Delete, Create. */
export function useTagActions(repo: ScmRepo) {
  const t = useTranslate()
  const write = useScmViewWrite(repo)
  const pushDialog = useScmViewConfirm()
  const [pendingDelete, setPendingDelete] = useState<GitTagEntry | null>(null)
  const failed = t('sourceControl.views.tags.actionFailed', 'Tag action failed.')

  /** Why Switch is off for this tag beyond the write gate: older hosts do not report its commit. */
  const switchBlocked = (tag: GitTagEntry): string | null =>
    write.blocked ??
    (tag.target
      ? null
      : tag.target === undefined
        ? t('sourceControl.views.tags.switchUpgrade', 'Update Orca on the host to switch to tags.')
        : t('sourceControl.views.tags.notACommit', 'This tag does not point at a commit.'))

  const switchTo = (tag: GitTagEntry): void => {
    const commit = tag.target
    if (!commit) {
      return
    }
    void write.run(
      async (context) => {
        // The branch picker's checks, on status read now: the row rendered earlier.
        await requireScmRepoSwitchable(t, repo, false)
        const warning = await checkoutDetached(context, repo.worktreeId, commit)
        return warning === null ? undefined : { warning }
      },
      t('sourceControl.views.tags.switched', 'Switched to {{name}}.', { name: tag.name }),
      failed
    )
  }

  const remove = (tag: GitTagEntry): void => {
    setPendingDelete(null)
    void write.run(
      (context) => deleteRuntimeGitTag(context, tag.name),
      t('sourceControl.views.tags.deleted', 'Tag {{name}} deleted.', { name: tag.name }),
      failed
    )
  }

  // Asks for the remote only when there is no origin and more than one remote.
  const push = (tag: GitTagEntry): void => {
    void pickScmPushRemote(repo, (remotes) =>
      pushDialog.choose({
        title: t('sourceControl.views.tags.pushTitle', 'Push Tag'),
        description: t(
          'sourceControl.views.tags.pushDescription',
          'Choose the remote to push this tag to.'
        ),
        subject: tag.name,
        confirmLabel: t('sourceControl.views.tags.pushConfirm', 'Push'),
        choice: { label: t('sourceControl.views.remoteLabel', 'Remote'), options: remotes }
      })
    ).then(
      (remote) => {
        if (remote) {
          void write.run(
            (context) => pushRuntimeGitRef(context, remote, { kind: 'tag', name: tag.name }),
            t('sourceControl.views.tags.pushed', 'Pushed tag {{name}} to {{remote}}.', {
              name: tag.name,
              remote
            }),
            failed
          )
        }
      },
      (error: unknown) => toast.error(scmViewErrorMessage(error, failed))
    )
  }

  // The remote comes as for Push; when the user picks it, that destructive dialog is the confirmation.
  const removeRemoteNow = async (tag: GitTagEntry): Promise<void> => {
    const title = t('sourceControl.views.tags.deleteRemoteTitle', 'Delete this remote tag?')
    const confirmLabel = t('sourceControl.views.tags.deleteRemoteConfirm', 'Delete Remote Tag')
    let picked = false
    const remote = await pickScmPushRemote(repo, (remotes) => {
      picked = true
      return pushDialog.choose({
        title,
        description: t(
          'sourceControl.views.tags.deleteRemoteChooseDescription',
          'Choose the remote to delete this tag from. The local tag is kept. This cannot be undone.'
        ),
        subject: tag.name,
        confirmLabel,
        destructive: true,
        choice: { label: t('sourceControl.views.remoteLabel', 'Remote'), options: remotes }
      })
    })
    if (!remote) {
      return
    }
    const confirmed =
      picked ||
      (await pushDialog.confirm({
        title,
        description: t(
          'sourceControl.views.tags.deleteRemoteDescription',
          'The tag will be deleted on {{remote}} for everyone using it. The local tag is kept. This cannot be undone.',
          { remote }
        ),
        subject: tag.name,
        confirmLabel,
        destructive: true
      }))
    if (confirmed) {
      await write.run(
        (context) => deleteRuntimeGitRemoteRef(context, remote, { kind: 'tag', name: tag.name }),
        t('sourceControl.views.tags.remoteDeleted', 'Deleted tag {{name}} on {{remote}}.', {
          name: tag.name,
          remote
        }),
        failed
      )
    }
  }

  const removeRemote = (tag: GitTagEntry): void => {
    void removeRemoteNow(tag).catch((error: unknown) =>
      toast.error(scmViewErrorMessage(error, failed))
    )
  }

  const create = (name: string, message: string): Promise<boolean> =>
    write.run(
      (context) => createRuntimeGitTag(context, name, message || undefined),
      t('sourceControl.views.tags.created', 'Tag {{name}} created.', { name }),
      failed
    )

  return {
    busy: write.busy,
    blocked: write.blocked,
    switchBlocked,
    switchTo,
    push,
    pushDialog: pushDialog.dialog(write.busy || write.blocked !== null),
    pendingDelete,
    requestDelete: setPendingDelete,
    cancelDelete: () => setPendingDelete(null),
    remove,
    removeRemote,
    create
  }
}

export type TagActions = ReturnType<typeof useTagActions>
