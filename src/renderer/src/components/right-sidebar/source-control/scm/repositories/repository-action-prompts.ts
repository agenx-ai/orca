import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type { GitConflictOperation } from '../../../../../../../shared/git/status/git-status-types'
import type { GitPushTarget } from '../../../../../../../shared/worktree/types'
import { getRuntimeGitUpstreamStatus } from '@/runtime/source-control/git/runtime-git-sync-client'
import type { ScmRepo } from '../repos/scm-repo-types'
import type {
  ConfirmationDialogContextValue,
  ConfirmationDialogField,
  ConfirmationDialogOptions
} from '@/components/dismiss/confirmation/confirmation-dialog-context'

/** Text inputs in the shared confirmation dialog; null when cancelled. Every input id is present. */
export async function askRepositoryFields(
  confirm: ConfirmationDialogContextValue,
  args: { title: string; confirmLabel: string; inputs: ConfirmationDialogField[] }
): Promise<Record<string, string> | null> {
  const captured: { values: Record<string, string> | null } = { values: null }
  const confirmed = await confirm({
    title: args.title,
    confirmLabel: args.confirmLabel,
    fields: {
      inputs: args.inputs,
      onConfirmed: (entered) => {
        captured.values = entered
      }
    }
  })
  const entered = captured.values
  if (!confirmed || !entered) {
    return null
  }
  return Object.fromEntries(args.inputs.map((input) => [input.id, entered[input.id] ?? '']))
}

/**
 * Why Create Branch is unavailable, mirroring the branch picker: a working agent or an unread,
 * unreadable or conflicted checkout blocks it; uncommitted changes do not (they move along).
 */
export function createBranchBlocker(
  t: Translate,
  state: {
    agentWorking: boolean
    statusKnown: boolean
    readError: string | null
    operation: GitConflictOperation
  }
): string | null {
  if (state.agentWorking) {
    return t(
      'sourceControl.branchPicker.agentWorking',
      'An agent is working in this workspace. Switch branches after it finishes, or close its tab if it has stopped.'
    )
  }
  if (state.readError) {
    return t(
      'sourceControl.branchPicker.statusFailed',
      "Orca couldn't read this checkout's changes. Refresh Source Control before switching."
    )
  }
  if (!state.statusKnown) {
    return t(
      'sourceControl.branchPicker.statusUnknown',
      'Read this checkout’s changes before switching.'
    )
  }
  if (state.operation !== 'unknown') {
    return t(
      'sourceControl.branchPicker.conflict',
      'Finish or abort the {{operation}} before switching branches.',
      { operation: state.operation }
    )
  }
  return null
}

