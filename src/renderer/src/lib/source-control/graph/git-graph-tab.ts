import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { captureWorktreeOperationGenerationSnapshot } from '../../workspace/ownership/worktree-operation-generation'
import { useAppStore } from '@/store/index'
import {
  findFirstIndexedWorktree,
  findIndexedWorktreeOwnerForHost
} from '../../workspace/ownership/worktree-runtime-owner-index'
import { findIndexedRepoOwnerForHost } from '../../workspace/ownership/repo-owner-index'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import {
  resolveWorktreeOperationRoute,
  resolveWorktreeOperationRouteForHost,
  type WorktreeOperationRouteState
} from '../../workspace/ownership/worktree-operation-route'
import { openWorkspaceEditorItem } from '@/store/slices/editor/tabs/workspace-editor-item'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { GIT_GRAPH_TAB_CAPABILITY } from '../../../../../shared/source-control/runtime/git-graph-capabilities'
import { FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import { readCachedRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { runtimeEnvironmentSupportsCapabilities } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import {
  getSshTargetIdForExecutionHost,
  normalizeExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  folderNestedRepoId,
  folderNestedRepoPath,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import { folderIdOfSelector } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'

type ScopeState = WorktreeOperationRouteState &
  Pick<ReturnType<typeof useAppStore.getState>, 'repos' | 'worktreesByRepo'>

type SavedTab = Pick<Tab, 'contentType' | 'entityId' | 'executionHostId'>
type GraphTabState = ScopeState & {
  openFiles: readonly Pick<OpenFile, 'id' | 'operationProvenance' | 'runtimeEnvironmentId'>[]
  unifiedTabsByWorktree?: Record<string, readonly SavedTab[]>
}

const GIT_GRAPH_TAB_ID_SUFFIX = '::git-graph'
const GIT_GRAPH_TAB_HOST_SEPARATOR = `${GIT_GRAPH_TAB_ID_SUFFIX}::`

/** Host-qualified: one worktree id can be listed on several hosts, each with its own graph tab. */
export function gitGraphTabId(worktreeId: string, executionHostId: ExecutionHostId | null): string {
  const id = `${worktreeId}${GIT_GRAPH_TAB_ID_SUFFIX}`
  return executionHostId ? `${id}::${executionHostId}` : id
}

/** Null for unqualified ids, which tabs saved before ids carried hosts still use. */
export function gitGraphTabIdHost(tabId: string): ExecutionHostId | null {
  const at = tabId.lastIndexOf(GIT_GRAPH_TAB_HOST_SEPARATOR)
  return at === -1
    ? null
    : normalizeExecutionHostId(tabId.slice(at + GIT_GRAPH_TAB_HOST_SEPARATOR.length))
}

/**
 * Unqualified ids come from before tabs carried hosts; a restored one has no provenance, so its saved
 * tab-bar host or runtime owner names the host, else a sole owner. Never the active selection: the
 * same id on another host would claim it.
 */
export function gitGraphTabHost(
  tab: { tabId: string; worktreeId: string; executionHostId?: ExecutionHostId | undefined },
  state: GraphTabState = useAppStore.getState()
): ExecutionHostId | undefined {
  const file = state.openFiles.find((entry) => entry.id === tab.tabId)
  const savedTabHost = Object.values(state.unifiedTabsByWorktree ?? {})
    .flat()
    .find(
      (entry) => entry.contentType === 'git-graph' && entry.entityId === tab.tabId
    )?.executionHostId
  return (
    gitGraphTabIdHost(tab.tabId) ??
    file?.operationProvenance?.generation.route.executionHostId ??
    savedTabHost ??
    (file?.runtimeEnvironmentId ? toRuntimeExecutionHostId(file.runtimeEnvironmentId) : null) ??
    tab.executionHostId ??
    gitGraphScope(tab.worktreeId, { ...state, activeWorktreeId: null })?.route.executionHostId ??
    undefined
  )
}

/** The open graph tab showing `worktreeId` on `executionHostId`, including an unqualified one on that host. */
export function findOpenGitGraphTabId(
  state: GraphTabState,
  worktreeId: string,
  executionHostId: ExecutionHostId | null
): string | null {
  const id = gitGraphTabId(worktreeId, executionHostId)
  if (state.openFiles.some((file) => file.id === id)) {
    return id
  }
  const unqualifiedId = gitGraphTabId(worktreeId, null)
  return state.openFiles.some((file) => file.id === unqualifiedId) &&
    gitGraphTabHost({ tabId: unqualifiedId, worktreeId }, state) === executionHostId
    ? unqualifiedId
    : null
}

export function gitGraphScopeInputs(state: ReturnType<typeof useAppStore.getState>) {
  return {
    repos: state.repos,
    worktreesByRepo: selectWorktreesByRepo(state),
    detectedWorktreesByRepo: selectDetectedWorktreesByRepo(state),
    folderWorkspaces: selectFolderWorkspaces(state),
    projectGroups: state.projectGroups,
    settings: state.settings,
    runtimeEnvironments: state.runtimeEnvironments,
    runtimeEnvironmentCatalogHydrated: state.runtimeEnvironmentCatalogHydrated,
    removedRuntimeEnvironmentIds: state.removedRuntimeEnvironmentIds,
    restoredRuntimeHostIdByWorkspaceSessionKey: state.restoredRuntimeHostIdByWorkspaceSessionKey,
    activeWorktreeId: state.activeWorktreeId,
    activeWorkspaceExecutionHostId: state.activeWorkspaceExecutionHostId
  }
}

export function useGitGraphScope(worktreeId: string, executionHostId?: ExecutionHostId) {
  const inputs = useAppStore(useShallow(gitGraphScopeInputs))
  return useMemo(
    () => gitGraphScope(worktreeId, inputs, executionHostId),
    [worktreeId, inputs, executionHostId]
  )
}

/** Nested folder repos have no catalog rows; build the same scope from the owning folder workspace. */
function nestedFolderGraphScope(
  worktreeId: string,
  state: ScopeState,
  route: ReturnType<typeof resolveWorktreeOperationRoute>
) {
  const parsed = parseFolderNestedGitSelector(worktreeId)
  if (!parsed || !route?.executionHostId) {
    return null
  }
  const folderId = folderIdOfSelector(parsed.folderSelector)
  // An "Open as Folder" project roots its nested repos at its own catalog worktree.
  const folderPath = folderId
    ? selectFolderWorkspaces(state)?.find((row) => row.id === folderId)?.folderPath
    : findIndexedWorktreeOwnerForHost(
        selectWorktreesByRepo(state),
        parsed.folderSelector,
        route.executionHostId
      )?.path
  if (!folderPath) {
    return null
  }
  const path = folderNestedRepoPath(folderPath, parsed.relativePath)
  const worktree: Worktree = {
    id: worktreeId,
    repoId: folderNestedRepoId(parsed.folderSelector, parsed.relativePath),
    displayName: parsed.relativePath,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    path,
    head: '',
    branch: '',
    isBare: false,
    isMainWorktree: false,
    hostId: route.executionHostId
  }
  return {
    worktree,
    route,
    connectionId: getSshTargetIdForExecutionHost(route.executionHostId),
    target: runtimeTargetForOwnerEnvironment(route.runtimeEnvironmentId)
  }
}

export function gitGraphScope(
  worktreeId: string,
  state: ScopeState = useAppStore.getState(),
  executionHostId?: ExecutionHostId
) {
  const worktrees = selectWorktreesByRepo(state)
  const nested = parseFolderNestedGitSelector(worktreeId)
  // Folder workspaces route nested selectors themselves; a folder project's repos route by its worktree.
  const routeId =
    nested && !folderIdOfSelector(nested.folderSelector) ? nested.folderSelector : worktreeId
  const route = executionHostId
    ? resolveWorktreeOperationRouteForHost(state, routeId, executionHostId)
    : resolveWorktreeOperationRoute(state, routeId)
  const worktree = route?.executionHostId
    ? findIndexedWorktreeOwnerForHost(worktrees, worktreeId, route.executionHostId)
    : findFirstIndexedWorktree(worktrees, worktreeId)
  const repo =
    worktree &&
    route?.executionHostId &&
    findIndexedRepoOwnerForHost(state.repos, worktree.repoId, route.executionHostId)
  if (worktree && route && repo?.kind !== 'folder') {
    return {
      worktree,
      route,
      connectionId: getSshTargetIdForExecutionHost(route.executionHostId),
      target: runtimeTargetForOwnerEnvironment(route.runtimeEnvironmentId)
    }
  }
  return nestedFolderGraphScope(worktreeId, state, route)
}

/** Hosts declaring the graph tab before their Git resolver accepted "Open as Folder" roots for nested
 *  selectors lack files.nestedSelector.v1, which resolves through that same resolver. */
function gitGraphCapabilities(worktreeId: string): RuntimeCapability[] {
  const nested = parseFolderNestedGitSelector(worktreeId)
  return nested && !folderIdOfSelector(nested.folderSelector)
    ? [GIT_GRAPH_TAB_CAPABILITY, FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY]
    : [GIT_GRAPH_TAB_CAPABILITY]
}

// `executionHostId` pins the repo's host where one worktree id is listed on several hosts.
export function gitGraphSupport(
  worktreeId: string,
  executionHostId?: ExecutionHostId
): boolean | null {
  const scope = gitGraphScope(worktreeId, undefined, executionHostId)
  if (!scope) {
    return null
  }
  if (scope.target.kind === 'local') {
    return true
  }
  const { environmentId } = scope.target
  const cached = gitGraphCapabilities(worktreeId).map((capability) =>
    readCachedRuntimeEnvironmentCapability(environmentId, capability)
  )
  return cached.includes(null) ? null : cached.every(Boolean)
}

export async function probeGitGraphSupport(
  worktreeId: string,
  executionHostId?: ExecutionHostId
): Promise<boolean | null> {
  const scope = gitGraphScope(worktreeId, undefined, executionHostId)
  if (!scope) {
    return null
  }
  return scope.target.kind === 'local'
    ? true
    : (
        await runtimeEnvironmentSupportsCapabilities(
          scope.target.environmentId,
          gitGraphCapabilities(worktreeId)
        )
      ).every(Boolean)
}

export function gitGraphUpdateMessage(
  worktreeId: string,
  t: Translate = translate,
  executionHostId?: ExecutionHostId
): string {
  const scope = gitGraphScope(worktreeId, undefined, executionHostId)
  const state = useAppStore.getState()
  const environmentId =
    scope?.target.kind === 'environment' ? scope.target.environmentId : undefined
  const environment =
    scope?.target.kind === 'environment'
      ? state.runtimeEnvironments?.find((entry) => entry.id === environmentId)
      : undefined
  return t('gitGraph.updateHost', 'Update Orca on {{host}} to open the Git Graph', {
    host: environment?.name ?? scope?.route.executionHostId ?? ''
  })
}

export async function openGitGraph(
  worktreeId: string,
  // Lazy so a split is created only when a new tab actually opens.
  resolveTargetGroupId?: () => string | undefined,
  /**
   * The workspace showing the tab, e.g. a folder workspace whose repo card owns this worktree.
   * Nested folder repos default to their folder workspace, like folder commit diffs do.
   */
  placementWorkspaceId: string = parseFolderNestedGitSelector(worktreeId)?.folderSelector ??
    worktreeId,
  // Pins the repo's host where one worktree id is listed on several hosts.
  executionHostId?: ExecutionHostId
): Promise<void> {
  const supported = await probeGitGraphSupport(worktreeId, executionHostId)
  if (!supported) {
    return
  }
  const scope = gitGraphScope(worktreeId, undefined, executionHostId)
  if (!scope) {
    return
  }
  const state = useAppStore.getState()
  const id = gitGraphTabId(worktreeId, scope.route.executionHostId)
  const label = translate('gitGraph.title', 'Git Graph')
  const openId = findOpenGitGraphTabId(state, worktreeId, scope.route.executionHostId)
  if (openId) {
    const placementHasTab =
      state.unifiedTabsByWorktree?.[placementWorkspaceId]?.some(
        (tab) => tab.contentType === 'git-graph' && tab.entityId === openId
      ) ?? false
    const targetGroupId = placementHasTab ? undefined : resolveTargetGroupId?.()
    // Why: the resolver may create the split group, so read state after it runs.
    openWorkspaceEditorItem(
      useAppStore.getState(),
      openId,
      placementWorkspaceId,
      label,
      'git-graph',
      undefined,
      targetGroupId
    )
    return
  }
  state.openFile(
    {
      filePath: id,
      relativePath: label,
      worktreeId,
      runtimeEnvironmentId: scope.route.runtimeEnvironmentId,
      language: 'plaintext',
      operationProvenance: {
        generation: captureWorktreeOperationGenerationSnapshot(scope.route),
        ownershipProjection: 'explicit'
      },
      mode: 'git-graph'
    },
    { reopenId: id, preview: false, targetGroupId: resolveTargetGroupId?.(), placementWorkspaceId }
  )
}
