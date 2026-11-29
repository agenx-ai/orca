import type React from 'react'
import { SourceControlScopeProvider } from '../../panel/worktree-scope'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmWriteGateProvider } from '../repos/scm-write-gate'
import { CommitWriteActionsProvider } from './commits/commit-write-actions'
import { ScmInlineActionReads } from './scm-inline-action-context'

/** Views run Git reads and writes on the repo's own host, in its Source Control scope. */
export function ScmViewRepoScope({
  repo,
  inlineActions,
  children
}: {
  repo: ScmRepo
  inlineActions?: { refreshRevision: number; readCurrentBranch: boolean }
  children: React.ReactNode
}): React.JSX.Element {
  const content = (
    <CommitWriteActionsProvider repo={repo}>
      {!inlineActions ? (
        children
      ) : (
        <ScmInlineActionReads repo={repo} {...inlineActions}>
          {children}
        </ScmInlineActionReads>
      )}
    </CommitWriteActionsProvider>
  )
  return (
    <ScmWriteGateProvider repo={repo}>
      {repo.scope ? (
        <SourceControlScopeProvider owner={repo.scope}>{content}</SourceControlScopeProvider>
      ) : (
        content
      )}
    </ScmWriteGateProvider>
  )
}
