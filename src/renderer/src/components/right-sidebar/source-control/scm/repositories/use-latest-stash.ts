import { useEffect, useRef, useState } from 'react'
import { listRuntimeGitStashes } from '@/runtime/source-control/git/runtime-git-stash-client'
import type { GitStashEntry } from '../../../../../../../shared/git/stash/git-stash'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmRepoRouteKey } from '../views/scm-view-repo-git'

/**
 * The repository's newest stash, read once per mount (the Stash submenu mounts while open).
 * undefined while reading or when the list cannot be read; null when there is no stash.
 */
export function useLatestStash(repo: ScmRepo, enabled: boolean): GitStashEntry | null | undefined {
  const [latest, setLatest] = useState<{ key: string; entry: GitStashEntry | null } | null>(null)
  const routeKey = scmRepoRouteKey(repo)
  const repoRef = useRef(repo)
  useEffect(() => {
    repoRef.current = repo
  })
  useEffect(() => {
    const { target, worktreeId } = repoRef.current
    if (!enabled || !target) {
      return
    }
    let stale = false
    void listRuntimeGitStashes({ target, worktreeId }).then(
      (entries) => {
        if (!stale) {
          setLatest({ key: routeKey, entry: entries[0] ?? null })
        }
      },
      () => {}
    )
    return () => {
      stale = true
    }
  }, [enabled, routeKey])
  return enabled && latest?.key === routeKey ? latest.entry : undefined
}
