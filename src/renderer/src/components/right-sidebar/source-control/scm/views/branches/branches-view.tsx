import { ScmInlineActionProvider, useScmInlineRemotes } from '../scm-inline-action-context'
import React, { useState } from 'react'
import { Folder, FolderOpen } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { FolderBranchCompareDialog } from '../../../folder/folder-branch-compare-dialog'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { readScmRepoSwitchBlocker } from '../../repos/scm-repo-switch-blocker'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewBranches, type ScmViewBranches } from '../use-scm-view-branches'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { settleScmViewWrite } from '../use-scm-view-write'
import { BranchNode } from './branch-node'
import type { BranchNodeActions } from './branch-node-menu'
import { buildBranchTree, type BranchTreeNode } from './branch-tree'
import { useBranchWriteActions } from './use-branch-write-actions'

function useCompareBlockedReason(repo: ScmRepo): string | null {
  const t = useTranslate()
  const supported = useRuntimeTargetCapability(
    repo.target,
    FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY
  )
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStore((state) =>
    environmentId
      ? (state.runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  return supported === false
    ? t(
        'sourceControl.views.branches.compareUpgrade',
        'Update Orca on {{host}} to compare branches.',
        {
          host: hostName ?? environmentId ?? ''
        }
      )
    : null
}

function BranchTreeRows({
  nodes,
  depth,
  openFolders,
  onToggleFolder,
  render
}: {
  nodes: readonly BranchTreeNode[]
  depth: number
  openFolders: ReadonlySet<string>
  onToggleFolder: (path: string) => void
  render: (node: Extract<BranchTreeNode, { kind: 'branch' }>, depth: number) => React.ReactNode
}): React.JSX.Element {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === 'branch') {
          return <React.Fragment key={node.branch.id}>{render(node, depth)}</React.Fragment>
        }
        const open = openFolders.has(node.path)
        const FolderIcon = open ? FolderOpen : Folder
        return (
          <React.Fragment key={`folder:${node.path}`}>
            <ScmViewTreeRow
              nodeId={`folder:${node.path}`}
              data-testid="scm-branch-folder"
              data-folder={node.path}
              depth={depth}
              expanded={open}
              icon={<FolderIcon className="size-3.5 text-muted-foreground" />}
              label={node.name}
              tooltip={node.path}
              onActivate={() => onToggleFolder(node.path)}
            />
            {open ? (
              <BranchTreeRows
                nodes={node.children}
                depth={depth + 1}
                openFolders={openFolders}
                onToggleFolder={onToggleFolder}
                render={render}
              />
            ) : null}
          </React.Fragment>
        )
      })}
    </>
  )
}

function useBranchNodeActions(
  repo: ScmRepo,
  branches: ScmViewBranches,
  onCompareWith: (branch: GitHistoryItemRef) => void,
  writes: ReturnType<typeof useBranchWriteActions>
): BranchNodeActions {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const compareBlockedReason = useCompareBlockedReason(repo)
  const { checkout, compare } = branches
  return {
    merge: writes.merge,
    rebase: writes.rebase,
    push: writes.push,
    fetchBranch: writes.fetchBranch,
    rename: writes.rename,
    remove: writes.remove,
    removeRemote: writes.removeRemote,
    writeBusy: writes.busy,
    switchTo: (branch) => {
      // Menus and hover buttons settle after render; the gate is read again when the switch runs.
      if (!gate.writable || branches.checkoutBranchId !== null || branch.worktreePath) {
        return
      }
      // The picker's checks, on status read now: changes or an agent may have appeared since.
      void checkout(branch, () => readScmRepoSwitchBlocker(t, repo, false)).then(() =>
        settleScmViewWrite(repo)
      )
    },
    compareWithHead: (branch) => {
      if (compareBlockedReason === null) {
        void compare(branch, 'HEAD')
      }
    },
    compareWithUpstream: (branch, upstream) => {
      if (compareBlockedReason === null) {
        void compare(branch, upstream)
      }
    },
    compareWith: onCompareWith,
    switchBusy: branches.checkoutBranchId !== null,
    compareBlockedReason
  }
}

/**
 * Branches view for one repository: local branches as a `/` folder tree with the current branch
 * pinned on top; each branch expands to its commits and those to their files.
 */
export function BranchesView({
  repo,
  refreshRevision,
  depth
}: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const branches = useScmViewBranches(repo, refreshRevision, 'branches')
  const remotes = useScmInlineRemotes(repo, refreshRevision)
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const commitActions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(() => new Set())
  const [comparing, setComparing] = useState<GitHistoryItemRef | null>(null)
  const writes = useBranchWriteActions(repo)
  const actions = useBranchNodeActions(repo, branches, setComparing, writes)
  const { data, state } = branches

  const note = (text: string, tone = 'text-muted-foreground'): React.JSX.Element => (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )
  if (state.status === 'error') {
    return note(state.error, 'text-destructive')
  }
  if (!data) {
    return note(t('sourceControl.views.loading', 'Loading…'))
  }
  if (data.local.length === 0) {
    return note(t('sourceControl.views.branches.noBranches', 'No branches'))
  }
  const tree = buildBranchTree(data.local, data.currentId)
  const toggleFolder = (path: string): void => {
    const next = new Set(openFolders)
    if (!next.delete(path)) {
      next.add(path)
    }
    setOpenFolders(next)
  }
  const content = (
    <div
      data-testid="scm-branches-view"
      data-repo={repo.nested?.relativePath}
      aria-busy={state.status === 'loading' || undefined}
    >
      <BranchTreeRows
        nodes={tree}
        depth={depth}
        openFolders={openFolders}
        onToggleFolder={toggleFolder}
        render={(node, rowDepth) => (
          <BranchNode
            branch={node.branch}
            label={node.label}
            current={node.current}
            depth={rowDepth}
            expanded={branches.expanded.has(node.branch.id)}
            commits={branches.commits[node.branch.id]}
            repo={repo}
            commitActions={commitActions}
            actions={actions}
            onToggle={() => branches.toggleBranch(node.branch)}
            onLoadMore={() => branches.loadMore(node.branch)}
          />
        )}
      />
      {writes.dialog}
      {comparing ? (
        <FolderBranchCompareDialog
          local={data.local}
          remote={data.remote}
          defaultBaseId={data.currentId}
          defaultHeadId={comparing.id}
          busy={branches.comparingRefs}
          onCancel={() => setComparing(null)}
          onCompare={(baseRef, headRef) => {
            void branches.compareRefs(baseRef, headRef).then(() => setComparing(null))
          }}
        />
      ) : null}
    </div>
  )
  return (
    <ScmInlineActionProvider
      repo={repo}
      refreshRevision={refreshRevision}
      remotes={remotes}
      currentBranch={branches.data?.local.find((ref) => ref.id === branches.data?.currentId)}
    >
      {content}
    </ScmInlineActionProvider>
  )
}
