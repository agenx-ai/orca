import React, { useState } from 'react'
import { CloudDownload } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { GitHistoryGraphNode } from '../../../../../../../../shared/git/history/git-history-graph'
import type { GitHistoryResult } from '../../../../../../../../shared/git/history/git-history-types'
import { GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmInlineActionContext } from '../scm-inline-action-context'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { ScmViewTreeRow } from '../scm-view-tree-row'
import { useRefCommitPages } from '../use-ref-commit-pages'
import type { CommitNodeActions } from './commit-node-menu'
import {
  incomingSnapshot,
  sameIncomingSnapshot,
  type IncomingSnapshot
} from './commits-incoming-snapshot'
import { ScmCommitGraphBlock, ScmCommitGraphContinuation } from './scm-commit-graph'

function IncomingCommits({
  repo,
  upstreamOid,
  headOid,
  depth,
  refreshRevision,
  actions
}: {
  repo: ScmRepo
  upstreamOid: string
  headOid: string
  depth: number
  refreshRevision: number
  actions: CommitNodeActions
}): React.JSX.Element {
  const commits = useRefCommitPages(repo, upstreamOid, refreshRevision, headOid)
  return (
    <ScmViewRefCommits
      state={commits.state}
      listId={`incoming:${upstreamOid}`}
      repo={repo}
      actions={actions}
      depth={depth}
      onLoadMore={commits.loadMore}
    />
  )
}

/**
 * The last snapshot whose count and range came from reads of the same refs; while a reread is in
 * flight the previous one stands rather than pairing a new count with an old range.
 */
function useIncomingSnapshot(
  result: GitHistoryResult,
  historySettled: boolean
): IncomingSnapshot | null {
  const { current, upstream, upstreamSettled } = useScmInlineActionContext()
  const next = incomingSnapshot({ current, upstream, upstreamSettled, result, historySettled })
  const [shown, setShown] = useState<IncomingSnapshot | null>(null)
  if (next !== undefined && !sameIncomingSnapshot(next, shown)) {
    setShown(next)
  }
  return next === undefined ? shown : next
}

/**
 * GitLens' Commits view "Incoming" node: shown while the current branch is behind its upstream,
 * it expands to `HEAD..@{upstream}`. On hosts that cannot read a fixed range it only counts and
 * asks for an update.
 */
export function CommitsIncomingNode({
  repo,
  result,
  historySettled,
  depth,
  graphLanes,
  refreshRevision,
  actions
}: {
  repo: ScmRepo
  result: GitHistoryResult
  /** The history answered for the latest refs, without error. */
  historySettled: boolean
  depth: number
  graphLanes?: readonly GitHistoryGraphNode[]
  refreshRevision: number
  actions: CommitNodeActions
}): React.JSX.Element | null {
  const t = useTranslate()
  const rangeReads = useRuntimeTargetCapability(
    repo.target,
    GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY
  )
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  const [expanded, setExpanded] = useState(false)
  const snapshot = useIncomingSnapshot(result, historySettled)
  if (rangeReads === null || !snapshot) {
    return null
  }
  const { behind, remote, upstreamOid, headOid } = snapshot
  const count = t(
    'sourceControl.views.commits.incomingDescription',
    '{{count}} commits to pull from {{remote}}',
    { count: behind, remote, defaultValue_one: '{{count}} commit to pull from {{remote}}' }
  )
  const listable = rangeReads === true
  return (
    <>
      <ScmViewTreeRow
        nodeId={`incoming:${upstreamOid}`}
        data-testid="scm-commits-incoming"
        depth={depth}
        graph={graphLanes && <ScmCommitGraphContinuation lanes={graphLanes} />}
        expanded={listable ? expanded : undefined}
        icon={<CloudDownload className="size-3.5 text-muted-foreground" />}
        label={t('sourceControl.views.commits.incoming', 'Incoming')}
        description={
          listable
            ? count
            : `${count} • ${t(
                'sourceControl.views.commits.incomingUpgrade',
                'Update Orca on {{host}} to list them',
                { host: hostName ?? environmentId ?? '' }
              )}`
        }
        onActivate={listable ? () => setExpanded(!expanded) : undefined}
      />
      {listable && expanded ? (
        <ScmCommitGraphBlock depth={depth} lanes={graphLanes}>
          <IncomingCommits
            repo={repo}
            upstreamOid={upstreamOid}
            headOid={headOid}
            depth={depth + 1}
            refreshRevision={refreshRevision}
            actions={actions}
          />
        </ScmCommitGraphBlock>
      ) : null}
    </>
  )
}
