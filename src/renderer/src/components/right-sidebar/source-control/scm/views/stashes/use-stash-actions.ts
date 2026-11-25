import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  applyRuntimeGitStash,
  createRuntimeGitStash,
  dropRuntimeGitStash
} from '@/runtime/source-control/git/runtime-git-stash-client'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { stashKeptWarning } from '../../repositories/repository-action-prompts'
import { useScmViewWrite } from '../use-scm-view-write'

/** Stash writes for one repository; entries are named by commit so a shifted list cannot misfire. */
export function useStashActions(repo: ScmRepo) {
  const t = useTranslate()
  const write = useScmViewWrite(repo)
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

  return {
    busy: write.busy,
    blocked: write.blocked,
    apply,
    pendingDrop,
    requestDrop: setPendingDrop,
    cancelDrop: () => setPendingDrop(null),
    drop,
    create
  }
}

export type StashActions = ReturnType<typeof useStashActions>
