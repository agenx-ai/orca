import type React from 'react'
import { SourceControlScopeProvider } from '../../panel/worktree-scope'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmWriteGateProvider } from '../repos/scm-write-gate'
import { CommitWriteActionsProvider } from './commits/commit-write-actions'

/** Views run Git reads and writes on the repo's own host, in its Source Control scope. */
export function ScmViewRepoScope({
  repo,
  children
}: {
  repo: ScmRepo
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <ScmWriteGateProvider repo={repo}>
      {repo.scope ? (
        <SourceControlScopeProvider owner={repo.scope}>
          <CommitWriteActionsProvider repo={repo}>{children}</CommitWriteActionsProvider>
        </SourceControlScopeProvider>
      ) : (
        <CommitWriteActionsProvider repo={repo}>{children}</CommitWriteActionsProvider>
      )}
    </ScmWriteGateProvider>
  )
}
