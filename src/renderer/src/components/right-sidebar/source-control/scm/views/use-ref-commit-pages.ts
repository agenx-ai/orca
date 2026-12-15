import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import {
  GIT_HISTORY_DEFAULT_LIMIT,
  type GitHistoryResult
} from '../../../../../../../shared/git/history/git-history-types'
import type { FolderBranchCommitsState } from '../../folder/folder-repo-branch-data'
import type { ScmRepo } from '../repos/scm-repo-types'
import { loadCommitsPages } from './commits/commits-history-pages'
import { useScmViewRepoRead, type ScmViewRepoReadState } from './use-scm-view-repo-read'

type RangePages = { range: string; result: GitHistoryResult | null }

/**
 * What a read shows for `range`: pages read for another range never stand in for it, so a range
 * that moved shows loading, then its own pages or its error. A failed reread of the same range
 * keeps its pages.
 */
export function refCommitPagesState(
  read: Pick<ScmViewRepoReadState<RangePages>, 'data' | 'error' | 'loading'>,
  range: string
): FolderBranchCommitsState {
  const result = read.data?.range === range ? read.data.result : null
  return result
    ? { status: 'ready', result, loadingMore: read.loading }
    : read.error && !read.loading
      ? { status: 'error', error: read.error }
      : { status: 'loading' }
}

/**
 * The commits `ref` (a full tag ref or commit OID) reaches, newest first, read while its row is
 * expanded; Load more rereads deeper. With `base` (both OIDs), only `base..ref`.
 */
export function useRefCommitPages(
  repo: ScmRepo,
  ref: string,
  refreshRevision: number,
  base?: string
): { state: FolderBranchCommitsState; loadMore: () => void } {
  const t = useTranslate()
  const [depth, setDepth] = useState(GIT_HISTORY_DEFAULT_LIMIT)
  const range = `${ref}\0${base ?? ''}`
  const read = useScmViewRepoRead(
    repo,
    refreshRevision,
    // The pager asks for HEAD; every page reads the ref instead, so its snapshot stays the ref's.
    async (context): Promise<RangePages> => ({
      range,
      result: await loadCommitsPages(
        (request) =>
          getRuntimeGitHistory(context, {
            ...request,
            refs: [ref],
            ...(base ? { baseRef: base, branchOnly: true } : {})
          }),
        null,
        depth
      )
    }),
    t('sourceControl.views.loadCommitsFailed', 'Failed to load commits'),
    `${range}\0${depth}`
  )
  const state = refCommitPagesState(read, range)
  const loadMore = (): void => {
    if (state.status === 'ready' && state.result.hasMore && !read.loading) {
      setDepth(state.result.items.length + GIT_HISTORY_DEFAULT_LIMIT)
    }
  }
  return { state, loadMore }
}