/** Copy for repository actions and their prompts and toasts. */
export function repositoryActionCopy(t: Translate) {
  return {
    actionFailed: t('sourceControl.repositories.actionFailed', 'Repository action failed.'),
    undoCommit: t('sourceControl.repositories.undoCommit', 'Undo Last Commit'),
    undoPushedTitle: t('sourceControl.repositories.undoPushedTitle', 'Undo a pushed commit?'),
    undoPushedDescription: t(
      'sourceControl.repositories.undoPushedDescription',
      'This commit may already be on the upstream branch. Undoing it keeps its changes staged; if it was pushed, pushing afterwards needs a force push.'
    ),
    abortPrompt: (operation: 'merge' | 'rebase'): ConfirmationDialogOptions =>
      operation === 'rebase'
        ? {
            title: t(
              'auto.components.right.sidebar.SourceControl.abortRebaseConfirmTitle',
              'Abort rebase?'
            ),
            description: t(
              'auto.components.right.sidebar.SourceControl.abortRebaseConfirmDescription',
              'This cancels the rebase in progress and can discard conflict resolutions made during this rebase.'
            ),
            confirmLabel: t(
              'auto.components.right.sidebar.SourceControl.425f138269',
              'Abort rebase'
            ),
            confirmVariant: 'destructive'
          }
        : {
            title: t(
              'auto.components.right.sidebar.SourceControl.abortMergeConfirmTitle',
              'Abort merge?'
            ),
            description: t(
              'auto.components.right.sidebar.SourceControl.abortMergeConfirmDescription',
              'This cancels the merge in progress and can discard conflict resolutions made during this merge.'
            ),
            confirmLabel: t(
              'auto.components.right.sidebar.SourceControl.540ca8f78c',
              'Abort merge'
            ),
            confirmVariant: 'destructive'
          },
    branchName: t('sourceControl.repositories.branchName', 'Branch name'),
    invalidBranchName: t('sourceControl.repositories.invalidBranchName', 'Invalid branch name.'),
    createBranch: t('sourceControl.repositories.createBranch', 'Create Branch…'),
    renameBranch: t('sourceControl.repositories.renameBranch', 'Rename Branch…'),
    create: t('sourceControl.repositories.create', 'Create'),
    rename: t('sourceControl.repositories.rename', 'Rename'),
    add: t('sourceControl.repositories.add', 'Add'),
    addRemote: t('sourceControl.repositories.addRemote', 'Add Remote…'),
    remoteName: t('sourceControl.repositories.remoteName', 'Remote name'),
    remoteUrl: t('sourceControl.repositories.remoteUrl', 'Remote URL'),
    remoteAdded: (name: string) =>
      t('sourceControl.repositories.remoteAdded', 'Remote {{name}} added.', { name }),
    stash: t('sourceControl.repositories.stash', 'Stash…'),
    stashIncludeUntracked: t(
      'sourceControl.repositories.stashIncludeUntracked',
      'Stash (Include Untracked)…'
    ),
    stashConfirm: t('sourceControl.repositories.stashConfirm', 'Stash'),
    stashMessage: t('sourceControl.repositories.stashMessage', 'Message (optional)'),
    stashCreated: t('sourceControl.repositories.stashCreated', 'Changes stashed.'),
    stashApplied: t('sourceControl.repositories.stashApplied', 'Stash applied.'),
    stashPopped: t('sourceControl.repositories.stashPopped', 'Stash popped.'),
    createTag: t('sourceControl.repositories.createTag', 'Create Tag…'),
    tagName: t('sourceControl.repositories.tagName', 'Tag name'),
    tagMessage: t('sourceControl.repositories.tagMessage', 'Message (optional)'),
    tagCreated: (name: string) =>
      t('sourceControl.repositories.tagCreated', 'Tag {{name}} created.', { name }),
    excluded: (repo: string) =>
      t('sourceControl.repositories.excluded', '{{repo}} excluded.', { repo }),
    pathCopied: t('sourceControl.repositories.pathCopied', 'Repository path copied.')
  }
}

export type RepositoryRemoteAction = 'pull' | 'push' | 'fetch'

export type WriteOutcome = { message: string | null }

/** Module level so the hook stays compilable: React Compiler skips functions with try/finally. */
export async function runRepositoryWrite(args: {
  work: () => Promise<WriteOutcome>
  /** Store remote actions toast their own failures. */
  reportsOwnErrors: boolean
  failed: (error: unknown) => string
  settle: () => void
}): Promise<void> {
  try {
    const { message } = await args.work()
    if (message) {
      toast.success(message)
    }
  } catch (error) {
    if (!args.reportsOwnErrors) {
      toast.error(args.failed(error))
    }
  } finally {
    args.settle()
  }
}

/** Only an upstream read for the current HEAD showing it ahead proves the commit is unpushed. */
export async function isHeadUnpushed(
  repo: Pick<ScmRepo, 'target' | 'worktreeId' | 'worktreePath' | 'connectionId'>,
  pushTarget: GitPushTarget | undefined
): Promise<boolean> {
  if (!repo.target) {
    return false
  }
  const upstream = await getRuntimeGitUpstreamStatus(
    {
      target: repo.target,
      worktreeId: repo.worktreeId,
      worktreePath: repo.worktreePath,
      ...(repo.connectionId ? { connectionId: repo.connectionId } : {})
    },
    pushTarget
  ).catch(() => null)
  return upstream !== null && upstream.hasUpstream && upstream.ahead > 0
}
