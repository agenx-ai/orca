import { useEffect, useState } from 'react'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import { GIT_HISTORY_MAX_LIMIT } from '../../../../../../../../shared/git/history/git-history-types'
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
  const [loaded, setLoaded] = useState<{ key: string; times: Map<string, number> } | null>(null)
  const reported = branches.every(({ ref }) => ref.committedAt !== undefined)
  const shown = reported ? [] : branches.slice(0, MAX_REFS)
  const key = shown.map(({ ref }) => `${ref.id}@${ref.revision ?? ''}`).join('\n')
  useEffect(() => {
    if (!enabled || !context || key === '' || loaded?.key === key) {
      return
    }
    let current = true
    void getRuntimeGitHistory(context, {
      refs: shown.map(({ ref }) => ref.id),
      limit: GIT_HISTORY_MAX_LIMIT
    }).then(
      (result) => current && setLoaded({ key, times: remoteBranchTipTimes(shown, result.items) }),
      () => current && setLoaded({ key, times: new Map() })
    )
    return () => {
      current = false
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` names the branches and tips.
  }, [context, enabled, key])
  if (reported) {
    return new Map(branches.map(({ ref }) => [ref.id, ref.committedAt ?? 0]))
  }
  return loaded?.times ?? EMPTY
}

const EMPTY: ReadonlyMap<string, number> = new Map()
