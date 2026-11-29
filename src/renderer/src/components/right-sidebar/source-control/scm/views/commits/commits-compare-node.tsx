import React, { useEffect, useRef, useState } from 'react'
import { GitCompare, Pencil, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeGitBranchCompare } from '@/runtime/source-control/git/runtime-git-diff-client'
import type { GitBranchCompareResult } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitHistoryGraphNode } from '../../../../../../../../shared/git/history/git-history-graph'
import { GitHistoryCommitFiles } from '../../../sync/git-history-commit-files'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { CommitsRefPicker, type CommitsPickedRef } from './commits-ref-picker'
import { ScmCommitGraphBlock, ScmCommitGraphContinuation } from './scm-commit-graph'
import { useScmPaneCollapsed } from '../../panes/scm-pane-collapsed'
import { scmRepoGitContext, scmRepoRouteKey, useScmRepoRefsSignature } from '../scm-view-repo-git'

type Compared = { request: string; result: GitBranchCompareResult | null; error: string | null }

function RowIconButton({
  label,
  onClick,
  children
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="size-5"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * "Compare <branch> with <ref>": pick a branch, remote branch or tag, then expand to the files HEAD
 * changed since the merge base; the row counts commits behind and ahead. The choice is kept while
 * the view stays mounted.
 */
export function CommitsCompareNode({
  repo,
  branch,
  depth,
  graphLanes,
  refreshRevision
}: {
  repo: ScmRepo
  branch: string
  depth: number
  graphLanes?: readonly GitHistoryGraphNode[]
  refreshRevision: number
}): React.JSX.Element {
  const t = useTranslate()
  const collapsed = useScmPaneCollapsed()
  const [compareWith, setCompareWith] = useState<CommitsPickedRef | null>(null)
  const [expanded, setExpanded] = useState(true)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [compared, setCompared] = useState<Compared | null>(null)
  const refs = useScmRepoRefsSignature(repo, Boolean(compared?.error))
  const request = compareWith
    ? `${scmRepoRouteKey(repo)}\0${compareWith.id}\0${refs}\0${refreshRevision}`
    : null
  // Folded node or pane: no reads; the last comparison stays until the request changes.
  const active = request !== null && expanded && !collapsed
  const latest = useRef({ repo, compared })
  useEffect(() => {
    latest.current = { repo, compared }
  })

  useEffect(() => {
    if (!active || !request || !compareWith || latest.current.compared?.request === request) {
      return
    }
    let current = true
    void Promise.resolve()
      .then(() =>
        getRuntimeGitBranchCompare(scmRepoGitContext(latest.current.repo), compareWith.id)
      )
      .then(
        (result) => current && setCompared({ request, result, error: null }),
        (error: unknown) =>
          current &&
          setCompared({
            request,
            result: null,
            error: error instanceof Error ? error.message : String(error)
          })
      )
    return () => {
      current = false
    }
  }, [active, compareWith, request])

  const shown = compared?.request === request ? compared : null
  const summary = shown?.result?.summary ?? null
  const { openCommittedDiff } = useScmViewRowOpening(repo, summary)

  const pick = (ref: CommitsPickedRef): void => {
    setPickerOpen(false)
    setCompareWith(ref)
    setExpanded(true)
  }
  const withPicker = (row: React.ReactNode): React.JSX.Element => (
    <CommitsRefPicker repo={repo} open={pickerOpen} onOpenChange={setPickerOpen} onPick={pick}>
      {row}
    </CommitsRefPicker>
  )
  const graph = graphLanes && <ScmCommitGraphContinuation lanes={graphLanes} />
  if (!compareWith) {
    return withPicker(
      <ScmViewTreeRow
        nodeId="compare"
        data-testid="scm-commits-compare"
        depth={depth}
        graph={graph}
        icon={<GitCompare className="size-3.5 text-muted-foreground" />}
        label={t(
          'sourceControl.views.comparePick',
          'Compare {{branch}} with <branch, tag, or ref>',
          {
            branch
          }
        )}
        onActivate={() => setPickerOpen(true)}
      />
    )
  }

  const counts =
    summary?.status === 'ready'
      ? t('sourceControl.views.compareCounts', '{{files}} files · {{behind}}↓ {{ahead}}↑', {
          files: summary.changedFiles,
          behind: summary.commitsBehind ?? 0,
          ahead: summary.commitsAhead ?? 0
        })
      : undefined
  const changeLabel = t('sourceControl.views.compareChange', 'Compare with Another Ref')
  const clearLabel = t('sourceControl.views.compareClear', 'Clear Comparison')
  let body: React.ReactNode = null
  if (expanded) {
    const failure =
      shown?.error ??
      (summary && summary.status !== 'ready' && summary.status !== 'loading'
        ? (summary.errorMessage ?? summary.status)
        : null)
    body = failure ? (
      <div
        className="py-1 pr-3 text-2xs text-destructive"
        style={{ paddingLeft: 20 + (depth + 1) * SCM_VIEW_INDENT_PX }}
      >
        {failure}
      </div>
    ) : (
      <div style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}>
        <GitHistoryCommitFiles
          selectionPrefix={JSON.stringify([
            'compare',
            summary?.headOid ?? branch,
            summary?.baseOid ?? compareWith.id
          ])}
          state={
            summary?.status === 'ready' && shown?.result
              ? { status: 'ready', entries: shown.result.entries }
              : { status: 'loading' }
          }
          onOpenFile={openCommittedDiff}
        />
      </div>
    )
  }
  return (
    <>
      {withPicker(
        <ScmViewTreeRow
          nodeId="compare"
          data-testid="scm-commits-compare"
          depth={depth}
          graph={graph}
          expanded={expanded}
          icon={<GitCompare className="size-3.5 text-muted-foreground" />}
          label={t('sourceControl.views.compareWith', 'Compare {{branch}} with {{ref}}', {
            branch,
            ref: compareWith.name
          })}
          description={counts}
          onActivate={() => setExpanded(!expanded)}
          actions={
            <>
              <RowIconButton label={changeLabel} onClick={() => setPickerOpen(true)}>
                <Pencil className="size-3" />
              </RowIconButton>
              <RowIconButton label={clearLabel} onClick={() => setCompareWith(null)}>
                <X className="size-3" />
              </RowIconButton>
            </>
          }
        />
      )}
      {body && (
        <ScmCommitGraphBlock depth={depth} lanes={graphLanes}>
          {body}
        </ScmCommitGraphBlock>
      )}
    </>
  )
}
