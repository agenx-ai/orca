import { useMemo } from 'react'
import { create } from 'zustand'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { getActiveSidebarWorkspaceId } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  scmLayoutScopeKey
} from './scm-layout-persistence'

/** single = plain click; toggle = Ctrl/Cmd+click; range = Shift+click from the anchor. */
export type ScmSelectMode = 'single' | 'toggle' | 'range'

/** The active workspace (`key`) and, once its host is known, its layout persistence scope. */
export type ScmViewScope = { key: string; persistKey: string | null }

function activeWorkspaceScope(state: AppState): ScmViewScope | null {
  const workspaceId = getActiveSidebarWorkspaceId(state.activeWorkspaceKey, state.activeWorktreeId)
  if (!workspaceId) {
    return null
  }
  // Folder workspaces resolve their own executionHostId; an unknown host never falls back to local.
  const hostId = getKnownExecutionHostIdForWorktree(state, workspaceId)
  return {
    key: `${hostId ?? ''}\0${workspaceId}`,
    persistKey: hostId ? scmLayoutScopeKey(hostId, workspaceId) : null
  }
}

export function selectScmScopeKey(state: AppState): string | null {
  return activeWorkspaceScope(state)?.key ?? null
}

export function selectScmPersistKey(state: AppState): string | null {
  return activeWorkspaceScope(state)?.persistKey ?? null
}

type ScmViewState = {
  /** Workspace the repos belong to; readers compare it with the live one (selectScmScopeKey). */
  scopeKey: string | null
  persistKey: string | null
  repos: readonly ScmRepo[]
  /** The user's choice as persisted; may name repos that are not (yet) listed. */
  requestedSelection: readonly string[]
  requestedActive: string | null
  /** Shift+click range origin; session only. */
  anchorKey: string | null
  publishRepos: (scope: ScmViewScope | null, repos: readonly ScmRepo[]) => void
  /** `orderedKeys` is the visible row order, needed for range selection. */
  selectRepo: (key: string, mode: ScmSelectMode, orderedKeys?: readonly string[]) => void
  /** Makes a listed repository active (keyboard focus) without changing the selection. */
  focusRepo: (key: string) => void
}

export type ScmSelection = { selectedKeys: string[]; activeKey: string | null }

/**
 * Effective selection: requested keys still listed, else the first repo. The active repo is the
 * requested one when listed (it may be outside the selection, like a focused row), else the first
 * selected. An empty list keeps the request untouched so a pending scan cannot erase it.
 */
export function resolveScmSelection(
  repos: readonly Pick<ScmRepo, 'key'>[],
  requestedSelection: readonly string[],
  requestedActive: string | null
): ScmSelection {
  const listed = new Set(repos.map((repo) => repo.key))
  const kept = requestedSelection.filter((key) => listed.has(key))
  const selectedKeys = kept.length > 0 ? kept : repos[0] ? [repos[0].key] : []
  const activeKey =
    requestedActive !== null && listed.has(requestedActive)
      ? requestedActive
      : (selectedKeys[0] ?? null)
  return { selectedKeys, activeKey }
}

function nextSelection(
  current: ScmSelection,
  key: string,
  mode: ScmSelectMode,
  anchorKey: string | null,
  orderedKeys: readonly string[]
): string[] {
  if (mode === 'toggle') {
    if (!current.selectedKeys.includes(key)) {
      return [...current.selectedKeys, key]
    }
    // At least one repository stays selected.
    return current.selectedKeys.length > 1
      ? current.selectedKeys.filter((selected) => selected !== key)
      : current.selectedKeys
  }
  if (mode === 'range') {
    const from = orderedKeys.indexOf(anchorKey ?? current.activeKey ?? key)
    const to = orderedKeys.indexOf(key)
    if (from !== -1 && to !== -1) {
      return orderedKeys.slice(Math.min(from, to), Math.max(from, to) + 1)
    }
  }
  return [key]
}

