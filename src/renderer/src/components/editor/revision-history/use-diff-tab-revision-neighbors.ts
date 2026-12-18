import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { useRuntimeGitCapability } from '../git-actions/use-runtime-git-capability'
import { useFileHistoryOptions } from '@/components/right-sidebar/source-control/scm/views/file-history/file-history-options'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import {
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
  GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  findLatestRevision,
  findNewerRevision,
  findNewerRevisionOnAncestryPath,
  type FileRevision,
  type NewerRevision,
  type ReadOnHead
} from './file-revision-navigation'
import { diffTabGitContext } from './revision-navigation-context'
import { findUncommittedRevisions, headPathOf } from './uncommitted-revisions'
import {
  createRevisionQueryCache,
  useRevisionQuery,
  type RevisionQueryReply,
  type RevisionQueryState
} from './use-revision-query'

const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()

/** Why there is no step: none exists, or it can't be known (history cap, off HEAD, read failure, old host). */
export type NoRevisionReason = 'end' | 'limit' | 'offBranch' | 'failed' | 'update'

/** Where a revision button goes: a commit diff, an uncommitted diff, nowhere, or not known yet. */
export type RevisionStep =
  | { kind: 'commit'; revision: FileRevision }
  | { kind: 'entry'; entry: GitStatusEntry }
  | { kind: 'none'; reason: NoRevisionReason }
  | { kind: 'pending' }

export type DiffTabRevisionNeighbors = {
  git: RuntimeGitContext | null
  previous: RevisionStep
  /** Null for the working tree side, which has nothing newer. */
  next: RevisionStep | null
}

const PENDING: RevisionStep = { kind: 'pending' }
const revisionCache = createRevisionQueryCache<FileRevision | null>()
const newerCache = createRevisionQueryCache<NewerRevision>()

/** Every capability proven: true; any missing: false; otherwise unknown. */
export function allCapabilities(...values: (boolean | null)[]): boolean | null {
  return values.includes(false) ? false : values.includes(null) ? null : true
}

function none(reason: NoRevisionReason): RevisionStep {
  return { kind: 'none', reason }
}

function entryStep(entry: GitStatusEntry | null): RevisionStep {
  return entry ? { kind: 'entry', entry } : none('end')
}

function queriedStep<T>(
  supported: boolean | null,
  state: RevisionQueryState<T>,
  step: (value: T) => RevisionStep
): RevisionStep {
  if (supported === false) {
    return none('update')
  }
  return state.status === 'ready'
    ? step(state.value)
    : state.status === 'failed'
      ? none('failed')
      : PENDING
}

/**
 * GitLens's revision chain for a single-file diff: the file's commits on HEAD, then HEAD ↔ index
 * when it has staged changes, then index ↔ working tree when it has unstaged ones. History answers
 * are cached by request, so they are reread only when the file, rename following, or HEAD changes.
 */
export function useDiffTabRevisionNeighbors(file: OpenFile): DiffTabRevisionNeighbors {
  const git = useMemo(() => diffTabGitContext(getAppStoreState(), file), [file])
  const target = git?.target ?? null
  const filters = useRuntimeGitCapability(target, GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY)
  const commitRefs = useRuntimeGitCapability(target, GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY)
  const ancestryPath = useRuntimeGitCapability(target, GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY)
  const { follow } = useFileHistoryOptions()
  const head =
    useAppStoreKey(
      'gitStatusHeadByWorktree',
      (gitStatusHeadByWorktree) => gitStatusHeadByWorktree[file.worktreeId]
    ) ?? null
  const entries = useAppStoreKey(
    'gitStatusByWorktree',
    (gitStatusByWorktree) => gitStatusByWorktree[file.worktreeId]
  )
  const { relativePath: path, branchOldPath, diffSource } = file
  const commit = diffSource === 'commit' ? file.commitCompare : undefined
  const parentOid = commit?.parentOid ?? null
  const uncommitted = findUncommittedRevisions(entries, path)
  // An unstaged diff steps back to the staged one first.
  const previousEntry = diffSource === 'unstaged' ? uncommitted.staged : null
  const previousPath = commit
    ? (branchOldPath ?? path)
    : uncommitted.staged
      ? headPathOf(uncommitted.staged, path)
      : (branchOldPath ?? path)
  // A commit diff reads from its parent by OID; an uncommitted one from HEAD.
  const previousSupported = commit ? allCapabilities(filters, commitRefs) : filters
  const repo = git && [git.target, git.worktreeId, git.worktreePath, git.connectionId ?? null]
  const previousKey =
    repo && previousSupported && !previousEntry && !(commit && !parentOid)
      ? JSON.stringify([...repo, follow, 'previous', commit ? parentOid : head, previousPath])
      : null
  const nextKey =
    repo && commit && filters && ancestryPath !== null
      ? JSON.stringify([...repo, follow, 'next', ancestryPath, commit.commitOid, path, head])
      : null
  // A read of HEAD answers its key only if it read the HEAD the key names: a commit made in a
  // terminal reaches the host before the status read that updates `head`.
  const onKeyHead = <T>({ value, head: read }: ReadOnHead<T>): RevisionQueryReply<T> => ({
    value,
    reusable: read === head
  })
  const previousState = useRevisionQuery(revisionCache, previousKey, () =>
    git
      ? commit
        ? findLatestRevision(git, previousPath, parentOid ?? undefined, follow).then(
            ({ value }) => ({ value, reusable: true })
          )
        : findLatestRevision(git, previousPath, undefined, follow).then(onKeyHead)
      : Promise.resolve({ value: null, reusable: false })
  )
  const nextState = useRevisionQuery(newerCache, nextKey, () =>
    git && commit
      ? (ancestryPath ? findNewerRevisionOnAncestryPath : findNewerRevision)(
          git,
          { commitOid: commit.commitOid, path },
          follow
        ).then(onKeyHead)
      : Promise.resolve<RevisionQueryReply<NewerRevision>>({
          value: { kind: 'limit' },
          reusable: false
        })
  )
  const previous = previousEntry
    ? entryStep(previousEntry)
    : commit && !parentOid
      ? none('end')
      : queriedStep(previousSupported, previousState, (revision) =>
          revision ? { kind: 'commit', revision } : none('end')
        )
  const next =
    diffSource === 'unstaged'
      ? null
      : diffSource === 'staged'
        ? entryStep(uncommitted.unstaged)
        : queriedStep(filters, nextState, (newer) =>
            newer.kind === 'revision'
              ? { kind: 'commit', revision: newer.revision }
              : newer.kind === 'newest'
                ? entryStep(uncommitted.staged ?? uncommitted.unstaged)
                : none(newer.kind)
          )
  return { git, previous, next }
}
