import { useCallback, useEffect, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import {
  GIT_HISTORY_DEFAULT_LIMIT,
  type GitHistoryOptions,
  type GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import { useScmPaneCollapsed } from '../../panes/scm-pane-collapsed'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { scmRepoGitContext, scmRepoRouteKey, useScmRepoRefsSignature } from '../scm-view-repo-git'
import { loadCommitsPages, type CommitsPageFetch } from './commits-history-pages'

export type CommitsHistoryState = {
  result: GitHistoryResult | null
  error: string | null
  /** A first page or reload is in flight. */
  loading: boolean
  loadingMore: boolean
  /** When the shown page arrived; relative times count from it. */
  loadedAt: number
}

type Loaded = {
  repoKey: string
  request: string
  result: GitHistoryResult | null
  error: string | null
  loadingMore: boolean
  loadedAt: number
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : translate('sourceControl.views.loadCommitsFailed', 'Failed to load commits')
}

function pageFetch(
  repo: ScmRepo,
  wakeWslDistro: boolean,
  filter: CommitsHistoryFilter | undefined
): CommitsPageFetch {
  const context = scmRepoGitContext(repo)
  return (request) =>
    getRuntimeGitHistory(context, {
      ...request,
      ...filter,
      ...(wakeWslDistro ? { wakeWslDistro } : {})
    })
}

/** Narrows the history to one file (File History). */
export type CommitsHistoryFilter = Required<Pick<GitHistoryOptions, 'path' | 'follow'>>

/**
 * HEAD's history for one repository, paged on one snapshot. When refs move or `refreshRevision`
 * changes it reloads on a new snapshot to the depth shown. Reads pause while the pane is collapsed
 * and resume on expand only if the request changed meanwhile.
 */
export function useCommitsHistory(
  repo: ScmRepo,
  refreshRevision: number,
  filter?: CommitsHistoryFilter
): CommitsHistoryState & { loadMore: () => void } {
  const collapsed = useScmPaneCollapsed()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const own = loaded?.repoKey === repo.key ? loaded : null
  const refs = useScmRepoRefsSignature(repo, own?.error != null)
  const filterKey = filter ? `${filter.path}\0${filter.follow}` : ''
  const request = `${scmRepoRouteKey(repo)}\0${refs}\0${refreshRevision}\0${filterKey}`
  const latest = useRef({ loaded, repo, request, filter })
  const generation = useRef(0)
  const pending = useRef<string | null>(null)
  const shownRefresh = useRef(refreshRevision)
  useEffect(() => {
    latest.current = { loaded, repo, request, filter }
  })

  useEffect(() => {
    const { repo: target, loaded: last, filter: shownFilter } = latest.current
    if (collapsed || last?.request === request || pending.current === request) {
      return
    }
    const id = ++generation.current
    pending.current = request
    const previous = last?.repoKey === target.key ? last : null
    const depth = Math.max(GIT_HISTORY_DEFAULT_LIMIT, previous?.result?.items.length ?? 0)
    // Only the user's Refresh may start a stopped WSL distro.
    const wakeWslDistro = shownRefresh.current !== refreshRevision
    shownRefresh.current = refreshRevision
    const current = (): boolean => generation.current === id
    const settle = (patch: Pick<Loaded, 'result' | 'error'>): void => {
      if (current()) {
        pending.current = null
        setLoaded({
          repoKey: target.key,
          request,
          loadingMore: false,
          loadedAt: Date.now(),
          ...patch
        })
      }
    }
    void loadCommitsPages(pageFetch(target, wakeWslDistro, shownFilter), null, depth, current).then(
      (result) => result && settle({ result, error: null }),
      // A failed reload keeps the shown commits next to the error.
      (error: unknown) => settle({ result: previous?.result ?? null, error: errorMessage(error) })
    )
  }, [collapsed, refreshRevision, request])

  const loadMore = useCallback((): void => {
    const {
      repo: target,
      loaded: current,
      request: shownRequest,
      filter: shownFilter
    } = latest.current
    // Paging on top of a reload in flight would graft pages of the old history onto the new.
    if (
      !current?.result?.hasMore ||
      current.loadingMore ||
      current.repoKey !== target.key ||
      current.request !== shownRequest
    ) {
      return
    }
    const id = generation.current
    const base = current.result
    setLoaded({ ...current, loadingMore: true })
    void loadCommitsPages(
      pageFetch(target, false, shownFilter),
      base,
      base.items.length + GIT_HISTORY_DEFAULT_LIMIT,
      () => generation.current === id
    ).then(
      (result) => {
        if (result) {
          setLoaded({ ...current, result, error: null, loadingMore: false })
        }
      },
      (error: unknown) => {
        if (generation.current === id) {
          setLoaded({ ...current, error: errorMessage(error), loadingMore: false })
        }
      }
    )
  }, [])

  return {
    result: own?.result ?? null,
    error: own?.error ?? null,
    loading: own?.request !== request,
    loadingMore: own?.loadingMore ?? false,
    loadedAt: own?.loadedAt ?? 0,
    loadMore
  }
}
