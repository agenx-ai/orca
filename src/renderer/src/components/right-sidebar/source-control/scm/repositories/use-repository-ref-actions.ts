import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { listRuntimeGitBranches } from '@/runtime/source-control/git/runtime-git-branch-client'
import {
  deleteRuntimeGitBranch,
  mergeRuntimeGitRef,
  rebaseRuntimeGitOntoRef
} from '@/runtime/source-control/git/runtime-git-ref-actions-client'
import {
  listRuntimeGitRemotes,
  removeRuntimeGitRemote
} from '@/runtime/source-control/git/runtime-git-remote-client'
import {
  applyRuntimeGitStash,
  dropRuntimeGitStash,
  listRuntimeGitStashes
} from '@/runtime/source-control/git/runtime-git-stash-client'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import {
  deleteRuntimeGitTag,
  listRuntimeGitTags
} from '@/runtime/source-control/git/runtime-git-tag-client'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmRepoGitContext } from '../views/scm-view-repo-git'
import { beginScmHeadMove, scmViewErrorMessage } from '../views/scm-view-write-outcomes'
import { isBranchNotMergedError } from '../views/scm-view-write-rules'
import { askRepositoryChoice, type RepositoryChoice } from './repository-choice-prompt'
import { stashKeptWarning, type WriteOutcome } from './repository-action-prompts'

type RepositoryWrite = (
  work: (context: RuntimeGitContext) => Promise<WriteOutcome>,
  reportsOwnErrors?: boolean
) => Promise<void>

/**
 * The Repositories "…" picks VS Code offers (Merge/Rebase/Delete Branch, Remove Remote, Delete Tag,
 * Apply/Pop/Drop Stash): the list is read when chosen, then one entry is picked in a dialog.
 */
