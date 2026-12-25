import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type {
  GitContributor,
  GitContributorScope
} from '../../../../../../../../shared/git/contributors/git-contributor'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { GitAuthorAvatar } from '../git-author-avatar'
import { ScmViewTreeRow } from '../scm-view-tree-row'
import { contributorIdent } from './contributor-rows'
import { useContributorCommits } from './use-contributor-commits'

function ContributorCommits({
  repo,
  contributor,
  scope,
  depth,
  refreshRevision,
  commitActions
}: {
  repo: ScmRepo
  contributor: GitContributor
  scope: GitContributorScope
  depth: number
  refreshRevision: number
  commitActions: CommitNodeActions
}): React.JSX.Element {
  const commits = useContributorCommits(repo, contributorIdent(contributor), scope, refreshRevision)
  return (
    <ScmViewRefCommits
      state={commits.state}
      listId={contributorIdent(contributor)}
      repo={repo}
      actions={commitActions}
      depth={depth}
      inHeadHistory={scope === 'head'}
      onLoadMore={commits.loadMore}
    />
  )
}

/**
 * One contributor: name (email in the tooltip) and commit count; expands to their commits, each to
 * its files. `commitsBlocked` (a host without the history author filter) makes it a leaf saying why.
 */
export function ContributorNode({
  contributor,
  scope,
  repo,
  depth,
  expanded,
  refreshRevision,
  commitsBlocked,
  commitActions,
  onToggle
}: {
  contributor: GitContributor
  scope: GitContributorScope
  repo: ScmRepo
  depth: number
  expanded: boolean
  refreshRevision: number
  commitsBlocked: string | null
  commitActions: CommitNodeActions
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const count = t('sourceControl.views.contributors.commitCount', '{{count}} commits', {
    count: contributor.commitCount,
    defaultValue_one: '{{count}} commit'
  })
  const open = expanded && commitsBlocked === null
  return (
    <>
      <ScmViewTreeRow
        nodeId={`contributor:${contributorIdent(contributor)}`}
        data-testid="scm-contributor-row"
        data-contributor={contributor.email}
        aria-current={contributor.current ? 'true' : undefined}
        depth={depth}
        expanded={commitsBlocked === null ? open : undefined}
        aria-disabled={commitsBlocked !== null || undefined}
        icon={<GitAuthorAvatar name={contributor.name} email={contributor.email} />}
        label={
          contributor.current
            ? t('sourceControl.views.contributors.you', '{{name}} (you)', {
                name: contributor.name
              })
            : contributor.name
        }
        description={count}
        tooltip={commitsBlocked ? `${contributor.email}\n${commitsBlocked}` : contributor.email}
        onActivate={commitsBlocked === null ? onToggle : undefined}
      />
      {open ? (
        <ContributorCommits
          repo={repo}
          contributor={contributor}
          scope={scope}
          depth={depth + 1}
          refreshRevision={refreshRevision}
          commitActions={commitActions}
        />
      ) : null}
    </>
  )
}
