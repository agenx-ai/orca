import type { AppState } from '@/store/types'

/** The sidebar is open and the tab it actually displays (and mounts) is Source Control. */
export function selectScmPanelVisible(state: AppState): boolean {
  return state.rightSidebarOpen && state.rightSidebarEffectiveTab === 'source-control'
}
