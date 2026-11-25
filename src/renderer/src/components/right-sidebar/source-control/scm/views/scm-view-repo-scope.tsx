import type React from 'react'
import { SourceControlScopeProvider } from '../../panel/worktree-scope'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmWriteGateProvider } from '../repos/scm-write-gate'

/** Views run Git reads (and later writes) on the repo's own host, in its Source Control scope. */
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
        <SourceControlScopeProvider owner={repo.scope}>{children}</SourceControlScopeProvider>
      ) : (
        children
      )}
    </ScmWriteGateProvider>
  )
}
