import type {
  ActiveRightSidebarTab,
  RightSidebarTab
} from '../../../../../shared/ui-chrome/ui-chrome-types'
import { physicalWorkspaceOf } from '../../../../../shared/workspace/identity/person-workspace-key'

export type RightSidebarTabByWorktree = Record<string, ActiveRightSidebarTab>

export function isBotRightSidebarTab(tab: string): boolean {
  return tab.startsWith('bot-')
}

/** A workspace's saved tab under its physical workspace key (a person's workspace shares its Home folder). */
export function savedRightSidebarTabForWorktree<T extends RightSidebarTab>(
  map: Readonly<Record<string, T>> | undefined,
  worktreeId: string | null | undefined
): T | undefined {
  return worktreeId ? map?.[physicalWorkspaceOf(worktreeId)] : undefined
}

/** The workspace tab behind a bot page's tab, or null while a bot tab stands in for it. */
export function currentWorkspaceRightSidebarTab(state: {
  rightSidebarTab: ActiveRightSidebarTab
  rightSidebarTabBeforeBots: ActiveRightSidebarTab | null
}): ActiveRightSidebarTab | null {
  const tab = state.rightSidebarTabBeforeBots ?? state.rightSidebarTab
  return isBotRightSidebarTab(tab) ? null : tab
}

/** Records a workspace tab for a worktree; returns the same map when skipped or unchanged. */
export function withRightSidebarTabForWorktree(
  map: RightSidebarTabByWorktree | undefined,
  worktreeId: string | null | undefined,
  tab: ActiveRightSidebarTab
): RightSidebarTabByWorktree | undefined {
  if (!worktreeId || isBotRightSidebarTab(tab)) {
    return map
  }
  const key = physicalWorkspaceOf(worktreeId)
  if (map?.[key] === tab) {
    return map
  }
  return { ...map, [key]: tab }
}

/** A bot page's tab belongs to the bot, so recording workspace tabs skips the map while it stands in. */
export function withWorkspaceRightSidebarTabForWorktree(
  state: {
    rightSidebarTabByWorktree: RightSidebarTabByWorktree
    rightSidebarTabBeforeBots: ActiveRightSidebarTab | null
  },
  worktreeId: string | null | undefined,
  tab: ActiveRightSidebarTab
): RightSidebarTabByWorktree {
  return state.rightSidebarTabBeforeBots === null
    ? (withRightSidebarTabForWorktree(state.rightSidebarTabByWorktree, worktreeId, tab) ??
        state.rightSidebarTabByWorktree)
    : state.rightSidebarTabByWorktree
}

/** Resolves the workspace tab and saved map when switching the active worktree; a bot page's tab stands in behind the workspace choice. */
export function resolveWorktreeRightSidebarTabSwitch(
  state: {
    activeWorktreeId: string | null
    rightSidebarTab: ActiveRightSidebarTab
    rightSidebarTabBeforeBots: ActiveRightSidebarTab | null
    rightSidebarTabByWorktree: RightSidebarTabByWorktree
  },
  worktreeId: string
): {
  switchingWorktree: boolean
  rightSidebarTab: ActiveRightSidebarTab
  rightSidebarTabByWorktree: RightSidebarTabByWorktree
} {
  const switchingWorktree = state.activeWorktreeId !== worktreeId
  if (!switchingWorktree) {
    return {
      switchingWorktree,
      rightSidebarTab: state.rightSidebarTab,
      rightSidebarTabByWorktree: state.rightSidebarTabByWorktree
    }
  }
  const currentWorkspaceTab = currentWorkspaceRightSidebarTab(state)
  const rightSidebarTabByWorktree =
    state.activeWorktreeId && currentWorkspaceTab
      ? (withRightSidebarTabForWorktree(
          state.rightSidebarTabByWorktree,
          state.activeWorktreeId,
          currentWorkspaceTab
        ) ?? state.rightSidebarTabByWorktree)
      : state.rightSidebarTabByWorktree
  return {
    switchingWorktree,
    rightSidebarTab: resolveRightSidebarTabForWorktree(
      rightSidebarTabByWorktree,
      worktreeId,
      currentWorkspaceTab
    ),
    rightSidebarTabByWorktree
  }
}

/** Saves the leaving workspace's tab and restores its workspace choice when the active worktree is cleared. */
export function clearRightSidebarTabForWorktree(state: {
  activeWorktreeId: string | null
  rightSidebarTab: ActiveRightSidebarTab
  rightSidebarTabBeforeBots: ActiveRightSidebarTab | null
  rightSidebarTabByWorktree: RightSidebarTabByWorktree
}): {
  rightSidebarTab?: ActiveRightSidebarTab
  rightSidebarTabByWorktree?: RightSidebarTabByWorktree
  rightSidebarTabBeforeBots?: ActiveRightSidebarTab | null
} {
  const currentWorkspaceTab = state.activeWorktreeId ? currentWorkspaceRightSidebarTab(state) : null
  const nextRightSidebarTabByWorktree =
    state.activeWorktreeId && currentWorkspaceTab
      ? (withRightSidebarTabForWorktree(
          state.rightSidebarTabByWorktree,
          state.activeWorktreeId,
          currentWorkspaceTab
        ) ?? state.rightSidebarTabByWorktree)
      : state.rightSidebarTabByWorktree
  return {
    ...(currentWorkspaceTab && currentWorkspaceTab !== state.rightSidebarTab
      ? { rightSidebarTab: currentWorkspaceTab }
      : {}),
    ...(nextRightSidebarTabByWorktree !== state.rightSidebarTabByWorktree
      ? { rightSidebarTabByWorktree: nextRightSidebarTabByWorktree }
      : {}),
    ...(state.rightSidebarTabBeforeBots !== null ? { rightSidebarTabBeforeBots: null } : {})
  }
}

/** Restores the saved tab for a worktree, falling back to the current workspace tab. */
export function resolveRightSidebarTabForWorktree(
  map: RightSidebarTabByWorktree | undefined,
  worktreeId: string,
  currentWorkspaceTab: ActiveRightSidebarTab | null
): ActiveRightSidebarTab {
  return savedRightSidebarTabForWorktree(map, worktreeId) ?? currentWorkspaceTab ?? 'explorer'
}
