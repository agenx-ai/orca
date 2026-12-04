import type React from 'react'
import { Archive, GitMerge, GitPullRequestArrow, Trash2 } from 'lucide-react'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useTranslate } from '@/i18n/use-translate'
import { ActionItem } from './repository-action-item'
import type { RepositoryActions } from './use-repository-actions'
import { useRepositoryRefActions } from './use-repository-ref-actions'

type ItemsProps = {
  repo: ScmRepo
  actions: RepositoryActions
  /** Why the items are off (unresolved, disconnected or older host); null when offered. */
  reason: string | null
}

/** Merge Branch…, Rebase Branch… (they move HEAD, so `headMove` blocks them too) and Delete Branch…. */
export function BranchPickItems({
  repo,
  actions,
  reason,
  headMove
}: ItemsProps & { headMove: string | null }): React.JSX.Element {
  const t = useTranslate()
  const refs = useRepositoryRefActions(repo, actions.write)
  return (
    <>
      <ActionItem
        icon={GitMerge}
        label={t('sourceControl.repositories.mergeBranch', 'Merge Branch…')}
        reason={reason ?? headMove}
        disabled={actions.busy}
        onSelect={() => void refs.mergeBranch()}
      />
      <ActionItem
        icon={GitPullRequestArrow}
        label={t('sourceControl.repositories.rebaseBranch', 'Rebase Branch…')}
        reason={reason ?? headMove}
        disabled={actions.busy}
        onSelect={() => void refs.rebaseBranch()}
      />
      <ActionItem
        icon={Trash2}
        label={t('sourceControl.repositories.deleteBranch', 'Delete Branch…')}
        reason={reason}
        disabled={actions.busy}
        onSelect={() => void refs.deleteBranch()}
      />
    </>
  )
}

export function RemotePickItems({ repo, actions, reason }: ItemsProps): React.JSX.Element {
  const t = useTranslate()
  const refs = useRepositoryRefActions(repo, actions.write)
  return (
    <ActionItem
      icon={Trash2}
      label={t('sourceControl.repositories.removeRemote', 'Remove Remote…')}
      reason={reason}
      disabled={actions.busy}
      onSelect={() => void refs.removeRemote()}
    />
  )
}

export function TagPickItems({ repo, actions, reason }: ItemsProps): React.JSX.Element {
  const t = useTranslate()
  const refs = useRepositoryRefActions(repo, actions.write)
  return (
    <ActionItem
      icon={Trash2}
      label={t('sourceControl.repositories.deleteTag', 'Delete Tag…')}
      reason={reason}
      disabled={actions.busy}
      onSelect={() => void refs.deleteTag()}
    />
  )
}

/** Apply Stash…, Pop Stash…, Drop Stash…: pick any entry, as the Latest items take the newest. */
export function StashPickItems({ repo, actions, reason }: ItemsProps): React.JSX.Element {
  const t = useTranslate()
  const refs = useRepositoryRefActions(repo, actions.write)
  const items = [
    { kind: 'apply', label: t('sourceControl.repositories.applyStash', 'Apply Stash…') },
    { kind: 'pop', label: t('sourceControl.repositories.popStash', 'Pop Stash…') },
    { kind: 'drop', label: t('sourceControl.repositories.dropStash', 'Drop Stash…') }
  ] as const
  return (
    <>
      {items.map(({ kind, label }) => (
        <ActionItem
          key={kind}
          icon={kind === 'drop' ? Trash2 : Archive}
          label={label}
          reason={reason}
          disabled={actions.busy}
          onSelect={() => void refs.pickStash(kind)}
        />
      ))}
    </>
  )
}
