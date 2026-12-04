import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '@/i18n/use-translate'
import { SourceControlBranchContextRow } from '../../panel/branch-context-row'
import {
  resolveSourceControlDisplayedBaseRef,
  formatSourceControlRefLabel
} from '../../panel/branch-context-stats'
import { renderSourceControlReviewControl } from '../../panel/header-toolbar'
import { SourceControlPanelBody } from '../../panel/panel-ready'
import { useSectionOnScreen } from '../../panel/section-viewport-presence'
import { useSourceControlPanelModel } from '../../panel/use-panel-model'
import { SourceControlScopeProvider, useSourceControlScope } from '../../panel/worktree-scope'
import { openGitGraph } from '@/lib/source-control/graph/git-graph-tab'
import { useGitGraphSupport } from '../../sync/git-graph-open-button'
import { useScmRepoStatusBar } from '../../../../status-bar/use-scm-repo-status-bar'
import { ScmWriteGateProvider, useScmWriteGate } from '../repos/scm-write-gate'
import type { ScmRepo } from '../repos/scm-repo-types'
import {
  ScmChangesExpansionContext,
  useScmChangesPaneState,
  useScmChangesRepoExpansion
} from './scm-changes-context'
import { ScmChangesRepoRow } from './scm-changes-repo-row'
import { isScmChangesRepoSectionActive } from './scm-changes-repo-active'
import {
  allScopeDetail,
  uncommittedScopeDetail,
  type ScmChangesScopeMenuData
} from './scm-changes-scope-menu'
import { useScmChangesModel, type ScmChangesModel } from './use-scm-changes-model'
import { summarizeChangeScopeEntries } from '../../panel/change-scope'
import {
  focusScmCommitInput,
  registerScmChangesNode,
  registerScmCommitRunner
} from './scm-changes-commit-requests'
import { useLatest } from './use-latest'

/** Portals the repo's header controls into its row (several repos) or the pane title (one). */
function ScmChangesBodyHeader({
  repo,
  model,
  slot,
  single
}: {
  repo: ScmRepo
  model: ScmChangesModel
  slot: HTMLElement | null
  single: boolean
}): React.JSX.Element | null {
  const pane = useScmChangesPaneState()
  const { writable } = useScmWriteGate()
  const latest = useRef(model)
  useLayoutEffect(() => {
    latest.current = model
  })
  const publish = single ? (pane?.publishMenu ?? null) : null
  const refreshDisabled = !model.branchSummary || model.branchSummary.status === 'loading'
  const notes = model.diffCommentCount
  useEffect(() => {
    if (!publish) {
      return
    }
    publish({
      onChangeBaseRef: () => latest.current.setBaseRefDialogOpen(true),
      onRefreshBranchCompare: () => void latest.current.refreshBranchCompare(),
      branchCompareRefreshDisabled: refreshDisabled,
      diffCommentCount: notes,
      onExpandNotes: () => latest.current.setDiffCommentsExpanded(true)
    })
    return () => publish(null)
  }, [notes, publish, refreshDisabled])

  if (!slot) {
    return null
  }
  const review = repo.supportsHostedReview
    ? renderSourceControlReviewControl({
        hostedReview: model.hostedReview,
        suppressedGitHubPRNumber:
          model.suppressedGitHubPRState?.status === 'matched'
            ? model.suppressedGitHubPRState.number
            : null,
        visibleCreatePrHeaderAction: model.visibleCreatePrHeaderAction,
        isCreatePrIntentInFlight: model.isCreatePrIntentInFlight,
        isCreatingPr: model.isCreatingPr || model.prGenerating,
        onCreatePrHeaderClick: model.handleCreatePrHeaderClick,
        onOpenHostedReviewInChecks: model.openHostedReviewInChecks,
        onRelinkSuppressedGitHubPR: model.handleRelinkSuppressedGitHubPR
      })
    : null
  return createPortal(
    // Creating or relinking a review writes; opening an existing one only reads.
    <fieldset disabled={!writable && !model.hostedReview} className="contents">
      {review}
    </fieldset>,
    slot
  )
}

