import type { GitUpstreamStatus } from '../../../../../../../shared/git/status/git-status-types'
import type { PrimaryAction } from '../../review/source-control-primary-action-types'
import type { ScmStatusBarSync } from '../../../../status-bar/scm-repo-status-view'

export type ScmChangesPrimaryCopy = {
  commit: string
  commitAmend: string
  enterMessage: string
  stageAllAndCommit: string
  nothingToCommit: string
  noRemote: string
  syncChanges: (behind: number, ahead: number) => string
  syncTitle: string
}

/**
 * `stageAll`: commits after staging every change (VS Code's smart commit). `continueOperation`:
 * continues the paused merge or rebase instead of committing.
 */
export type ScmChangesPrimaryAction = PrimaryAction & {
  stageAll?: boolean
  amend?: boolean
  continueOperation?: boolean
}

export type ScmChangesPrimaryInputs = {
  hasMessage: boolean
  amendPending: boolean
  /** Committing, conflicts or a remote operation: amend waits like Commit does. */
  amendBlocked: boolean
  upstream: GitUpstreamStatus | undefined
  /** The status bar's upstream action: Publish needs a commit and a remote, Force Push wins. */
  syncAction: ScmStatusBarSync['action'] | null
  /** Publishing is possible but no remote is configured. */
  publishBlocked: boolean
  /** A paused merge or rebase owns the button. */
  operation: { label: string; title: string; disabled: boolean } | null
  writeBlockedReason: string | null
}

/**
 * VS Code's Changes button ladder over the panel's own decision: Continue while a merge or rebase
 * is paused, else Commit when anything can be committed (staging all first when nothing is
 * staged), else Publish Branch, else Sync Changes with its counts, else a disabled Commit.
 */
export function resolveScmChangesPrimaryAction(
  base: PrimaryAction,
  inputs: ScmChangesPrimaryInputs,
  copy: ScmChangesPrimaryCopy
): ScmChangesPrimaryAction {
  const action = mapPrimaryAction(base, inputs, copy)
  return inputs.writeBlockedReason && !action.disabled
    ? { ...action, disabled: true, title: inputs.writeBlockedReason }
    : action
}

function mapPrimaryAction(
  base: PrimaryAction,
  {
    hasMessage,
    amendPending,
    amendBlocked,
    upstream,
    syncAction,
    publishBlocked,
    operation
  }: ScmChangesPrimaryInputs,
  copy: ScmChangesPrimaryCopy
): ScmChangesPrimaryAction {
  if (operation) {
    return { kind: 'commit', ...operation, continueOperation: true }
  }
  if (base.isWaitingForRemoteOperation) {
    return base
  }
  if (amendPending) {
    return {
      kind: 'commit',
      label: copy.commitAmend,
      title: copy.commitAmend,
      disabled: amendBlocked,
      amend: true
    }
  }
  switch (base.kind) {
    case 'stage':
      return {
        kind: 'commit',
        label: copy.commit,
        title: hasMessage ? copy.stageAllAndCommit : copy.enterMessage,
        disabled: base.disabled || !hasMessage,
        stageAll: true
      }
    case 'publish':
      if (publishBlocked) {
        return { ...base, title: copy.noRemote, disabled: true }
      }
      // Pending or unreadable remote lists keep the upstream Publish button.
      return syncAction === 'publish'
        ? base
        : { kind: 'commit', label: copy.commit, title: copy.nothingToCommit, disabled: true }
    case 'pull':
    case 'push':
    case 'sync':
      if (base.disabled || syncAction !== 'sync' || !upstream?.hasUpstream) {
        return base
      }
      return {
        kind: 'sync',
        label: copy.syncChanges(upstream.behind, upstream.ahead),
        title: copy.syncTitle,
        disabled: false
      }
    case 'commit':
    case 'create_pr':
    case 'create_pr_intent':
      break
  }
  return base
}