export const useScmViewStore = create<ScmViewState>((set, get) => ({
  scopeKey: null,
  persistKey: null,
  repos: [],
  requestedSelection: [],
  requestedActive: null,
  anchorKey: null,
  publishRepos: (scope, repos) => {
    const scopeKey = scope?.key ?? null
    if (get().scopeKey === scopeKey) {
      if (get().repos !== repos) {
        set({ repos })
      }
      return
    }
    const persistKey = scope?.persistKey ?? null
    const stored = persistKey ? loadScmWorkspaceLayout(persistKey) : {}
    set({
      scopeKey,
      persistKey,
      repos,
      requestedSelection: stored.selectedRepoKeys ?? [],
      requestedActive: stored.activeRepoKey ?? null,
      anchorKey: null
    })
  },
  selectRepo: (key, mode, orderedKeys) => {
    const state = get()
    if (state.repos.some((repo) => repo.key === key && repo.rootVerified === false)) {
      return
    }
    const current = resolveScmSelection(
      state.repos,
      state.requestedSelection,
      state.requestedActive
    )
    const rangeKeys = (orderedKeys ?? state.repos.map((repo) => repo.key)).filter(
      (candidate) =>
        !state.repos.some((repo) => repo.key === candidate && repo.rootVerified === false)
    )
    const selectedKeys = nextSelection(current, key, mode, state.anchorKey, rangeKeys)
    set({
      requestedSelection: selectedKeys,
      requestedActive: key,
      anchorKey: mode === 'range' ? (state.anchorKey ?? current.activeKey) : key
    })
    if (state.persistKey) {
      saveScmWorkspaceLayout(state.persistKey, {
        selectedRepoKeys: selectedKeys,
        activeRepoKey: key
      })
    }
  },
  focusRepo: (key) => {
    const state = get()
    const listed = state.repos.find((repo) => repo.key === key)
    if (!listed || listed.rootVerified === false || state.requestedActive === key) {
      return
    }
    // Pin the effective selection so a later list change cannot re-derive it from the new focus.
    const { selectedKeys } = resolveScmSelection(
      state.repos,
      state.requestedSelection,
      state.requestedActive
    )
    set({ requestedSelection: selectedKeys, requestedActive: key })
    if (state.persistKey) {
      saveScmWorkspaceLayout(state.persistKey, {
        selectedRepoKeys: selectedKeys,
        activeRepoKey: key
      })
    }
  }
}))

/** The focused repository; null until the panel published this workspace's list. */
export function selectScmActiveRepo(state: ScmViewState): ScmRepo | null {
  const { activeKey } = resolveScmSelection(
    state.repos,
    state.requestedSelection,
    state.requestedActive
  )
  return state.repos.find((repo) => repo.key === activeKey) ?? null
}

/** Published for the workspace that is active now; a panel unmounted since a switch left stale repos. */
function useScmScopeIsLive(): boolean {
  const liveKey = useAppStore(selectScmScopeKey)
  const publishedKey = useScmViewStore((state) => state.scopeKey)
  return publishedKey !== null && publishedKey === liveKey
}

export function useScmActiveRepo(): ScmRepo | null {
  const live = useScmScopeIsLive()
  const repo = useScmViewStore(selectScmActiveRepo)
  return live ? repo : null
}

/** Effective selection, stable while its keys are unchanged; empty for another workspace's list. */
export function useScmSelection(): ScmSelection {
  const live = useScmScopeIsLive()
  // Keys never contain NUL: they join host ids, worktree ids and URI-encoded selectors.
  const signature = useScmViewStore((state) => {
    const { selectedKeys, activeKey } = resolveScmSelection(
      state.repos,
      state.requestedSelection,
      state.requestedActive
    )
    return [activeKey ?? '', ...selectedKeys].join('\0')
  })
  return useMemo(() => {
    if (!live) {
      return { selectedKeys: [], activeKey: null }
    }
    const [activeKey, ...selectedKeys] = signature.split('\0')
    return { selectedKeys, activeKey: activeKey || null }
  }, [live, signature])
}
