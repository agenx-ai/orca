import { translate } from '@/i18n/i18n'
import {
  GIT_HISTORY_DEFAULT_LIMIT,
  GIT_HISTORY_MAX_LIMIT,
  type GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'

/** Appends a Load more page, dropping commits the shown pages already list. */
export function appendCommitsPage(
  current: GitHistoryResult,
  page: GitHistoryResult
): GitHistoryResult {
  const seen = new Set(current.items.map((item) => item.id))
  return { ...page, items: [...current.items, ...page.items.filter((item) => !seen.has(item.id))] }
}

export type CommitsPageRequest = {
  refs: 'head'
  limit: number
  skip: number
  historyToken?: string
}

export type CommitsPageFetch = (request: CommitsPageRequest) => Promise<GitHistoryResult>

/**
 * HEAD's history paged on one snapshot until `depth` commits or its end. The first page pins the
 * snapshot (`historyToken`) and later pages read that snapshot. `base` continues a shown result
 * (Load more); null starts over (first load, refresh, refs moved). A pinned snapshot the host
 * dropped (`historyChanged`) starts over once on a new one rather than mixing the two. Hosts that
 * do not echo `skip` ignore it, so their first page is all there is. Resolves null once
 * `current()` turns false.
 */
export async function loadCommitsPages(
  fetch: CommitsPageFetch,
  base: GitHistoryResult | null,
  depth: number,
  current: () => boolean = () => true
): Promise<GitHistoryResult | null> {
  let snapshot = base
  let restarted = false
  for (;;) {
    const skip = snapshot?.items.length ?? 0
    const page = await fetch({
      refs: 'head',
      limit: Math.min(GIT_HISTORY_MAX_LIMIT, Math.max(GIT_HISTORY_DEFAULT_LIMIT, depth - skip)),
      skip,
      ...(snapshot?.historyToken ? { historyToken: snapshot.historyToken } : {})
    })
    if (!current()) {
      return null
    }
    if (page.historyChanged) {
      if (restarted) {
        throw new Error(
          translate(
            'sourceControl.views.historyChanged',
            'History changed again. Refresh to try again.'
          )
        )
      }
      restarted = true
      snapshot = null
      continue
    }
    const next = snapshot ? appendCommitsPage(snapshot, page) : page
    // A page adding nothing would offer the same Load more forever.
    const pageable = page.skip === skip && next.items.length > skip
    snapshot = { ...next, hasMore: next.hasMore && pageable }
    if (!snapshot.hasMore || snapshot.items.length >= depth) {
      return snapshot
    }
  }
}

/**
 * Shown commits the upstream lacks. Pushed = reachable from a merge base with the upstream (the
 * upstream tip when HEAD is level or behind); without an upstream nothing counts as unpushed.
 * Hosts that send only one merge base miss the other side of a criss-cross merge.
 */
export function unpushedCommitIds(
  result: Pick<GitHistoryResult, 'items' | 'remoteRef' | 'mergeBase' | 'mergeBases'>
): ReadonlySet<string> {
  const upstreamTip = result.remoteRef?.revision
  // Deliberately unlike GitHistoryBranchRange.unpushed (all commits without an upstream): no ↑ then.
  if (!upstreamTip) {
    return new Set()
  }
  const parents = new Map(result.items.map((item) => [item.id, item.parentIds]))
  const pushed = new Set<string>()
  const pending = result.mergeBases?.length
    ? [...result.mergeBases]
    : [result.mergeBase ?? upstreamTip]
  while (pending.length > 0) {
    const id = pending.pop()!
    const parentIds = parents.get(id)
    if (!parentIds || pushed.has(id)) {
      continue
    }
    pushed.add(id)
    pending.push(...parentIds)
  }
  return new Set(result.items.filter((item) => !pushed.has(item.id)).map((item) => item.id))
}