export function useRepositoryRefActions(repo: ScmRepo, write: RepositoryWrite) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const failed = t('sourceControl.repositories.actionFailed', 'Repository action failed.')

  // A user act, so the read may start a stopped WSL distro. Reads the list, then asks; a failed read or an empty list says so instead of opening a prompt.
  const pick = async (
    read: (context: RuntimeGitContext) => Promise<RepositoryChoice[]>,
    empty: string,
    prompt: Omit<Parameters<typeof askRepositoryChoice>[1], 'options'>
  ): Promise<string | null> => {
    if (!repo.target) {
      return null
    }
    const options = await read(scmRepoGitContext(repo)).catch((error: unknown) => {
      toast.error(scmViewErrorMessage(error, failed))
      return null
    })
    if (options && options.length === 0) {
      toast.info(empty)
    }
    return options && options.length > 0
      ? askRepositoryChoice(confirm, { ...prompt, options })
      : null
  }

  const integrate = async (operation: 'merge' | 'rebase'): Promise<void> => {
    const ref = await pick(
      async (context) => {
        // In order: only the branch read may start a stopped WSL distro.
        const local = await listRuntimeGitBranches(context, true)
        const remote = await getRuntimeGitRefs(context, 'refs/remotes/')
        return [
          ...local.branches
            .filter((name) => name !== local.current)
            .map((name) => ({ value: `refs/heads/${name}`, label: name })),
          ...remote
            .filter((ref) => ref.category === 'remote branches')
            .map((ref) => ({ value: ref.id, label: ref.name }))
        ]
      },
      t('sourceControl.repositories.noOtherBranches', 'There are no other branches.'),
      operation === 'merge'
        ? {
            title: t('sourceControl.repositories.mergeBranch', 'Merge Branch…'),
            label: t(
              'sourceControl.repositories.mergeFrom',
              'Branch to merge into the current branch'
            ),
            confirmLabel: t('sourceControl.repositories.mergeConfirm', 'Merge')
          }
        : {
            title: t('sourceControl.repositories.rebaseBranch', 'Rebase Branch…'),
            label: t(
              'sourceControl.repositories.rebaseOnto',
              'Branch to rebase the current branch onto'
            ),
            confirmLabel: t('sourceControl.repositories.rebaseConfirm', 'Rebase')
          }
    )
    if (ref) {
      const branch = ref.replace(/^refs\/(heads|remotes)\//, '')
      await write(async (context) => {
        const settle = await beginScmHeadMove(t, repo)
        const run = operation === 'merge' ? mergeRuntimeGitRef : rebaseRuntimeGitOntoRef
        const outcome = settle(await run(context, ref))
        return outcome
          ? { message: null, warning: outcome.warning }
          : {
              message:
                operation === 'merge'
                  ? t('sourceControl.repositories.merged', 'Merged {{branch}}.', { branch })
                  : t('sourceControl.repositories.rebased', 'Rebased onto {{branch}}.', { branch })
            }
      })
    }
  }

  const deleteBranch = async (): Promise<void> => {
    const name = await pick(
      async (context) => {
        const local = await listRuntimeGitBranches(context, true)
        return local.branches
          .filter((branch) => branch !== local.current)
          .map((branch) => ({ value: branch, label: branch }))
      },
      t('sourceControl.repositories.noOtherBranches', 'There are no other branches.'),
      {
        title: t('sourceControl.repositories.deleteBranch', 'Delete Branch…'),
        description: t(
          'sourceControl.repositories.deleteBranchDescription',
          'The branch will be deleted locally. Its remote branch is kept.'
        ),
        label: t('sourceControl.repositories.branchName', 'Branch name'),
        confirmLabel: t('sourceControl.repositories.deleteBranchConfirm', 'Delete Branch'),
        destructive: true
      }
    )
    if (!name) {
      return
    }
    const deleted = t('sourceControl.repositories.branchDeleted', 'Branch {{branch}} deleted.', {
      branch: name
    })
    let unmerged = false
    await write(async (context) =>
      deleteRuntimeGitBranch(context, name).then(
        () => ({ message: deleted }),
        (error: unknown) => {
          if (error instanceof Error && isBranchNotMergedError(error.message)) {
            unmerged = true
            return { message: null }
          }
          throw error
        }
      )
    )
    const force =
      unmerged &&
      (await confirm({
        title: t('sourceControl.repositories.forceDeleteTitle', 'Delete an unmerged branch?'),
        description: t(
          'sourceControl.repositories.forceDeleteDescription',
          '{{branch}} has commits that are not merged into any other branch. Deleting it loses them. This cannot be undone.',
          { branch: name }
        ),
        confirmLabel: t('sourceControl.repositories.forceDeleteConfirm', 'Force Delete'),
        confirmVariant: 'destructive'
      }))
    if (force) {
      await write(async (context) => {
        await deleteRuntimeGitBranch(context, name, { force: true })
        return { message: deleted }
      })
    }
  }

  const removeRemote = async (): Promise<void> => {
    const name = await pick(
      async (context) =>
        (await listRuntimeGitRemotes(context, true)).map((remote) => ({
          value: remote.name,
          label: remote.name
        })),
      t('sourceControl.repositories.noRemotes', 'There are no remotes.'),
      {
        title: t('sourceControl.repositories.removeRemote', 'Remove Remote…'),
        description: t(
          'sourceControl.repositories.removeRemoteDescription',
          'The remote and its remote-tracking branches are removed from this repository.'
        ),
        label: t('sourceControl.repositories.remoteName', 'Remote name'),
        confirmLabel: t('sourceControl.repositories.removeRemoteConfirm', 'Remove Remote'),
        destructive: true
      }
    )
    if (name) {
      await write(async (context) => {
        await removeRuntimeGitRemote(context, name)
        return {
          message: t('sourceControl.repositories.remoteRemoved', 'Remote {{name}} removed.', {
            name
          })
        }
      })
    }
  }

  const deleteTag = async (): Promise<void> => {
    const name = await pick(
      async (context) =>
        (await listRuntimeGitTags(context, true)).map((tag) => ({
          value: tag.name,
          label: tag.name
        })),
      t('sourceControl.repositories.noTags', 'There are no tags.'),
      {
        title: t('sourceControl.repositories.deleteTag', 'Delete Tag…'),
        description: t(
          'sourceControl.repositories.deleteTagDescription',
          'The tag will be deleted locally. This cannot be undone.'
        ),
        label: t('sourceControl.repositories.tagName', 'Tag name'),
        confirmLabel: t('sourceControl.repositories.deleteTagConfirm', 'Delete Tag'),
        destructive: true
      }
    )
    if (name) {
      await write(async (context) => {
        await deleteRuntimeGitTag(context, name)
        return {
          message: t('sourceControl.repositories.tagDeleted', 'Tag {{name}} deleted.', { name })
        }
      })
    }
  }

  // By commit id: another writer may push a stash between the read and the write.
  const pickStash = async (kind: 'apply' | 'pop' | 'drop'): Promise<void> => {
    const prompts = {
      apply: [
        t('sourceControl.repositories.applyStash', 'Apply Stash…'),
        t('sourceControl.repositories.applyConfirm', 'Apply')
      ],
      pop: [
        t('sourceControl.repositories.popStash', 'Pop Stash…'),
        t('sourceControl.repositories.popConfirm', 'Pop')
      ],
      drop: [
        t('sourceControl.repositories.dropStash', 'Drop Stash…'),
        t('sourceControl.repositories.dropConfirm', 'Drop Stash')
      ]
    } as const
    const [title, confirmLabel] = prompts[kind]
    let entries: Awaited<ReturnType<typeof listRuntimeGitStashes>> = []
    const commit = await pick(
      async (context) => {
        entries = await listRuntimeGitStashes(context, true)
        return entries.map((entry) => ({
          value: entry.commit,
          label: `${entry.selector}: ${entry.message}`
        }))
      },
      t('sourceControl.repositories.noStashes', 'There are no stashes.'),
      {
        title,
        ...(kind === 'drop'
          ? {
              description: t(
                'sourceControl.repositories.dropStashDescription',
                'The stash will be deleted. This cannot be undone.'
              )
            }
          : {}),
        label: t('sourceControl.repositories.stashLabel', 'Stash'),
        confirmLabel,
        destructive: kind === 'drop'
      }
    )
    const entry = entries.find((candidate) => candidate.commit === commit)
    if (!entry) {
      return
    }
    await write(async (context) => {
      if (kind === 'drop') {
        await dropRuntimeGitStash(context, entry.index, entry.commit)
        return { message: t('sourceControl.repositories.stashDropped', 'Stash dropped.') }
      }
      const { stashKept } = await applyRuntimeGitStash(
        context,
        entry.index,
        kind === 'pop',
        entry.commit
      )
      return {
        message:
          kind === 'pop'
            ? t('sourceControl.repositories.stashPopped', 'Stash popped.')
            : t('sourceControl.repositories.stashApplied', 'Stash applied.'),
        ...(stashKept ? { warning: stashKeptWarning(t) } : {})
      }
    })
  }

  return {
    mergeBranch: () => integrate('merge'),
    rebaseBranch: () => integrate('rebase'),
    deleteBranch,
    removeRemote,
    deleteTag,
    pickStash
  }
}

export type RepositoryRefActions = ReturnType<typeof useRepositoryRefActions>
