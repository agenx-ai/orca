import type { Translate } from '@/i18n/use-translate'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import type { SourceControlPanelModel } from '../../panel/use-panel-model'
import { withCommitAmendDropdownItem } from '../../panel/source-control-dropdown-items'
import { requireGitOwnerTarget } from '../../sync/worktree-git-owner-target'
import type {
  DropdownActionKind,
  DropdownEntry
} from '../../../../../../../shared/source-control/dropdown/source-control-dropdown-item-types'
import type { GitConflictOperation } from '../../../../../../../shared/git/status/git-status-types'
import type { ScmChangesPrimaryCopy, ScmChangesPrimaryInputs } from './scm-changes-primary-action'

export const SCM_COMMIT_KINDS: ReadonlySet<DropdownActionKind> = new Set([
  'commit',
  'commit_push',
  'commit_sync'
])

const OPERATION_IN_PROGRESS_KEY =
  'auto.components.right.sidebar.source.control.dropdown.items.titleOperationInProgress'
const COMPLETE_MERGE_KEY =
  'auto.components.right.sidebar.source.control.conflict.status.cards.completeMerge'

export async function readLastCommitMessage(
  model: SourceControlPanelModel
): Promise<string | null> {
  if (!model.worktreePath) {
    return null
  }
  const history = await getRuntimeGitHistory(
    {
      target: requireGitOwnerTarget(model.activeRepoTarget),
      worktreeId: model.activeWorktreeId,
      worktreePath: model.worktreePath,
      connectionId: model.activeConnectionId ?? undefined
    },
    { limit: 1 }
  )
  return history.items[0]?.message.trim() || null
}

/**
 * What the button does while a merge, rebase, cherry-pick or revert is paused; null when none is.
 * `sequencerBlockedReason`: why this host can't continue a cherry-pick or revert (an older host).
 */
export function scmChangesOperationState(
  operation: GitConflictOperation,
  {
    rebaseReady,
    busy,
    unresolvedConflicts,
    sequencerBlockedReason
  }: {
    rebaseReady: boolean
    busy: boolean
    unresolvedConflicts: number
    sequencerBlockedReason: string | null
  },
  t: Translate
): ScmChangesPrimaryInputs['operation'] {
  switch (operation) {
    case 'unknown':
      return null
    case 'rebase':
      return {
        label: t('sourceControl.changes.continue', 'Continue'),
        // The paused-operation row says why a step is not ready yet.
        title: t('sourceControl.changes.continueRebase', 'Continue the rebase'),
        disabled: !rebaseReady || busy
      }
    case 'merge':
      return {
        label: t(COMPLETE_MERGE_KEY, 'Complete merge'),
        title: t(COMPLETE_MERGE_KEY, 'Complete merge'),
        disabled: busy || unresolvedConflicts > 0
      }
    case 'cherry-pick':
    case 'revert':
      break
  }
  const label = t('sourceControl.changes.continue', 'Continue')
  return {
    label,
    title:
      sequencerBlockedReason ??
      (unresolvedConflicts > 0
        ? t(
            'auto.components.right.sidebar.SourceControl.rebaseResolveConflictsFirst',
            'Resolve conflicts first'
          )
        : label),
    disabled: busy || unresolvedConflicts > 0 || sequencerBlockedReason !== null
  }
}

export function scmChangesPrimaryCopy(t: Translate): ScmChangesPrimaryCopy {
  return {
    commit: t('auto.components.right.sidebar.source.control.dropdown.items.2b8e6595fd', 'Commit'),
    commitAmend: t('sourceControl.changes.commitAmend', 'Commit (Amend)'),
    enterMessage: t(
      'auto.components.right.sidebar.source.control.primary.action.f01f16d77f',
      'Enter a commit message to commit'
    ),
    stageAllAndCommit: t(
      'sourceControl.changes.stageAllAndCommitTitle',
      'Stage all changes and commit'
    ),
    nothingToCommit: t(
      'auto.components.right.sidebar.source.control.primary.action.nothingToCommit',
      'Nothing to commit'
    ),
    noRemote: t('sourceControl.changes.noRemote', 'No remote is configured for this repository.'),
    syncChanges: (behind, ahead) =>
      t('sourceControl.changes.syncChanges', 'Sync Changes {{behind}}↓ {{ahead}}↑', {
        behind,
        ahead
      }),
    syncTitle: t('sourceControl.changes.syncTitle', 'Pull and push commits')
  }
}

/**
 * The commit menu for the Changes pane: Continue rebase leaves (the button continues), smart
 * commit re-enables the commit items that only "nothing staged" blocked, amend holds them, Amend
 * joins when the host supports it (disabled with `amendUpgradeReason` when that names an older
 * host), and a disconnected host disables everything.
 */
export function scmChangesDropdownItems(
  items: readonly DropdownEntry[],
  state: {
    smartCommit: boolean
    smartCommitTitle: string
    hasMessage: boolean
    busy: boolean
    amendPending: boolean
    amendSupported: boolean
    amendUpgradeReason?: string | null
    amendBlocked: boolean
    writeBlockedReason: string | null
  },
  t: Translate
): DropdownEntry[] {
  const nothingStagedTitle = t(
    'auto.components.right.sidebar.source.control.primary.action.fa3bd4f40c',
    'Stage at least one file to commit'
  )
  const nothingStagedStatus = t(
    'auto.components.right.sidebar.source.control.dropdown.items.statusNothingStaged',
    'Nothing staged'
  )
  // The button is the pane's one Continue, so the menu does not repeat it.
  const adjusted = items
    .filter((entry) => entry.kind !== 'continue_rebase')
    .map((entry): DropdownEntry => {
      if (entry.kind === 'separator' || !SCM_COMMIT_KINDS.has(entry.kind)) {
        return entry
      }
      if (state.amendPending) {
        return {
          ...entry,
          disabled: true,
          status: undefined,
          title: t(
            'sourceControl.changes.amendingTitle',
            'Amending the last commit; use Commit (Amend)'
          )
        }
      }
      if (
        state.smartCommit &&
        !state.busy &&
        entry.title === nothingStagedTitle &&
        entry.status === nothingStagedStatus
      ) {
        return state.hasMessage
          ? { ...entry, disabled: false, title: state.smartCommitTitle, status: undefined }
          : { ...entry, title: state.smartCommitTitle }
      }
      return entry
    })
  const withAmend =
    state.amendSupported || state.amendUpgradeReason
      ? withCommitAmendDropdownItem(adjusted, {
          label: t('sourceControl.changes.amend', 'Amend'),
          title:
            state.amendUpgradeReason ??
            (state.amendBlocked
              ? t(OPERATION_IN_PROGRESS_KEY, 'Operation in progress…')
              : t(
                  'sourceControl.changes.amendTitle',
                  'Replace the last commit with the staged changes'
                )),
          disabled: Boolean(state.amendUpgradeReason) || state.amendBlocked || state.amendPending
        })
      : adjusted
  const reason = state.writeBlockedReason
  return reason
    ? withAmend.map((entry) =>
        entry.kind === 'separator'
          ? entry
          : { ...entry, disabled: true, title: reason, status: undefined }
      )
    : withAmend
}
