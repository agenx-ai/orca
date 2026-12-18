// Primary and dropdown actions have independent priority ladders.

import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type {
  DropdownActionInputs,
  DropdownActionKind,
  DropdownEntry,
  DropdownItem
} from '../../../../../../shared/source-control/dropdown/source-control-dropdown-item-types'
import { deriveDropdownActionContext } from '../../../../../../shared/source-control/dropdown/source-control-dropdown-action-context'
import { buildCommitDropdownItems } from '../../../../../../shared/source-control/dropdown/source-control-dropdown-commit-items'
import { localizedCommitCopy } from './source-control-dropdown-commit-localized-copy'
import { buildRemoteDropdownItems } from '../../../../../../shared/source-control/dropdown/source-control-dropdown-remote-items'
import { localizedRemoteCopy } from './source-control-dropdown-remote-localized-copy'
import { buildHostedReviewDropdownItems } from '../review/source-control-dropdown-review-items'
import { localizedDivergedTwinsNextStep } from '../review/source-control-primary-action'

function abortConflictItem(
  operation: 'merge' | 'rebase',
  globalBusy: boolean,
  t: Translate
): DropdownItem {
  const isRebase = operation === 'rebase'
  return {
    kind: isRebase ? 'abort_rebase' : 'abort_merge',
    label: isRebase
      ? t('auto.components.right.sidebar.SourceControl.425f138269', 'Abort rebase')
      : t('auto.components.right.sidebar.SourceControl.540ca8f78c', 'Abort merge'),
    title: isRebase
      ? t(
          'auto.components.right.sidebar.source.control.dropdown.items.titleAbortRebaseInProgress',
          'Abort the rebase in progress'
        )
      : t(
          'auto.components.right.sidebar.source.control.dropdown.items.titleAbortMergeInProgress',
          'Abort the merge in progress'
        ),
    disabled: globalBusy,
    variant: 'destructive'
  }
}

// Map the primary face to its row so the menu never repeats the button.
function primaryDropdownKind(
  primaryKind: DropdownActionInputs['primaryActionKind'],
  primaryRequiresForceWithLease: boolean
): DropdownActionKind | null {
  switch (primaryKind) {
    case 'push':
      return primaryRequiresForceWithLease ? 'force_push' : 'push'
    case 'create_pr_intent':
      return 'push_create_pr'
    case 'commit':
    case 'pull':
    case 'sync':
    case 'publish':
    case 'create_pr':
      return primaryKind
    // Stage All has no menu row; no primary means nothing to hide.
    case 'stage':
    case undefined:
      return null
  }
}

// Force Push and Fetch are deliberate escape hatches, so an idle state does not hide them.
const ALWAYS_LISTED_WHEN_ENABLED = new Set<DropdownActionKind>(['force_push', 'fetch'])

// After an Orca rebase: pulling merges the old copies back and a plain push is rejected.
const HIDDEN_AFTER_ORCA_REBASE = new Set<DropdownActionKind>([
  'pull',
  'sync',
  'fast_forward',
  'push',
  // Commit & Sync pulls after committing, so it would bring the old copies back too.
  'commit_sync'
])

