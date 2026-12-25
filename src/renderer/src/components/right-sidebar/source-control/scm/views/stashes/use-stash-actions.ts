import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  applyRuntimeGitStash,
  createRuntimeGitStash,
  dropRuntimeGitStash,
  dropRuntimeGitStashes,
  listRuntimeGitStashes
} from '@/runtime/source-control/git/runtime-git-stash-client'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { stashKeptWarning } from '../../repositories/repository-action-prompts'
import { useScmViewConfirm } from '../scm-view-confirm-dialog'
import { scmRepoGitContext } from '../scm-view-repo-git'
import { scmViewErrorMessage } from '../scm-view-write-outcomes'
import { useScmViewWrite } from '../use-scm-view-write'

/** Stash writes for one repository; entries are named by commit so a shifted list cannot misfire. */
export function useStashActions(repo: ScmRepo) {
  const t = useTranslate()
  const write = useScmViewWrite(repo)
  const confirm = useScmViewConfirm()
  const [pendingDrop, setPendingDrop] = useState<GitStashEntry | null>(null)
  const failed = t('sourceControl.views.stashes.actionFailed', 'Stash action failed.')

  const apply = (entry: GitStashEntry, pop: boolean): void => {
    void write.run(
      async (context) => {
        const { stashKept } = await applyRuntimeGitStash(context, entry.index, pop, entry.commit)
        return stashKept ? { warning: stashKeptWarning(t) } : undefined
      },
      pop
        ? t('sourceControl.views.stashes.popped', 'Stash popped.')
        : t('sourceControl.views.stashes.applied', 'Stash applied.'),
      failed
    )
  }

  const drop = (entry: GitStashEntry): void => {
    setPendingDrop(null)
    void write.run(
      (context) => dropRuntimeGitStash(context, entry.index, entry.commit),
      t('sourceControl.views.stashes.dropped', 'Stash dropped.'),
      failed
    )
  }

  const create = (message: string, includeUntracked: boolean): Promise<boolean> =>
    write.run(
      (context) => createRuntimeGitStash(context, { message, includeUntracked }),
      t('sourceControl.views.stashes.created', 'Changes stashed.'),
      failed
    )

  const createStaged = (message: string): Promise<boolean> =>
    write.run(
      (context) =>
        createRuntimeGitStash(context, { ...(message ? { message } : {}), staged: true }),
      t('sourceControl.views.stashes.stagedCreated', 'Staged changes stashed.'),
      failed
    )

  // The entries listed now are the ones confirmed and dropped; a stash pushed meanwhile is kept.
  const dropAllNow = async (): Promise<void> => {
    const entries = await listRuntimeGitStashes(scmRepoGitContext(repo), true)
    if (entries.length === 0) {
      toast.info(t('sourceControl.views.stashes.empty', 'No stashes'))
      return
    }
    const count = entries.length
    const confirmed = await confirm.confirm({
      title: t('sourceControl.views.stashes.dropAllTitle', 'Drop all stashes?'),
      description: t(
        'sourceControl.views.stashes.dropAllDescription',
        'All {{count}} stashes will be deleted. This cannot be undone.',
        { count, defaultValue_one: '{{count}} stash will be deleted. This cannot be undone.' }
      ),
      subject: repo.name,
      confirmLabel: t('sourceControl.views.stashes.dropAllConfirm', 'Drop All'),
      destructive: true
    })
    if (!confirmed) {
      return
    }
    await write.run(
      async (context) => {
        const { dropped } = await dropRuntimeGitStashes(
          context,
          entries.map((entry) => entry.commit)
        )
        return dropped === count
          ? undefined
          : {
              warning: t(
                'sourceControl.views.stashes.droppedSome',
                'Dropped {{dropped}} of {{total}} stashes; the others were already gone.',
                { dropped, total: count }
              )
            }
      },
      t('sourceControl.views.stashes.droppedAll', 'Dropped {{count}} stashes.', {
        count,
        defaultValue_one: 'Dropped {{count}} stash.'
      }),
      failed
    )
  }

  const dropAll = (): void => {
    void dropAllNow().catch((error: unknown) => toast.error(scmViewErrorMessage(error, failed)))
  }

  return {
    busy: write.busy,
    blocked: write.blocked,
    dialog: confirm.dialog(write.busy || write.blocked !== null),
    apply,
    pendingDrop,
    requestDrop: setPendingDrop,
    cancelDrop: () => setPendingDrop(null),
    drop,
    create,
    createStaged,
    dropAll
  }
}

export type StashActions = ReturnType<typeof useStashActions>
