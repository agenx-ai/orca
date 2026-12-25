import React, { useEffect, useRef, useState } from 'react'
import { GitCompare, Pencil, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import {
  getRuntimeGitBranchCompare,
  getRuntimeGitRefWorkingTreeChanges
} from '@/runtime/source-control/git/runtime-git-diff-client'
import type {
  GitBranchCompareResult,
  GitRefWorkingTreeChangeEntry,
  GitRefWorkingTreeChanges
} from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { RefWorktreeCompareSnapshot } from '../../../../../../../../shared/editor/views/editor-tab-view-types'
import type { GitHistoryGraphNode } from '../../../../../../../../shared/git/history/git-history-graph'
import type { SourceControlRowOpenEvent } from '../../../listing/split-open'
import { GitHistoryCommitFiles } from '../../../sync/git-history-commit-files'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { CommitsRefPicker, type CommitsPickedRef } from './commits-ref-picker'
import { ScmCommitGraphBlock, ScmCommitGraphContinuation } from './scm-commit-graph'
import { useScmPaneCollapsed } from '../../panes/scm-pane-collapsed'
import { scmRepoGitContext, scmRepoRouteKey, useScmRepoRefsSignature } from '../scm-view-repo-git'

type Compared = { request: string; result: GitBranchCompareResult | null; error: string | null }
/** `base`: the worktree and ref listed; a reread for the same pair keeps the shown files. */
type Listed = {
  request: string
  base: string
  result: GitRefWorkingTreeChanges | null
  error: string | null
}

/** GitLens' `working` branch comparison: the picked ref ↔ a worktree's files on disk. */
export type CommitsCompareWorking = {
  /** Routes the worktree's own reads. */
  repo: ScmRepo
  /** Why the host cannot list or diff against the working tree; null when it can. */
  blockedReason: string | null
  /** Moves when the worktree's uncommitted files change, so the list is read again. */
  revision: string
  onOpenFile: (
    entry: GitRefWorkingTreeChangeEntry,
    ref: RefWorktreeCompareSnapshot,
    event: SourceControlRowOpenEvent
  ) => void
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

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
 * (or `headRef`, another worktree's branch) changed since the merge base; the row counts commits
 * behind and ahead. With `working`, the files are those differing between the ref and that
 * worktree's working tree instead. The choice is kept while the node stays mounted.
 */
export function CommitsCompareNode({
  repo,
  branch,
  depth,
  graphLanes,
  refreshRevision,
  headRef,
  nodeKey,
  working
}: {
  repo: ScmRepo
  branch: string
  /** Compared instead of HEAD; Worktrees compare each worktree's branch. */
  headRef?: string
  /** Tells this node and its file rows apart from other compare nodes of the view (a worktree path). */
  nodeKey?: string
  working?: CommitsCompareWorking
  depth: number
  graphLanes?: readonly GitHistoryGraphNode[]
  refreshRevision: number
}): React.JSX.Element {
  const t = useTranslate()
  const collapsed = useScmPaneCollapsed()
  const [compareWith, setCompareWith] = useState<CommitsPickedRef | null>(null)
  const [expanded, setExpanded] = useState(true)
  // Counts the user opening the node, by expanding it or picking a ref.
  const [openings, setOpenings] = useState(0)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [compared, setCompared] = useState<Compared | null>(null)
  const [listed, setListed] = useState<Listed | null>(null)
  const refs = useScmRepoRefsSignature(repo, Boolean(compared?.error))
  const request = compareWith
    ? `${scmRepoRouteKey(repo)}\0${headRef ?? ''}\0${compareWith.id}\0${refs}\0${refreshRevision}`
    : null
  // Folded node or pane: no reads; the last comparison stays until the request changes.
  const active = request !== null && expanded && !collapsed
  const listing =
    working && !working.blockedReason && compareWith
      ? `${scmRepoRouteKey(working.repo)}\0${compareWith.id}`
      : null
  const listRequest = listing && request ? `${listing}\0${request}\0${working?.revision}` : null
  const shownOpenings = useRef(openings)
  const latest = useRef({ repo, compared, working, listed })
  useEffect(() => {
    latest.current = { repo, compared, working, listed }
  })

  useEffect(() => {
    if (!active || !request || !compareWith || latest.current.compared?.request === request) {
      return
    }
    let current = true
    void Promise.resolve()
      .then(() =>
        getRuntimeGitBranchCompare(
          scmRepoGitContext(latest.current.repo),
          compareWith.id,
          'interactive',
          headRef
        )
      )
      .then(
        (result) => current && setCompared({ request, result, error: null }),
        (error: unknown) =>
          current && setCompared({ request, result: null, error: errorText(error) })
      )
    return () => {
      current = false
    }
  }, [active, compareWith, headRef, request])

  useEffect(() => {
    // Only the user opening the node may start a stopped WSL distro; it also retries a failed list.
    const wakeWslDistro = shownOpenings.current !== openings
    shownOpenings.current = openings
    const worktree = latest.current.working?.repo
    const last = latest.current.listed
    if (
      !active ||
      !listing ||
      !listRequest ||
      !compareWith ||
      !worktree ||
      (last?.request === listRequest && !(wakeWslDistro && last.error))
    ) {
      return
    }
    let current = true
    void Promise.resolve()
      .then(() =>
        getRuntimeGitRefWorkingTreeChanges(scmRepoGitContext(worktree), compareWith.id, {
          wakeWslDistro
        })
      )
      .then(
        (result) =>
          current && setListed({ request: listRequest, base: listing, result, error: null }),
        (error: unknown) =>
          current &&
          setListed({ request: listRequest, base: listing, result: null, error: errorText(error) })
      )
    return () => {
      current = false
    }
  }, [active, compareWith, listing, listRequest, openings])

  const shown = compared?.request === request ? compared : null
  const summary = shown?.result?.summary ?? null
  const shownList = listing && listed?.base === listing ? listed : null
  const workingTooLarge = shownList?.result?.tooLarge
  const workingFailure =
    shownList?.error ??
    (workingTooLarge
      ? t(
          'sourceControl.refWorkingTree.tooLarge',
          'Too many changed files ({{count}}) to list over this connection.',
          { count: workingTooLarge.entryCount }
        )
      : null)
  const { openCommittedDiff } = useScmViewRowOpening(repo, summary)

  const pick = (ref: CommitsPickedRef): void => {
    setPickerOpen(false)
    setCompareWith(ref)
    setExpanded(true)
    setOpenings(openings + 1)
  }
  const withPicker = (row: React.ReactNode): React.JSX.Element => (
    <CommitsRefPicker repo={repo} open={pickerOpen} onOpenChange={setPickerOpen} onPick={pick}>
      {row}
    </CommitsRefPicker>
  )
  const graph = graphLanes && <ScmCommitGraphContinuation lanes={graphLanes} />
  const nodeId = nodeKey === undefined ? 'compare' : JSON.stringify(['compare', nodeKey])
  if (!compareWith) {
    return withPicker(
      <ScmViewTreeRow
        nodeId={nodeId}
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

  const commitCounts = {
    behind: summary?.commitsBehind ?? 0,
    ahead: summary?.commitsAhead ?? 0
  }
  // Working: the files are counted from the working-tree list; the commits stay ref ↔ ref.
  const fileCount = working
    ? shownList?.result && !workingTooLarge
      ? shownList.result.entries.length
      : null
    : (summary?.changedFiles ?? null)
  const counts =
    summary?.status !== 'ready'
      ? undefined
      : fileCount === null
        ? t('sourceControl.views.compareCommitCounts', '{{behind}}↓ {{ahead}}↑', commitCounts)
        : t('sourceControl.views.compareCounts', '{{files}} files · {{behind}}↓ {{ahead}}↑', {
            files: fileCount,
            ...commitCounts
          })
  const changeLabel = t('sourceControl.views.compareChange', 'Compare with Another Ref')
  const clearLabel = t('sourceControl.views.compareClear', 'Clear Comparison')
  let body: React.ReactNode = null
  if (expanded) {
    const failure =
      (working ? workingFailure : null) ??
      shown?.error ??
      (summary && summary.status !== 'ready' && summary.status !== 'loading'
        ? (summary.errorMessage ?? summary.status)
        : null)
    const workingResult = shownList?.result
    body = working?.blockedReason ? (
      <div
        data-testid="scm-commits-compare-blocked"
        className="py-1 pr-3 text-2xs text-muted-foreground"
        style={{ paddingLeft: 20 + (depth + 1) * SCM_VIEW_INDENT_PX }}
      >
        {working.blockedReason}
      </div>
    ) : failure ? (
      <div
        className="py-1 pr-3 text-2xs text-destructive"
        style={{ paddingLeft: 20 + (depth + 1) * SCM_VIEW_INDENT_PX }}
      >
        {failure}
      </div>
    ) : working ? (
      <div
        data-testid="scm-commits-compare-files"
        style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}
      >
        <GitHistoryCommitFiles
          selectionPrefix={JSON.stringify(['compare-working', nodeKey ?? '', compareWith.id])}
          state={
            workingResult
              ? { status: 'ready', entries: workingResult.entries }
              : { status: 'loading' }
          }
          onOpenFile={(entry, event) => {
            if (workingResult) {
              const ref = compareWith.id
              working.onOpenFile(
                entry,
                { ref, label: compareWith.name, commitOid: workingResult.commitOid },
                event
              )
            }
          }}
        />
      </div>
    ) : (
      <div
        data-testid="scm-commits-compare-files"
        style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}
      >
        <GitHistoryCommitFiles
          selectionPrefix={JSON.stringify([
            'compare',
            nodeKey ?? '',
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
          nodeId={nodeId}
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
          onActivate={() => {
            setExpanded(!expanded)
            if (!expanded) {
              setOpenings(openings + 1)
            }
          }}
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