/** List only actions that can run right now, minus the primary; Fetch always stays as the refresh path. */
export function resolveDropdownItems(
  inputs: DropdownActionInputs,
  t: Translate = translate
): DropdownEntry[] {
  const ctx = deriveDropdownActionContext(inputs)
  const { commit, commitPush, commitSync } = buildCommitDropdownItems(ctx, localizedCommitCopy(t))
  const { push, forcePush, pull, fastForward, sync, rebase, fetch, publish } =
    buildRemoteDropdownItems(ctx, localizedRemoteCopy(t))
  const { createPR, pushCreatePR } = buildHostedReviewDropdownItems(ctx, t)
  const { conflictOperation, isPullRequestOperationActive, globalBusy } = ctx
  const hiddenPrimaryKind = primaryDropdownKind(
    inputs.primaryActionKind,
    inputs.primaryRequiresForceWithLease === true
  )
  // Whitespace twins: Sync would stop, so it (and Commit & Sync with changes) stays visible but disabled.
  const pullFirst = inputs.divergedTwinsNextStep === 'pull' && !globalBusy
  const pullFirstRow = (item: DropdownItem): DropdownItem => ({
    ...item,
    disabled: true,
    status: t(
      'auto.components.right.sidebar.source.control.dropdown.items.statusPullFirst',
      'Pull first'
    ),
    title: localizedDivergedTwinsNextStep('pull', ctx.upstreamStatus?.upstreamName),
    statusTone: undefined,
    idle: undefined
  })
  const pullFirstRows = new Set<DropdownActionKind>(
    pullFirst ? ['sync', ...(ctx.hasDirtyLocalChanges ? (['commit_sync'] as const) : [])] : []
  )
  const lockedFetch: DropdownItem = isPullRequestOperationActive
    ? {
        ...fetch,
        title: t(
          'auto.components.right.sidebar.source.control.dropdown.items.7aad2c0240',
          'Hosted review operation in progress…'
        ),
        disabled: true
      }
    : fetch

  if (conflictOperation === 'rebase') {
    // Push, Sync and Force Push during a paused rebase would publish a half-applied branch.
    // (The commit area, and so this menu, is hidden on main while a rebase is paused.)
    const rebaseEntries: DropdownItem[] = globalBusy
      ? []
      : [abortConflictItem('rebase', globalBusy, t)]
    // Continue only once this stop has been read and Git can continue it.
    if (inputs.rebaseContinueReady && !inputs.hasUnresolvedConflicts && !globalBusy) {
      rebaseEntries.push({
        kind: 'continue_rebase',
        label: t(
          'auto.components.right.sidebar.source.control.dropdown.items.continueRebase',
          'Continue rebase'
        ),
        title: t(
          'auto.components.right.sidebar.source.control.dropdown.items.titleContinueRebase',
          'Continue the paused rebase'
        ),
        disabled: false
      })
    }
    return [...rebaseEntries, { kind: 'separator', id: 'before-fetch' }, lockedFetch]
  }

  // Every action that can run stays reachable: disabled and idle rows, the primary's own row, and
  // (after Orca's rebase over an integrated upstream) Pull/Sync/FF/Push leave the menu.
  const isRunnable = (item: DropdownItem): boolean =>
    !isPullRequestOperationActive &&
    !item.disabled &&
    item.kind !== hiddenPrimaryKind &&
    !(
      inputs.suppressPullAfterRebase &&
      HIDDEN_AFTER_ORCA_REBASE.has(item.kind) &&
      // After Orca's rebase over twins, Pull stays as the alternative to Force Push.
      !(item.kind === 'pull' && inputs.divergedTwinsNextStep === 'force_push')
    ) &&
    // Idle rows (nothing to push, pull or rebase) would run nothing, so they are not listed.
    (!item.idle || ALWAYS_LISTED_WHEN_ENABLED.has(item.kind))
  // Counts and warnings stay; plain notes like "Up to date" only explained a row's state.
  const withoutReasonHint = (item: DropdownItem): DropdownItem =>
    item.statusTone ? item : { ...item, status: undefined, idle: undefined }

  const primaryRows = [
    commit,
    commitPush,
    commitSync,
    rebase,
    push,
    pull,
    sync,
    fastForward,
    publish,
    createPR,
    pushCreatePR
  ].flatMap((item) =>
    !isPullRequestOperationActive && pullFirstRows.has(item.kind)
      ? [pullFirstRow(item)]
      : isRunnable(item)
        ? [withoutReasonHint(item)]
        : []
  )
  const trailingRows: DropdownItem[] = [
    ...[forcePush].filter(isRunnable).map(withoutReasonHint),
    lockedFetch
  ]
  if (conflictOperation === 'merge' && !globalBusy) {
    trailingRows.push(abortConflictItem('merge', globalBusy, t))
  }
  return primaryRows.length > 0
    ? [...primaryRows, { kind: 'separator', id: 'before-fallbacks' }, ...trailingRows]
    : trailingRows
}

/** Inserts Amend after the commit rows; callers that cannot amend leave the menu as resolved. */
export function withCommitAmendDropdownItem(
  entries: DropdownEntry[],
  amend: Omit<DropdownItem, 'kind'>
): DropdownEntry[] {
  const at = entries.findIndex((entry) => entry.kind === 'commit_sync')
  if (at === -1) {
    return entries
  }
  return [...entries.slice(0, at + 1), { kind: 'commit_amend', ...amend }, ...entries.slice(at + 1)]
}
