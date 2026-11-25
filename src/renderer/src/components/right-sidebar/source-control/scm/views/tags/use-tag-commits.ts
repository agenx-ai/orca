import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import { GIT_HISTORY_DEFAULT_LIMIT } from '../../../../../../../../shared/git/history/git-history-types'
import type { FolderBranchCommitsState } from '../../../folder/folder-repo-branch-data'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { loadCommitsPages } from '../commits/commits-history-pages'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'

/** The commits a tag reaches, newest first, read while its row is expanded; Load more rereads deeper. */
export function useTagCommits(
  repo: ScmRepo,
  tagName: string,
  refreshRevision: number
): { state: FolderBranchCommitsState; loadMore: () => void } {
  const t = useTranslate()
  const [depth, setDepth] = useState(GIT_HISTORY_DEFAULT_LIMIT)
  const ref = `refs/tags/${tagName}`
  const read = useScmViewRepoRead(
    repo,
    refreshRevision,
    // The pager asks for HEAD; every page reads the tag instead, so its snapshot stays the tag's.
    (context) =>
      loadCommitsPages(
        (request) => getRuntimeGitHistory(context, { ...request, refs: [ref] }),
        null,
        depth
      ),
    t('sourceControl.views.loadCommitsFailed', 'Failed to load commits'),
    `${ref}\0${depth}`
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
