// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { localAgentInventoryContextKey } from '@/runtime/hosts/preflight/local-preflight-context-key'
import { useAppStore } from '@/store/index'
import { createGlobalSettingsFixture } from '../../../../../../shared/settings/global-settings-test-fixture'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { AgentStatusHooksSetting } from './AgentStatusHooksSetting'

const originalApi = window.api
const setAgentHookEnabled = vi.fn(async () => {})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setAgentHookEnabled.mockClear()
  Object.defineProperty(window, 'api', { value: originalApi, configurable: true, writable: true })
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function show(settings: Partial<GlobalSettings>) {
  Object.defineProperty(window, 'api', {
    value: {
      ...originalApi,
      settings: {
        ...originalApi?.settings,
        getAgentHookRows: async (agents: string[]) =>
          agents.map((agent) => ({ agent, present: agent === 'claude' })),
        setAgentHookEnabled
      }
    },
    configurable: true,
    writable: true
  })
  useAppStore.setState({
    localDetectedAgentIdsByContext: {
      [localAgentInventoryContextKey(undefined, true)]: ['claude', 'codex']
    },
    ensureAllDetectedAgents: async () => []
  })
  const updateSettings = vi.fn()
  render(
    <TooltipProvider>
      <AgentStatusHooksSetting
        settings={createGlobalSettingsFixture(settings)}
        updateSettings={updateSettings}
      />
    </TooltipProvider>
  )
  return updateSettings
}

const switchNames = (): (string | null)[] =>
  screen.getAllByRole('switch').map((entry) => entry.getAttribute('aria-label'))

it('lists a switch per detected agent for a new profile', async () => {
  show({ agentHookAdmission: { version: 3, phase: 'settled' } })
  expect(switchNames()).toEqual(['Agent status hooks'])
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Agent status hooks' })))

  expect(switchNames().sort()).toEqual(['Agent status hooks', 'Claude', 'Codex'])
  expect(screen.getByRole('switch', { name: 'Claude', checked: true })).toBeTruthy()
  await act(async () =>
    fireEvent.click(screen.getByRole('switch', { name: 'Codex', checked: false }))
  )
  expect(setAgentHookEnabled).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ agents: ['codex'], enabled: true })
  )
})

it.each([
  { name: 'an existing profile', admission: undefined, web: false },
  { name: 'a paired web client', admission: { version: 3, phase: 'settled' } as const, web: true }
])('offers only the main switch for $name', async ({ admission, web }) => {
  if (web) {
    vi.stubGlobal('__ORCA_WEB_CLIENT__', true)
  }
  const updateSettings = show({ agentHookAdmission: admission })
  expect(screen.queryByRole('button', { name: 'Agent status hooks' })).toBeNull()
  expect(switchNames()).toEqual(['Agent status hooks'])
  await act(async () => fireEvent.click(screen.getByRole('switch')))
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ agentStatusHooksEnabled: false })
})
