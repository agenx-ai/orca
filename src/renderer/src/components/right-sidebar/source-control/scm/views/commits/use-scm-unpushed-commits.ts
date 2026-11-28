import { listRuntimeGitBranches } from '@/runtime/source-control/git/runtime-git-branch-client'
import {
  getRuntimeGitHistory,
  getRuntimeGitRefs
} from '@/runtime/source-control/git/runtime-git-status-client'
import { assertRuntimeGitCapability } from '@/runtime/source-control/git/runtime-git-commit-actions-client'
import type {
  GitHistoryItemRef,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import {
  GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE
} from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { scmRepoRouteKey } from '../scm-view-repo-git'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import { NO_UNPUSHED_COMMITS, readScmUnpushedRange, scmUnpushedBaseRef } from './scm-unpushed-range'

/** Read one bounded range per revision pair rather than diffing each visible commit. */
export function useScmUnpushedCommits({
  repo,
  result,
  branch,
  headHistory = false
}: {
  repo: ScmRepo
  result: GitHistoryResult | null
  branch?: GitHistoryItemRef
  headHistory?: boolean
}): ReadonlySet<string> | null {
  const head =
    headHistory &&
    result?.currentRef?.category === 'branches' &&
    (!branch || branch.id === result.currentRef.id)
      ? result.currentRef
      : undefined
  const scope = branch ?? head
  const tip = head?.revision ?? result?.items[0]?.id
  const upstreamOid = head ? result?.remoteRef?.revision : undefined
  const key = JSON.stringify([scope?.id, scope?.upstream, tip, upstreamOid])
  const enabled = Boolean(scope && tip && result?.items.length && !scope.upstream?.gone)
  const read = useScmViewRepoRead(
    repo,
    0,
    async (context) => {
      if (!enabled || !scope || !tip) {
        return { key, ids: NO_UNPUSHED_COMMITS }
      }
      const fixedRange = await assertRuntimeGitCapability(
        context,
        GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY,
        GIT_VIEW_UPDATE_REQUIRED_MESSAGE
      ).then(
        () => true,
        () => false
      )
      if (!fixedRange && !head) {
        return { key, ids: NO_UNPUSHED_COMMITS }
      }
      let base = upstreamOid
      if (!base) {
        const baseRef = scmUnpushedBaseRef(scope, await listRuntimeGitBranches(context))
        if (baseRef && baseRef !== scope.id) {
          const refs = await getRuntimeGitRefs(context, baseRef)
          base = refs.find((ref) => ref.id === baseRef)?.revision
        }
      }
      const ids = base
        ? await readScmUnpushedRange(scmRepoRouteKey(repo), base, tip, fixedRange, (options) =>
            getRuntimeGitHistory(context, options)
          )
        : NO_UNPUSHED_COMMITS
      return { key, ids }
    },
    '',
    key
  )
  if (!enabled || read.error) {
    return NO_UNPUSHED_COMMITS
  }
  return read.data?.key === key ? read.data.ids : null
}
