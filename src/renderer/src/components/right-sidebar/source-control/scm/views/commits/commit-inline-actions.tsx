import type React from 'react'
import {
  ArrowUpToLine,
  Copy,
  FileDiff,
  Files,
  GitCompare,
  GitCompareArrows,
  Globe,
  Hash,
  Link,
  Undo2
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import { useScmInlineActionContext } from '../scm-inline-action-context'
import { commitInlineActionOffers } from '../scm-inline-action-offers'
import { ScmViewRowAction } from '../scm-view-row-action'
import { commitWriteReasons, upstreamRemoteBranch } from '../scm-view-write-rules'
import { useScmAltPressed } from '../use-scm-alt-pressed'
import { useScmViewWriteSupport } from '../use-scm-view-write-support'
import { ScmCurrentBranchRemoteAction } from '../scm-current-branch-remote-action'
import type { CommitNodeActions } from './commit-node-menu'
import { useCommitWriteActions } from './commit-write-actions'

function UndoAction({
  repo,
  item
}: {
  repo: ScmRepo
  item: GitHistoryItem
}): React.JSX.Element | null {
  const t = useTranslate()
  const writes = useCommitWriteActions()
  const { undo } = commitWriteReasons(useScmViewWriteSupport(repo))
  return writes ? (
    <ScmViewRowAction
      data-testid="scm-commit-undo"
      label={t('sourceControl.views.commits.undo', 'Undo Commit')}
      blockedReason={undo}
      disabled={writes.busy}
      onClick={() => void writes.undo(item, false)}
    >
      <Undo2 className="size-3" />
    </ScmViewRowAction>
  ) : null
}

export function CommitInlineActions({
  item,
  repo,
  actions,
  unpushed,
  inHeadHistory
}: {
  item: GitHistoryItem
  repo: ScmRepo
  actions: CommitNodeActions
  unpushed: boolean | undefined
  inHeadHistory: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const alt = useScmAltPressed()
  const writes = useCommitWriteActions()
  const gate = useScmWriteGate()
  const inline = useScmInlineActionContext()
  const { current } = inline
  const head = current !== null && item.id === inline.head
  const upstream = upstreamRemoteBranch({ upstream: inline.upstream })
  const unpublished = head
    ? !inline.upstream || !!inline.upstream.gone || inline.upstream.ahead > 0
    : unpushed === true
  const offers = commitInlineActionOffers({
    head,
    currentHistory: inHeadHistory,
    unpushed: unpublished,
    hasRemote: Boolean(inline.remotes?.length),
    hasUpstream: upstream !== null,
    hasHostedRemote: inline.hosted,
    alt
  })
  const label = item.displayId ?? item.id.slice(0, 7)
  const compareWorking = () => void inline.compareWorktree(item.id, label)
  return (
    <>
      {offers.map((action) => {
        switch (action) {
          case 'undo':
            return <UndoAction key={action} repo={repo} item={item} />
          case 'push':
            return writes ? (
              <ScmCurrentBranchRemoteAction
                key={action}
                repo={repo}
                action="push"
                label={t('sourceControl.views.inlineActions.push', 'Push')}
                testId="scm-commit-push"
                disabled={writes.busy}
              />
            ) : null
          case 'push-to':
            return writes && current && upstream ? (
              <ScmViewRowAction
                key={action}
                data-testid="scm-commit-push-to"
                label={t('sourceControl.views.inlineActions.pushTo', 'Push to Here…')}
                blockedReason={gate.reason ?? inline.pushToBlocked}
                disabled={writes.busy}
                onClick={() => void writes.pushTo(item, current, upstream)}
              >
                <ArrowUpToLine className="size-3" />
              </ScmViewRowAction>
            ) : null
          case 'open-changes':
          case 'open-working-changes': {
            const working = action === 'open-working-changes'
            return (
              <ScmViewRowAction
                key="changes"
                data-testid={`scm-commit-${action}`}
                label={
                  working
                    ? t(
                        'sourceControl.views.inlineActions.openWorkingChanges',
                        'Open All Changes with Working Tree'
                      )
                    : t('sourceControl.views.inlineActions.openAllChanges', 'Open All Changes')
                }
                blockedReason={working ? inline.compareWorkingBlocked : null}
                onClick={working ? compareWorking : () => void actions.openHistoryCommitDiff(item)}
              >
                {working ? <Files className="size-3" /> : <FileDiff className="size-3" />}
              </ScmViewRowAction>
            )
          }
          case 'compare-head':
          case 'compare-working': {
            const working = action === 'compare-working'
            return (
              <ScmViewRowAction
                key="compare"
                data-testid={`scm-commit-${action}`}
                label={
                  working
                    ? t(
                        'sourceControl.views.inlineActions.compareWorking',
                        'Compare Working Tree with Here'
                      )
                    : t(
                        'sourceControl.views.inlineActions.compareWithOrFromHead',
                        'Compare with/from HEAD'
                      )
                }
                blockedReason={working ? inline.compareWorkingBlocked : inline.branchCompareBlocked}
                onClick={working ? compareWorking : () => void inline.compareHead(item.id, true)}
              >
                {working ? (
                  <GitCompareArrows className="size-3" />
                ) : (
                  <GitCompare className="size-3" />
                )}
              </ScmViewRowAction>
            )
          }
          case 'copy-sha':
          case 'copy-message': {
            const message = action === 'copy-message'
            return (
              <ScmViewRowAction
                key="copy"
                data-testid={`scm-commit-${action}`}
                label={
                  message
                    ? t('sourceControl.views.inlineActions.copyMessage', 'Copy Commit Message')
                    : t('sourceControl.views.inlineActions.copySha', 'Copy SHA')
                }
                onClick={() =>
                  actions.handleCommitAction(message ? 'copy-message' : 'copy-hash', item)
                }
              >
                {message ? <Copy className="size-3" /> : <Hash className="size-3" />}
              </ScmViewRowAction>
            )
          }
          case 'open-remote':
          case 'copy-remote': {
            const copy = action === 'copy-remote'
            return (
              <ScmViewRowAction
                key="remote"
                data-testid={`scm-commit-${action}`}
                label={
                  copy
                    ? t('sourceControl.views.inlineActions.copyRemoteUrl', 'Copy Remote Commit URL')
                    : t(
                        'sourceControl.views.inlineActions.openRemoteCommit',
                        'Open Commit on Remote'
                      )
                }
                onClick={() =>
                  actions.handleCommitAction(copy ? 'copy-remote-url' : 'open-remote', item)
                }
              >
                {copy ? <Link className="size-3" /> : <Globe className="size-3" />}
              </ScmViewRowAction>
            )
          }
        }
      })}
    </>
  )
}
