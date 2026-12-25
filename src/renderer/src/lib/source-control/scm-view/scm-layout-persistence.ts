// Pane sizes are per-device cosmetics, so they live in localStorage rather than the profile.
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  DEFAULT_SCM_VIEWS_FILES_LAYOUT,
  isScmViewsFilesLayout,
  type ScmViewsFilesLayout
} from './scm-views-files-layout'

const STORAGE_KEY = 'orca.scm.layout.v1'
const MAX_SCOPES = 200

export type ScmPaneId = 'repositories' | 'changes' | 'views'

const SCM_PANE_IDS: readonly ScmPaneId[] = ['repositories', 'changes', 'views']

/** User choices only; a missing entry falls back to the pane's defaults. */
export type ScmPaneLayoutState = {
  collapsed: Partial<Record<ScmPaneId, boolean>>
  hidden: Partial<Record<ScmPaneId, boolean>>
  /** flex-grow in weight units after a drag; missing panes use their default weight. */
  grow: Partial<Record<ScmPaneId, number>>
}

/** Repositories pane order: scan/attach order, name, or path. */
export type ScmRepoSort = 'discovery' | 'name' | 'path'

export type ScmWorkspaceLayout = {
  panes?: ScmPaneLayoutState
  repoSort?: ScmRepoSort
  /** Rows the Repositories pane fits its height to; 0 lets it be dragged freely. */
  repositoriesVisible?: number
  /** Repository keys shown in Changes (ScmRepo.key); stale keys are ignored on read. */
  selectedRepoKeys?: string[]
  /** Focused repository, which drives the views pane, status bar and Git Graph. */
  activeRepoKey?: string | null
  views?: ScmViewsLayout
  /** Contributors view: count commits on HEAD or on every branch (git.contributors scope). */
  contributorsScope?: 'head' | 'all'
  fileHistory?: ScmFileHistoryLayout
  /** Repositories tree rows the user expanded (true) or collapsed (false), keyed by ScmRepo.key. */
  repositoriesExpanded?: Record<string, boolean>
  /** Pane scroll offsets in px; a pane re-clamps its offset when its content changes. */
  paneScrollTops?: Partial<Record<ScmPaneId, number>>
}

/** File History view: the pinned file (instead of the editor's) and whether to follow renames. */
export type ScmFileHistoryLayout = {
  /** `repoPath` (on `executionHostId`) is the repository the file resolved to when pinned. */
  pinned?: { filePath: string; executionHostId: string | null; repoPath?: string } | null
  /** Absent means on. */
  follow?: boolean
}

/** The views pane's choices; ids are validated by the view registry, not here. */
export type ScmViewsLayout = {
  current?: string
}

type LayoutMap = Record<string, ScmWorkspaceLayout>

