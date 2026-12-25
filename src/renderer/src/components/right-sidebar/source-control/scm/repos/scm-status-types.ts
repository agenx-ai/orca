import type { ScmReadTier } from './scm-read-lanes'
import type { ScmRepo } from './scm-repo-types'

export type ScmReadRequest = {
  tier: ScmReadTier
  signal: AbortSignal
  /** False once the scope, the repo's transport, or panel/window visibility changed. */
  shouldApply: () => boolean
}

export type ScmStatusSchedulerDeps = {
  readStatus: (repo: ScmRepo, request: ScmReadRequest) => Promise<void>
  /** Compares every ref with the last valid sample; true when they moved outside the app. */
  sampleRefs: (repo: ScmRepo, request: Omit<ScmReadRequest, 'tier'>) => Promise<boolean>
  /** A selected owner's mounted observer refresh; it owns that repo's reads. */
  ownerRefresh: (key: string) => (() => Promise<void>) | null
  isReachable: (repo: ScmRepo) => boolean
  isHuge: (repo: ScmRepo) => boolean
  hasStatus: (repo: ScmRepo) => boolean
  refsRevision: (worktreeId: string) => number
  windowVisible: () => boolean
  pollSlowdown: () => number
  subscribeWindow: (onVisibilityChange: () => void, onFocus: () => void) => () => void
  now: () => number
}

export type ScmSchedulerInput = {
  scopeKey: string | null
  repos: readonly ScmRepo[]
  selectedKeys: readonly string[]
  autorefresh: boolean
  panelVisible: boolean
}

/** Transport identity: a result read for another host, path or route must not land on this row. */
export function scmRepoIdentity(repo: ScmRepo): string {
  const target = repo.target
    ? repo.target.kind === 'environment'
      ? `env:${repo.target.environmentId}`
      : 'local'
    : ''
  return [repo.key, repo.worktreeId, repo.worktreePath, target, repo.connectionId ?? ''].join('\0')
}
