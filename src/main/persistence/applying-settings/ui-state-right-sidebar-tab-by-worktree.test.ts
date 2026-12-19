import { expect, it } from 'vitest'
import { getDefaultOnboardingState } from '../../../shared/onboarding/onboarding-defaults'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import type { PersistedUIState } from '../../../shared/orca-profiles/persisted-ui-state-types'
import { normalizeLoadedUiState } from '../loading-store/profile-loading/normalize-loaded-ui-state'
import { getPersistedUI } from './ui-state-read'
import { updatePersistedUI } from './ui-state-update'

const DIRTY_MAP = JSON.parse(
  '{"__proto__":"explorer","constructor":"vault","prototype":"ports","":"explorer","wt-a":"source-control","wt-b":"search","wt-c":"bot-activity","wt-d":"plugin:samples.alpha/panel","wt-e":"bogus"}'
) as NonNullable<PersistedUIState['rightSidebarTabByWorktree']>

const NORMALIZED_MAP = {
  'wt-a': 'source-control',
  'wt-b': 'explorer',
  'wt-d': 'plugin:samples.alpha/panel'
}

it('normalizes the per-worktree right sidebar tab map on read and update', () => {
  const state = getDefaultPersistedState('/profile')
  state.ui.rightSidebarTabByWorktree = DIRTY_MAP
  const read = () => getPersistedUI(state, state.ui.activeView)
  expect(read().rightSidebarTabByWorktree).toEqual(NORMALIZED_MAP)

  const update = (updates: Partial<PersistedUIState>) =>
    updatePersistedUI(
      {
        state,
        removeRetainedBlob: () => {},
        setActiveView: () => false,
        getUI: () => state.ui,
        scheduleSave: () => {},
        notifyUIChanged: () => {}
      },
      updates
    )

  // Unrelated updates still sanitize the previous dirty map instead of writing it back.
  update({ statusBarVisible: true })
  expect(state.ui.rightSidebarTabByWorktree).toEqual(NORMALIZED_MAP)

  state.ui.rightSidebarTabByWorktree = DIRTY_MAP
  update({ rightSidebarTabByWorktree: DIRTY_MAP })
  expect(state.ui.rightSidebarTabByWorktree).toEqual(NORMALIZED_MAP)

  update({ rightSidebarTabByWorktree: { 'wt-x': 'vault' } })
  expect(state.ui.rightSidebarTabByWorktree).toEqual({ 'wt-x': 'vault' })
})

it('normalizes the map when loading a profile', () => {
  const parsed = getDefaultPersistedState('/profile')
  parsed.ui.rightSidebarTabByWorktree = DIRTY_MAP
  const normalized = normalizeLoadedUiState(
    parsed,
    getDefaultPersistedState('/profile'),
    getDefaultOnboardingState(),
    false,
    false,
    () => {}
  )
  expect(normalized.rightSidebarTabByWorktree).toEqual(NORMALIZED_MAP)
})
