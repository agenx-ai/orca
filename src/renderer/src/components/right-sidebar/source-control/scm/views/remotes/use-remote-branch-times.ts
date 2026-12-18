import { useEffect, useState } from 'react'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import {
  GIT_HISTORY_MAX_LIMIT,
  type GitHistoryItem
} from '../../../../../../../../shared/git/history/git-history-types'
import { remoteBranchTipTimes, type RemoteBranch } from './remote-tree'

// git.history accepts at most this many refs per call.
const MAX_REFS = 1000

/**
 * Latest commit time of a remote's branches: each ref's tip time from git.refs. Older hosts do not
 * report it; there one history page over all the branches stands in, and tips older than the
 * page's newest commits stay unknown (the row then shows no time).
 */
export function useRemoteBranchTimes(
  context: RuntimeGitContext | null,
  branches: readonly RemoteBranch[],
  enabled: boolean
): ReadonlyMap<string, number> {
  // The page read for the branches and tips `key` names; times are matched to tips when shown.
  const [loaded, setLoaded] = useState<{ key: string; items: readonly GitHistoryItem[] } | null>(
    null
  )
  const reported = branches.every(({ ref }) => ref.committedAt !== undefined)
  const shown = reported ? [] : branches.slice(0, MAX_REFS)
  const ids = shown.map(({ ref }) => ref.id).join('\n')
  const key = shown.map(({ ref }) => `${ref.id}@${ref.revision ?? ''}`).join('\n')
  const loadedKey = loaded?.key
  useEffect(() => {
    if (!enabled || !context || key === '' || loadedKey === key) {
      return
    }
    let current = true
    void getRuntimeGitHistory(context, {
      refs: ids.split('\n'),
      limit: GIT_HISTORY_MAX_LIMIT
    }).then(
      (result) => current && setLoaded({ key, items: result.items }),
      () => current && setLoaded({ key, items: [] })
    )
    return () => {
      current = false
    }
  }, [context, enabled, ids, key, loadedKey])
  if (reported) {
    return new Map(branches.map(({ ref }) => [ref.id, ref.committedAt ?? 0]))
  }
  return loaded ? remoteBranchTipTimes(shown, loaded.items) : EMPTY
}

const EMPTY: ReadonlyMap<string, number> = new Map()
