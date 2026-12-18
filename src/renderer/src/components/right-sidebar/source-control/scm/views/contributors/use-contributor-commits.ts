import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import type { GitContributorScope } from '../../../../../../../../shared/git/contributors/git-contributor'
import { GIT_HISTORY_DEFAULT_LIMIT } from '../../../../../../../../shared/git/history/git-history-types'
import type { FolderBranchCommitsState } from '../../../folder/folder-repo-branch-data'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { loadCommitsPages } from '../commits/commits-history-pages'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import { contributorHistoryRefs } from './contributor-rows'

/**
 * One contributor's commits (`git.history` filtered by their whole mailmapped ident) over the
 * scope their count covers, read while the row is expanded; Load more rereads deeper. Hosts
 * without the author filter are refused by the client, so unfiltered history is never shown;
 * hosts without the exact match list commits whose ident contains this one.
 */
export function useContributorCommits(
  repo: ScmRepo,
  ident: string,
  scope: GitContributorScope,
  refreshRevision: number
): { state: FolderBranchCommitsState; loadMore: () => void } {
  const t = useTranslate()
  const [depth, setDepth] = useState(GIT_HISTORY_DEFAULT_LIMIT)
  const refs = contributorHistoryRefs(scope)
  const read = useScmViewRepoRead(
    repo,
    refreshRevision,
    (context) =>
      loadCommitsPages(
        (request) =>
          getRuntimeGitHistory(context, { ...request, refs, author: ident, authorExact: true }),
        null,
        depth
      ),
    t('sourceControl.views.loadCommitsFailed', 'Failed to load commits'),
    `${ident}\0${scope}\0${depth}`
  )
  const result = read.data
  const state: FolderBranchCommitsState = result
    ? { status: 'ready', result, loadingMore: read.loading }
    : read.error
      ? { status: 'error', error: read.error }
      : { status: 'loading' }
  const loadMore = (): void => {
    if (result?.hasMore && !read.loading) {
      setDepth(result.items.length + GIT_HISTORY_DEFAULT_LIMIT)
    }
  }
  return { state, loadMore }
}
