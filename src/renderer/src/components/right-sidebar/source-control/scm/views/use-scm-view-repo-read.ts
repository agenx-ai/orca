import { useEffect, useRef, useState } from 'react'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { useScmPaneCollapsed } from '../panes/scm-pane-collapsed'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmRepoGitContext, scmRepoRouteKey, useScmRepoRefsSignature } from './scm-view-repo-git'
import { useScmViewWriteRevision } from './use-scm-view-write'

export type ScmViewRepoReadState<T> = {
  data: T | null
  error: string | null
  /** A read or reread is in flight. */
  loading: boolean
  /** When the shown data arrived; relative times count from it so renders stay pure. */
  loadedAt: number
}

type Loaded<T> = {
  repoKey: string
  request: string
  data: T | null
  error: string | null
  loadedAt: number
}

/**
 * One Git read for a views-pane repository. Rereads when refs move, after a views-pane write to the
 * repo, and when `refreshRevision` changes; a failed reread keeps the shown data next to the error.
 * Reads pause while the pane is collapsed and resume on expand only if the request changed.
 */
export function useScmViewRepoRead<T>(
  repo: ScmRepo,
  refreshRevision: number,
  /** `wakeWslDistro`: the user pressed Refresh, which may start a stopped WSL distro. */
  read: (context: RuntimeGitContext, wakeWslDistro: boolean) => Promise<T>,
  failedMessage: string,
  /** What else `read` depends on (a page depth); a change rereads. */
  key = '',
  /** False holds the read, as a collapsed pane does. */
  enabled = true
): ScmViewRepoReadState<T> {
  const collapsed = useScmPaneCollapsed()
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null)
  const own = loaded?.repoKey === repo.key ? loaded : null
  const refs = useScmRepoRefsSignature(repo, own?.error != null)
  const writes = useScmViewWriteRevision(repo.worktreeId)
  const request = `${scmRepoRouteKey(repo)}\0${refs}\0${writes}\0${refreshRevision}\0${key}`
  const latest = useRef({ loaded, repo, read, failedMessage })
  const generation = useRef(0)
  const pending = useRef<string | null>(null)
  const shownRefresh = useRef(refreshRevision)
  useEffect(() => {
    latest.current = { loaded, repo, read, failedMessage }
  })

  useEffect(() => {
    const { repo: target, loaded: last, read: run, failedMessage: fallback } = latest.current
    if (collapsed || !enabled || last?.request === request || pending.current === request) {
      return
    }
    const id = ++generation.current
    pending.current = request
    const wakeWslDistro = shownRefresh.current !== refreshRevision
    shownRefresh.current = refreshRevision
    const previous = last?.repoKey === target.key ? last : null
    const settle = (patch: Pick<Loaded<T>, 'data' | 'error'>): void => {
      if (generation.current === id) {
        pending.current = null
        setLoaded({ repoKey: target.key, request, loadedAt: Date.now(), ...patch })
      }
    }
    void Promise.resolve()
      .then(() => run(scmRepoGitContext(target), wakeWslDistro))
      .then(
        (data) => settle({ data, error: null }),
        (error: unknown) =>
          settle({
            data: previous?.data ?? null,
            error: error instanceof Error && error.message ? error.message : fallback
          })
      )
  }, [collapsed, enabled, refreshRevision, request])

  return {
    data: own?.data ?? null,
    error: own?.error ?? null,
    loading: own?.request !== request,
    loadedAt: own?.loadedAt ?? 0
  }
}
