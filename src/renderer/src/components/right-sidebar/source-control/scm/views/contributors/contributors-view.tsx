import React, { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { listRuntimeGitContributors } from '@/runtime/source-control/git/runtime-git-repository-view-client'
import { GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX } from '../scm-view-tree-row'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { ContributorNode } from './contributor-node'
import { contributorIdent, sortContributors } from './contributor-rows'
import { useContributorsScope } from './contributors-scope'

/** Why commits cannot be listed per contributor: the host predates git.history's author filter. */
function useCommitsBlockedReason(repo: ScmRepo): string | null {
  const t = useTranslate()
  const supported = useRuntimeTargetCapability(repo.target, GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY)
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  return supported === false
    ? t(
        'sourceControl.views.contributors.commitsUpgrade',
        "Update Orca on {{host}} to list each contributor's commits.",
        { host: hostName ?? environmentId ?? '' }
      )
    : null
}

/**
 * Contributors view for one repository: authors by commit count over the workspace's scope (Current
 * Branch or All Branches); each expands to their commits and those to their files.
 */
export function ContributorsView({
  repo,
  refreshRevision,
  depth
}: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const [scope] = useContributorsScope()
  const contributors = useScmViewRepoRead(
    repo,
    refreshRevision,
    (context, wakeWslDistro) => listRuntimeGitContributors(context, scope, wakeWslDistro),
    t('sourceControl.views.contributors.loadFailed', 'Failed to load contributors'),
    scope
  )
  const commitsBlocked = useCommitsBlockedReason(repo)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const commitActions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  const list = useMemo(
    () => (contributors.data ? sortContributors(contributors.data) : null),
    [contributors.data]
  )
  const note = (text: string, tone = 'text-muted-foreground'): React.JSX.Element => (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )
  const toggle = (key: string): void => {
    const next = new Set(expanded)
    if (!next.delete(key)) {
      next.add(key)
    }
    setExpanded(next)
  }

  return (
    <div
      data-testid="scm-contributors-view"
      data-scope={scope}
      aria-busy={contributors.loading || undefined}
    >
      {contributors.error ? note(contributors.error, 'text-destructive') : null}
      {list && list.length > 0 && commitsBlocked ? note(commitsBlocked) : null}
      {!list
        ? contributors.error
          ? null
          : note(t('sourceControl.views.loading', 'Loading…'))
        : list.length === 0
          ? note(t('sourceControl.views.contributors.empty', 'No contributors'))
          : list.map((contributor) => {
              const key = contributorIdent(contributor)
              return (
                <ContributorNode
                  key={key}
                  contributor={contributor}
                  scope={scope}
                  repo={repo}
                  depth={depth}
                  expanded={expanded.has(key)}
                  refreshRevision={refreshRevision}
                  commitsBlocked={commitsBlocked}
                  commitActions={commitActions}
                  onToggle={() => toggle(key)}
                />
              )
            })}
    </div>
  )
}