/** `workspaceKey` is getActiveSidebarWorkspaceId's result: `folder:<id>` or a worktree id. */
export function scmLayoutScopeKey(executionHostId: ExecutionHostId, workspaceKey: string): string {
  return `${executionHostId}\0${workspaceKey}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readMap(): LayoutMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: loadScmWorkspaceLayout re-checks each scope as unknown.
    return isPlainObject(parsed) ? (parsed as LayoutMap) : {}
  } catch {
    return {}
  }
}

function mapOrEmpty<T>(value: unknown): Partial<Record<ScmPaneId, T>> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only this module writes the key; a hand-edited value only mis-sizes a pane.
  return isPlainObject(value) ? (value as Partial<Record<ScmPaneId, T>>) : {}
}

export function loadScmWorkspaceLayout(scopeKey: string): ScmWorkspaceLayout {
  const layout: unknown = readMap()[scopeKey]
  if (!isPlainObject(layout)) {
    return {}
  }
  const {
    panes,
    selectedRepoKeys,
    activeRepoKey,
    repoSort,
    repositoriesVisible,
    views,
    contributorsScope,
    fileHistory,
    repositoriesExpanded,
    paneScrollTops
  } = layout
  const expandedOverrides = readRepositoriesExpanded(repositoriesExpanded)
  const scrollTops = readPaneScrollTops(paneScrollTops)
  return {
    ...(isPlainObject(panes)
      ? {
          panes: {
            collapsed: mapOrEmpty(panes.collapsed),
            hidden: mapOrEmpty(panes.hidden),
            grow: mapOrEmpty(panes.grow)
          }
        }
      : {}),
    ...(Array.isArray(selectedRepoKeys)
      ? { selectedRepoKeys: selectedRepoKeys.filter((key) => typeof key === 'string') }
      : {}),
    ...(typeof activeRepoKey === 'string' ? { activeRepoKey } : {}),
    ...(repoSort === 'discovery' || repoSort === 'name' || repoSort === 'path' ? { repoSort } : {}),
    ...(typeof repositoriesVisible === 'number' &&
    Number.isInteger(repositoriesVisible) &&
    repositoriesVisible >= 0
      ? { repositoriesVisible }
      : {}),
    ...(isPlainObject(views) ? { views: readViewsLayout(views) } : {}),
    ...(contributorsScope === 'head' || contributorsScope === 'all' ? { contributorsScope } : {}),
    ...(isPlainObject(fileHistory) ? { fileHistory: readFileHistoryLayout(fileHistory) } : {}),
    ...(expandedOverrides !== undefined ? { repositoriesExpanded: expandedOverrides } : {}),
    ...(scrollTops !== undefined ? { paneScrollTops: scrollTops } : {})
  }
}

function readFileHistoryLayout(fileHistory: Record<string, unknown>): ScmFileHistoryLayout {
  const { pinned, follow } = fileHistory
  const pinnedHost = isPlainObject(pinned) ? pinned.executionHostId : undefined
  return {
    ...(isPlainObject(pinned) &&
    typeof pinned.filePath === 'string' &&
    (typeof pinnedHost === 'string' || pinnedHost === null)
      ? {
          pinned: {
            filePath: pinned.filePath,
            executionHostId: pinnedHost,
            ...(typeof pinned.repoPath === 'string' ? { repoPath: pinned.repoPath } : {})
          }
        }
      : {}),
    ...(typeof follow === 'boolean' ? { follow } : {})
  }
}

function readViewsLayout(views: Record<string, unknown>): ScmViewsLayout {
  const { current } = views
  return typeof current === 'string' ? { current } : {}
}

function readRepositoriesExpanded(value: unknown): Record<string, boolean> | undefined {
  if (!isPlainObject(value)) {
    return undefined
  }
  const entries: [string, boolean][] = []
  for (const [key, expanded] of Object.entries(value)) {
    if (typeof expanded === 'boolean') {
      entries.push([key, expanded])
    }
  }
  return Object.fromEntries(entries)
}

function readPaneScrollTops(value: unknown): Partial<Record<ScmPaneId, number>> | undefined {
  if (!isPlainObject(value)) {
    return undefined
  }
  const tops: Partial<Record<ScmPaneId, number>> = {}
  for (const id of SCM_PANE_IDS) {
    const top = value[id]
    if (typeof top === 'number' && Number.isFinite(top) && top >= 0) {
      tops[id] = top
    }
  }
  return tops
}

const DEFAULT_VIEW_STORAGE_KEY = 'orca.scm.views.default'

/** The views pane's default view is device-wide; a workspace's own choice wins over it. */
export function loadScmDefaultView(): string | null {
  try {
    return window.localStorage.getItem(DEFAULT_VIEW_STORAGE_KEY)
  } catch {
    return null
  }
}

export function saveScmDefaultView(viewId: string): void {
  try {
    window.localStorage.setItem(DEFAULT_VIEW_STORAGE_KEY, viewId)
  } catch {
    // Disabled storage keeps the default for this session only.
  }
}

const VIEWS_FILES_LAYOUT_STORAGE_KEY = 'orca.scm.views.filesLayout'

/** The views pane's file layout (auto/list/tree) is device-wide across views and workspaces. */
export function loadScmViewsFilesLayout(): ScmViewsFilesLayout {
  try {
    const stored = window.localStorage.getItem(VIEWS_FILES_LAYOUT_STORAGE_KEY)
    return isScmViewsFilesLayout(stored) ? stored : DEFAULT_SCM_VIEWS_FILES_LAYOUT
  } catch {
    return DEFAULT_SCM_VIEWS_FILES_LAYOUT
  }
}

export function saveScmViewsFilesLayout(layout: ScmViewsFilesLayout): void {
  try {
    window.localStorage.setItem(VIEWS_FILES_LAYOUT_STORAGE_KEY, layout)
  } catch {
    // Disabled storage keeps the preference for this session only.
  }
}

/** Merges `patch` into the scope's layout; the least recently written scopes drop past the cap. */
export function saveScmWorkspaceLayout(scopeKey: string, patch: ScmWorkspaceLayout): void {
  const map = readMap()
  const next = { ...(isPlainObject(map[scopeKey]) ? map[scopeKey] : {}), ...patch }
  delete map[scopeKey]
  map[scopeKey] = next
  const keys = Object.keys(map)
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_SCOPES))) {
    delete map[key]
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // localStorage may be full or disabled; the layout then lasts for this session only.
  }
}