function ScmChangesRepoSection({
  repo,
  single,
  expanded,
  onToggle,
  onExpand,
  onRefresh
}: {
  repo: ScmRepo
  single: boolean
  expanded: boolean
  onToggle: () => void
  onExpand: () => void
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const pane = useScmChangesPaneState()
  const statusBar = useScmRepoStatusBar(repo)
  const model = useScmChangesModel(useSourceControlPanelModel(), repo, statusBar)
  const [rowSlot, setRowSlot] = useState<HTMLSpanElement | null>(null)
  const { activeRepo, activeWorktree, isFolder, worktreePath } = model
  const ready = activeRepo && activeWorktree && worktreePath && !isFolder
  const latestModel = useLatest(model)
  const expandRef = useLatest(onExpand)
  const placementWorkspaceId = useSourceControlScope()?.placementWorkspaceId
  const canCommit = expanded && Boolean(ready)
  // The pane's Scope submenu reads this repo's live counts and history while it is open.
  const menuOpen = model.changeScopeMenuOpen
  // Probe with the body it used to share, plus while the Scope submenu is open for a collapsed node.
  const graphSupport = useGitGraphSupport(
    repo.worktreeId,
    expanded || menuOpen,
    repo.executionHostId
  )
  const branchSummary = model.branchSummary
  const branchReady = branchSummary?.status === 'ready'
  const allSummary = useMemo(
    () =>
      menuOpen
        ? summarizeChangeScopeEntries(
            branchReady ? [...model.entries, ...model.branchEntries] : model.entries
          )
        : null,
    [menuOpen, branchReady, model.entries, model.branchEntries]
  )
  const uncommittedSummary = useMemo(
    () => (menuOpen ? summarizeChangeScopeEntries(model.entries) : null),
    [menuOpen, model.entries]
  )
  const refreshGitHistory = model.refreshGitHistory
  const setChangeScope = model.setChangeScope
  const setChangeScopeMenuOpen = model.setChangeScopeMenuOpen
  const scopeMenuData = useMemo<ScmChangesScopeMenuData>(() => {
    const allDetail = !allSummary
      ? ''
      : branchSummary?.status === 'no-merge-base' && branchSummary.baseRef === model.compareBaseRef
        ? t(
            'auto.components.right.sidebar.SourceControl.scopeNoSharedHistory',
            'No shared history with {{ref}}',
            { ref: formatSourceControlRefLabel(branchSummary.baseRef) }
          )
        : allScopeDetail(t, allSummary.files, branchReady ? (branchSummary.commitsAhead ?? 0) : 0)
    return {
      scope: model.changeScope,
      onScopeChange: setChangeScope,
      menuOpen,
      onOpenChange: setChangeScopeMenuOpen,
      baseRef: branchSummary?.baseRef ?? null,
      onChangeBaseRef: () => {
        // The base ref dialog lives in the repo body, which a collapsed node has not mounted.
        expandRef.current()
        latestModel.current.setBaseRefDialogOpen(true)
      },
      allDetail,
      uncommittedDetail: uncommittedSummary
        ? uncommittedScopeDetail(t, uncommittedSummary.files)
        : '',
      historyContextKey: model.gitHistoryContextKey,
      historyState: model.gitHistoryState,
      graphSupported: graphSupport.support === true,
      onOpenGitGraph: () => {
        void openGitGraph(repo.worktreeId, undefined, placementWorkspaceId, repo.executionHostId)
      },
      onRetry: () => void refreshGitHistory({ wakeWslDistro: true })
    }
  }, [
    allSummary,
    uncommittedSummary,
    branchSummary,
    branchReady,
    menuOpen,
    model.changeScope,
    model.compareBaseRef,
    model.gitHistoryContextKey,
    model.gitHistoryState,
    setChangeScope,
    setChangeScopeMenuOpen,
    refreshGitHistory,
    graphSupport.support,
    expandRef,
    latestModel,
    placementWorkspaceId,
    repo.worktreeId,
    repo.executionHostId,
    t
  ])
  const publishScopeMenu = pane?.publishScopeMenu ?? null
  useEffect(() => {
    publishScopeMenu?.(repo.key, scopeMenuData)
  }, [publishScopeMenu, repo.key, scopeMenuData])
  useEffect(() => () => publishScopeMenu?.(repo.key, null), [publishScopeMenu, repo.key])
  useEffect(() => {
    if (!canCommit) {
      return
    }
    // Repositories row "Commit" items: an empty message sends the user to the input instead.
    return registerScmCommitRunner(repo.key, (kind) => {
      const current = latestModel.current
      if (kind !== 'commit_amend' && !current.commitMessage.trim()) {
        focusScmCommitInput(repo.key)
        return
      }
      current.handleActionInvoke(kind)
      if (kind === 'commit_amend') {
        focusScmCommitInput(repo.key)
      }
    })
  }, [canCommit, latestModel, repo.key])
  // Only with a displayable base, as the row itself once required.
  const branchContext = resolveSourceControlDisplayedBaseRef(
    model.branchSummary,
    model.compareBaseRef
  ) ? (
    <div className="px-3 py-1">
      <SourceControlBranchContextRow
        summary={model.branchSummary}
        compareBaseRef={model.compareBaseRef}
        headDisplay={model.gitIdentityDisplay}
        branchLineTotal={model.branchLineTotal}
        onRetry={() => void model.refreshBranchCompare()}
      />
    </div>
  ) : null
  return (
    <>
      {single ? null : (
        <ScmChangesRepoRow
          repo={repo}
          model={model}
          statusBar={statusBar}
          expanded={expanded}
          onToggle={onToggle}
          onExpand={onExpand}
          onRefresh={onRefresh}
          slotRef={setRowSlot}
        />
      )}
      {!expanded ? null : ready ? (
        <SourceControlPanelBody
          activeRepo={activeRepo}
          activeWorktree={activeWorktree}
          currentWorktreeId={activeWorktree.id}
          model={model}
          worktreePath={worktreePath}
          branchContext={branchContext}
          changesPane={{
            continueAction: model.continueAction,
            sequencerRecovery: model.sequencerRecovery
          }}
          header={
            <ScmChangesBodyHeader
              repo={repo}
              model={model}
              slot={single ? (pane?.titleSlot ?? null) : rowSlot}
              single={single}
            />
          }
        />
      ) : (
        <div className="px-4 py-2 text-xs text-muted-foreground">
          {isFolder
            ? t(
                'auto.components.right.sidebar.SourceControl.e131cd7128',
                'Source Control is only available for Git repositories'
              )
            : t(
                'auto.components.right.sidebar.SourceControl.c07b236287',
                'Select a workspace to view changes'
              )}
        </div>
      )}
    </>
  )
}

/**
 * One repository in the Changes pane. Several repos each get a collapsible node; a lone repo shows
 * its body directly. A node's Git and review work runs only while it is expanded and on screen,
 * or while the pane's Scope menu targets it.
 */
export function ScmChangesRepoNode({
  repo,
  single,
  persistKey,
  scopeMenuOpen,
  onRefresh
}: {
  repo: ScmRepo
  single: boolean
  persistKey: string | null
  scopeMenuOpen: boolean
  onRefresh: (repo: ScmRepo) => void
}): React.JSX.Element {
  const pane = useScmChangesPaneState()
  const { collapsed, setCollapsed, expansion } = useScmChangesRepoExpansion(persistKey, repo.key)
  const expanded = single || !collapsed
  const [sectionRef, onScreen] = useSectionOnScreen(pane?.scroller ?? null)
  const expand = useLatest(() => setCollapsed(false))
  useEffect(() => registerScmChangesNode(repo.key, () => expand.current()), [expand, repo.key])
  const section = (
    <ScmChangesExpansionContext.Provider value={expansion}>
      <ScmChangesRepoSection
        repo={repo}
        single={single}
        expanded={expanded}
        onToggle={() => setCollapsed(!collapsed)}
        onExpand={() => setCollapsed(false)}
        onRefresh={() => onRefresh(repo)}
      />
    </ScmChangesExpansionContext.Provider>
  )
  return (
    <section ref={sectionRef} data-scm-changes-repo={repo.key}>
      <ScmWriteGateProvider repo={repo}>
        {repo.scope ? (
          <SourceControlScopeProvider
            owner={repo.scope}
            active={isScmChangesRepoSectionActive(expanded, onScreen, scopeMenuOpen)}
          >
            {section}
          </SourceControlScopeProvider>
        ) : (
          section
        )}
      </ScmWriteGateProvider>
    </section>
  )
}
