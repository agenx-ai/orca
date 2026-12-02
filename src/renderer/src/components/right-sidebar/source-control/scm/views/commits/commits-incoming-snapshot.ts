import type {
  GitBranchUpstream,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'

/** The Incoming node's count and the `HEAD..upstream` range it expands to. */
export type IncomingSnapshot = {
  behind: number
  remote: string
  upstreamOid: string
  headOid: string
}

/**
 * The count comes from the branch read and the range from the history read. Undefined while either
 * still answers for older refs or failed; then the last snapshot stands. Null when nothing is
 * incoming, or when the two reads name different branches or upstreams (a switch between them).
 */
export function incomingSnapshot({
  current,
  upstream,
  upstreamSettled,
  result,
  historySettled
}: {
  current: string | null
  upstream: GitBranchUpstream | undefined
  upstreamSettled: boolean
  result: GitHistoryResult
  historySettled: boolean
}): IncomingSnapshot | null | undefined {
  if (!upstreamSettled || !historySettled) {
    return undefined
  }
  const { currentRef, remoteRef } = result
  const headOid = currentRef?.category === 'branches' ? currentRef.revision : undefined
  const upstreamOid = remoteRef?.revision
  if (
    !upstream ||
    upstream.gone ||
    upstream.behind <= 0 ||
    !headOid ||
    !upstreamOid ||
    currentRef?.name !== current ||
    remoteRef?.name !== upstream.name
  ) {
    return null
  }
  const remote =
    upstream.remote && upstream.remote !== '.' ? upstream.remote : upstream.name.split('/')[0]
  return { behind: upstream.behind, remote, upstreamOid, headOid }
}

export function sameIncomingSnapshot(
  a: IncomingSnapshot | null,
  b: IncomingSnapshot | null
): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.behind === b.behind &&
      a.remote === b.remote &&
      a.upstreamOid === b.upstreamOid &&
      a.headOid === b.headOid)
  )
}
