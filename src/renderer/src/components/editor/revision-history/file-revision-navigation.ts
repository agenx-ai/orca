import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import { getRuntimeGitCommitCompare } from '@/runtime/source-control/git/runtime-git-diff-client'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { useAppStore } from '@/store/index'
import type { EditorOpenTargetOptions } from '@/store/slices/editor/types/open-file'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import {
  GIT_HISTORY_FOLLOW_MAX_COMMITS,
  GIT_HISTORY_MAX_LIMIT,
  type GitHistoryItem,
  type GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'

/** A commit in the file's history and the file's path to look up in that commit's changes. */
export type FileRevision = { item: GitHistoryItem; path: string }

/** An answer read from history, with the HEAD commit the read resolved (null when unknown). */
export type ReadOnHead<T> = { value: T; head: string | null }

function headOf(page: GitHistoryResult): string | null {
  return page.currentRef?.revision ?? null
}

/**
 * What follows a commit on HEAD: a newer commit, none (`newest`), or unknown because the scan hit
 * its cap (`limit`) or HEAD's history lacks the commit (`offBranch`).
 */
export type NewerRevision =
  | { kind: 'revision'; revision: FileRevision }
  | { kind: 'newest' }
  | { kind: 'limit' }
  | { kind: 'offBranch' }

type NewerCommit =
  | { kind: 'found'; newer: GitHistoryItem | null }
  | { kind: 'limit' }
  | { kind: 'offBranch' }

/**
 * The commit just newer than `commitOid` in a history read page by page (`skip` = items read), at
 * most `cap` commits. A host that drops commits past `truncatesAt` ends early without reaching the
 * file's first commit; one that ignores `skip` doesn't echo it.
 */
export async function scanNewerCommit(
  readPage: (skip: number) => Promise<GitHistoryResult>,
  commitOid: string,
  { cap, truncatesAt }: { cap: number; truncatesAt?: number }
): Promise<NewerCommit> {
  let newer: GitHistoryItem | null = null
  let skip = 0
  for (;;) {
    const page = await readPage(skip)
    if (page.historyChanged) {
      return { kind: 'limit' }
    }
    for (const item of page.items) {
      if (item.id === commitOid) {
        return { kind: 'found', newer }
      }
      newer = item
    }
    const paged = page.skip === skip
    skip += page.items.length
    if (!page.hasMore || page.items.length === 0) {
      return { kind: truncatesAt !== undefined && skip >= truncatesAt ? 'limit' : 'offBranch' }
    }
    if (!paged || skip >= cap) {
      return { kind: 'limit' }
    }
  }
}

/**
 * The oldest commit on the ancestry path from `commitOid` to HEAD that touched the file, paged
 * newest-first (`skip` = items read) up to `cap`. When no commit touched the file, `isAncestor`
 * tells a commit already at the newest revision on HEAD from one off the current branch.
 */
export async function scanAncestryNewerCommit(
  readPage: (skip: number) => Promise<GitHistoryResult>,
  isAncestor: () => Promise<boolean>,
  { cap, truncatesAt }: { cap: number; truncatesAt?: number }
): Promise<NewerCommit> {
  let oldest: GitHistoryItem | null = null
  let skip = 0
  for (;;) {
    const page = await readPage(skip)
    if (page.historyChanged) {
      return { kind: 'limit' }
    }
    const last = page.items.at(-1)
    if (last) {
      oldest = last
    }
    const paged = page.skip === skip
    skip += page.items.length
    if (!page.hasMore || page.items.length === 0) {
      if (truncatesAt !== undefined && skip >= truncatesAt) {
        return { kind: 'limit' }
      }
      if (oldest) {
        return { kind: 'found', newer: oldest }
      }
      return (await isAncestor()) ? { kind: 'found', newer: null } : { kind: 'offBranch' }
    }
    if (!paged || skip >= cap) {
      return { kind: 'limit' }
    }
  }
}

/**
 * The revision after the commit a diff shows, restricted to commits on the ancestry path from
 * `commitOid` to HEAD (`<commitOid>..HEAD --ancestry-path`, matching GitLens). Page 0 resolves
 * HEAD; later pages and the ancestor check pin that exact HEAD OID.
 */
export async function findNewerRevisionOnAncestryPath(
  git: RuntimeGitContext,
  position: { commitOid: string; path: string },
  follow: boolean
): Promise<ReadOnHead<NewerRevision>> {
  const { commitOid, path } = position
  let head: string | null | undefined
  const found = await scanAncestryNewerCommit(
    async (skip) => {
      const page = await getRuntimeGitHistory(git, {
        ...(head ? { refs: [head] } : { refs: 'head', branchListOnly: true }),
        branchOnly: true,
        baseRef: commitOid,
        ancestryPath: true,
        path,
        follow,
        limit: GIT_HISTORY_MAX_LIMIT,
        skip
      })
      head ??= headOf(page)
      return page
    },
    async () => {
      if (!head) {
        return false
      }
      if (head === commitOid) {
        return true
      }
      const chain = await getRuntimeGitHistory(git, {
        refs: [head],
        branchOnly: true,
        baseRef: commitOid,
        ancestryPath: true,
        limit: 1
      })
      return chain.items.length > 0
    },
    {
      cap: GIT_HISTORY_FOLLOW_MAX_COMMITS,
      ...(follow ? { truncatesAt: GIT_HISTORY_FOLLOW_MAX_COMMITS } : {})
    }
  )
  const pinned = head ?? null
  if (found.kind !== 'found') {
    return { value: found, head: pinned }
  }
  return {
    value: found.newer
      ? { kind: 'revision', revision: { item: found.newer, path } }
      : { kind: 'newest' },
    head: pinned
  }
}

/**
 * The revision after the commit a diff shows, from the file's history on HEAD as File History lists
 * it. Every page reads the HEAD the first page pinned, so a commit made meanwhile can't shift it.
 */
export async function findNewerRevision(
  git: RuntimeGitContext,
  position: { commitOid: string; path: string },
  follow: boolean
): Promise<ReadOnHead<NewerRevision>> {
  const { commitOid, path } = position
  let historyToken: string | undefined
  let head: string | null | undefined
  const found = await scanNewerCommit(
    async (skip) => {
      const page = await getRuntimeGitHistory(git, {
        refs: 'head',
        ...(historyToken ? { historyToken } : {}),
        path,
        follow,
        limit: GIT_HISTORY_MAX_LIMIT,
        skip
      })
      historyToken ??= page.historyToken
      head ??= headOf(page)
      return page
    },
    commitOid,
    {
      cap: GIT_HISTORY_FOLLOW_MAX_COMMITS,
      ...(follow ? { truncatesAt: GIT_HISTORY_FOLLOW_MAX_COMMITS } : {})
    }
  )
  const pinned = head ?? null
  if (found.kind !== 'found') {
    return { value: found, head: pinned }
  }
  // A newer commit names the file by this path, or renames it away from it.
  return {
    value: found.newer
      ? { kind: 'revision', revision: { item: found.newer, path } }
      : { kind: 'newest' },
    head: pinned
  }
}

/** The newest commit at or before `ref` (HEAD when absent) that changed the file at `path`. */
export async function findLatestRevision(
  git: RuntimeGitContext,
  path: string,
  ref: string | undefined,
  follow: boolean
): Promise<ReadOnHead<FileRevision | null>> {
  const result = await getRuntimeGitHistory(git, {
    ...(ref ? { refs: [ref] } : {}),
    path,
    follow,
    limit: 1
  })
  const item = result.items[0]
  return { value: item ? { item, path } : null, head: headOf(result) }
}

/** Open the file's change in `revision` as a commit diff tab, as File History opens it. */
export async function openFileRevisionChanges(
  git: RuntimeGitContext,
  revision: FileRevision,
  options: EditorOpenTargetOptions
): Promise<void> {
  const { item, path } = revision
  const worktreeId = git.worktreeId
  if (!worktreeId) {
    return
  }
  const compare = await getRuntimeGitCommitCompare(git, item.id)
  const entry =
    compare.entries.find((candidate) => candidate.path === path) ??
    compare.entries.find((candidate) => candidate.oldPath === path)
  if (compare.summary.status !== 'ready' || !entry) {
    throw new Error(compare.summary.errorMessage)
  }
  const { commitOid, parentOid, compareRef, baseRef } = compare.summary
  useAppStore
    .getState()
    .openCommitDiff(
      worktreeId,
      git.worktreePath,
      entry,
      { commitOid, parentOid, compareRef, baseRef, subject: item.subject, message: item.message },
      detectLanguage(entry.path),
      options
    )
}
