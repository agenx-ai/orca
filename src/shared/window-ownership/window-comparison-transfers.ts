import type {
  OwnershipComparisonTransfer,
  OwnershipReleaseRequest
} from './window-ownership-contracts'
import type { FileComparisonTransfer } from '../editor/views/editor-tab-view-types'
import type { WorkspaceIdentity } from './window-claims'
import { parseExecutionHostId } from '../execution-host/execution-host'
import {
  getExecutionHostIdFromWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity
} from '../worktree/host-qualified-identity'
import type { PublishedTab } from '../workspace-layout/published-layout/workspace-layout-published'
import type { WorkspaceLayoutStreamFrame } from '../workspace-layout/published-layout/workspace-layout-stream-frames'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function comparisonsInRelease(
  raw: unknown,
  request: OwnershipReleaseRequest,
  ownsTab: (workspace: WorkspaceIdentity, tabId: string) => boolean
): OwnershipComparisonTransfer[] {
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.filter((entry): entry is OwnershipComparisonTransfer => {
    if (
      !isRecord(entry) ||
      typeof entry.workspace !== 'string' ||
      typeof entry.tabId !== 'string'
    ) {
      return false
    }
    const workspace = request.workspaces.find((key) => key === entry.workspace)
    return Boolean(
      workspace &&
      (!request.tabIds || request.tabIds.includes(entry.tabId)) &&
      isRecord(entry.sides) &&
      isRecord(entry.sides.left) &&
      isRecord(entry.sides.right) &&
      ownsTab(workspace, entry.tabId)
    )
  })
}

// Only desktop window streams get the release snapshot, after their ownership filtering.
export class WindowComparisonTransfers {
  private sequence = 0
  private readonly releases = new Map<
    string,
    { source: string; sequence: number; comparisons: OwnershipComparisonTransfer[] }
  >()

  prepare(
    request: OwnershipReleaseRequest,
    source: string,
    groups: { ownerOfTab(ws: WorkspaceIdentity, tabId: string): string }
  ): (raw: unknown) => void {
    return (raw) => {
      const comparisons = comparisonsInRelease(
        raw,
        request,
        (ws, tabId) => groups.ownerOfTab(ws, tabId) === source
      )
      if (comparisons.length > 0) {
        this.releases.set(request.transferId, { source, sequence: ++this.sequence, comparisons })
      }
    }
  }

  clear(): void {
    this.releases.clear()
  }

  forget(id: string): void {
    this.releases.delete(id)
  }

  private delivered(workspace: WorkspaceIdentity, tabId: string): void {
    for (const [id, release] of this.releases) {
      release.comparisons = release.comparisons.filter(
        (entry) => entry.workspace !== workspace || entry.tabId !== tabId
      )
      if (release.comparisons.length === 0) {
        this.forget(id)
      }
    }
  }

  project(
    frame: WorkspaceLayoutStreamFrame,
    windowKey: string,
    environmentId: string | undefined
  ): WorkspaceLayoutStreamFrame {
    if (this.releases.size === 0) {
      return frame
    }
    const byWorkspace = new Map<
      string,
      Map<string, { entry: OwnershipComparisonTransfer; sequence: number; source: string } | null>
    >()
    for (const { source, sequence, comparisons } of this.releases.values()) {
      for (const entry of comparisons) {
        const { workspace, tabId } = entry
        const host = parseExecutionHostId(getExecutionHostIdFromWorktreeHostIdentity(workspace))
        if ((host?.kind === 'runtime' ? host.environmentId : undefined) !== environmentId) {
          continue
        }
        const key = getWorktreeIdFromHostIdentity(workspace)
        const tabs = byWorkspace.get(key) ?? new Map()
        tabs.set(tabId, source === windowKey ? null : { entry, sequence, source })
        byWorkspace.set(key, tabs)
      }
    }
    const sideForWindow = ({ handoffBase, ...side }: FileComparisonTransfer['left']) =>
      handoffBase?.windowKey === windowKey ? { ...side, handoffBase } : side
    const projectTabs = <T extends Pick<PublishedTab, 'id' | 'editorView'>>(
      key: string,
      tabs: T[]
    ): T[] => {
      const transfers = byWorkspace.get(key)
      return transfers
        ? tabs.map((tab) => {
            const transfer = transfers.get(tab.id)
            if (
              !transfer ||
              tab.editorView?.view.mode !== 'diff' ||
              !tab.editorView.view.fileComparison
            ) {
              return tab
            }
            // Paired workspaces can subscribe after the receiving window is locally ready.
            const { entry, sequence, source } = transfer
            this.delivered(entry.workspace, tab.id)
            return {
              ...tab,
              fileComparisonTransfer: {
                sequence,
                sourceWindowKey: source,
                sides: {
                  left: sideForWindow(entry.sides.left),
                  right: sideForWindow(entry.sides.right)
                }
              }
            }
          })
        : tabs
    }
    const projectLayout = <T extends { key: string; layout: { tabs: PublishedTab[] } }>(
      entry: T
    ): T => ({
      ...entry,
      layout: { ...entry.layout, tabs: projectTabs(entry.key, entry.layout.tabs) }
    })
    switch (frame.type) {
      case 'workspace':
        return projectLayout(frame)
      case 'snapshot':
        return { ...frame, workspaces: frame.workspaces.map(projectLayout) }
      case 'records':
        return {
          ...frame,
          workspaces: frame.workspaces.map((change) => {
            if (change.change === 'layout') {
              return projectLayout(change)
            }
            const set = change.change === 'records' ? change.tabs?.set : undefined
            return change.change === 'records' && set
              ? { ...change, tabs: { ...change.tabs, set: projectTabs(change.key, set) } }
              : change
          })
        }
      case 'end':
      case 'removed':
        return frame
    }
  }
}

export const windowComparisonTransfers = new WindowComparisonTransfers()
