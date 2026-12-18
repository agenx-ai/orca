// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { i18n } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { GitAuthorAvatar } from '../components/right-sidebar/source-control/scm/views/git-author-avatar'
import { AppBackgroundServices } from './AppBackgroundServices'

// Keep AppBackgroundServices and the avatar notice hook real; stub unrelated background gates.
vi.mock('@/app-shell/startup/lazy-with-retry', () => ({
  lazyWithRetry: () => () => null,
  lazyWithPreload: () =>
    Object.assign(() => null, {
      preload: () => {},
      isLoaded: () => false,
      WithFallback: () => null,
      load: async () => undefined
    })
}))
vi.mock('./chrome/desktop-window-chrome', () => ({ isPairedWebClientWindow: () => false }))
vi.mock('./ActiveWorkspaceSyncGate', () => ({ ActiveWorkspaceSyncGate: () => null }))
vi.mock('../lib/agent-session/hibernation/AgentHibernationGate', () => ({
  AgentHibernationGate: () => null
}))
vi.mock('../lib/agent-session/history/title-sync/AiVaultTabTitleSyncGate', () => ({
  AiVaultTabTitleSyncGate: () => null
}))
vi.mock('../lib/agent-session/history/session-names/TerminalSessionNameSyncGate', () => ({
  TerminalSessionNameSyncGate: () => null
}))
vi.mock('../components/ports/WorkspacePortScanner', () => ({
  WorkspacePortScanner: () => null
}))
vi.mock('../components/sidebar/worktree-list/listing/SavedHostScopeWidenGate', () => ({
  SavedHostScopeWidenGate: () => null
}))
vi.mock('../hooks/MacosTccPromptNoticeHost', () => ({
  MacosTccPromptNoticeHost: () => null
}))
vi.mock(
  '../components/browser-pane/remote-host-control/RemoteHostBrowserControlNoticeHost',
  () => ({
    RemoteHostBrowserControlNoticeHost: () => null
  })
)
vi.mock(
  '../components/native-chat/session/attention/StructuredAgentSessionAttentionBridge',
  () => ({
    StructuredAgentSessionAttentionBridge: () => null
  })
)
vi.mock('../components/native-chat/session/status/StructuredAgentSessionStatusBridge', () => ({
  StructuredAgentSessionStatusBridge: () => null
}))
vi.mock('../components/native-chat/media/visuals/NativeChatVisualGuestThemePublisher', () => ({
  NativeChatVisualGuestThemePublisher: () => null
}))
vi.mock('../components/mobile/paired-mobile-devices', () => ({
  usePairedMobileDevices: () => ({ hasPairedDevice: false })
}))
vi.mock('../components/bots/use-bot-slack-icons', () => ({
  useBotSlackIcons: () => undefined
}))

const WARNING = 'Avatars failed to load repeatedly. You can turn off avatars on a private network.'
const ACTION_LABEL = 'Turn off avatars'
const EMAIL = 'ada@example.com'

const ORIGINAL_SETTINGS = useAppStore.getState().settings
const ORIGINAL_UPDATE_SETTINGS = useAppStore.getState().updateSettings
const ORIGINAL_WORKSPACE_SESSION_READY = useAppStore.getState().workspaceSessionReady
const ORIGINAL_API_DESCRIPTOR = Object.getOwnPropertyDescriptor(window, 'api')

let persistedSettings: GlobalSettings
let settingsSetCalls: Partial<GlobalSettings>[] = []
let listeners = new Set<(notify: boolean) => void>()

function setDefaultSettings(): void {
  persistedSettings = { ...getDefaultSettings('/home/test'), sourceControlShowAvatars: true }
  settingsSetCalls = []
  listeners = new Set()
  useAppStore.setState({
    settings: { ...persistedSettings },
    workspaceSessionReady: false,
    updateSettings: ORIGINAL_UPDATE_SETTINGS
  })
}

function installApi(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      settings: {
        get: async () => ({ ...persistedSettings }),
        set: async (updates: Partial<GlobalSettings>) => {
          settingsSetCalls.push(updates)
          persistedSettings = { ...persistedSettings, ...updates }
          return { ...persistedSettings }
        }
      },
      git: {
        onAvatarNetworkUnavailable: (listener: (notify: boolean) => void) => {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        }
      }
    }
  })
}

function restoreWindowApi(): void {
  if (ORIGINAL_API_DESCRIPTOR) {
    Object.defineProperty(window, 'api', ORIGINAL_API_DESCRIPTOR)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
}

function settle(): void {
  for (let i = 0; i < 3; i++) {
    act(() => vi.advanceTimersByTime(1000))
  }
}

function flushToast(): void {
  act(() => vi.advanceTimersByTime(0))
  settle()
}

function broadcastAvatarNetworkUnavailable(notify = true): void {
  act(() => {
    for (const listener of listeners) {
      listener(notify)
    }
  })
}

beforeAll(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
  setDefaultSettings()
  installApi()
})

afterEach(() => {
  act(() => {
    toast.dismiss()
  })
  settle()
  cleanup()
  useAppStore.setState({
    settings: ORIGINAL_SETTINGS,
    workspaceSessionReady: ORIGINAL_WORKSPACE_SESSION_READY,
    updateSettings: ORIGINAL_UPDATE_SETTINGS
  })
  restoreWindowApi()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('AppBackgroundServices author avatar network notice', () => {
  it('shows the global toast on a network unavailable broadcast, turns avatars off from its action, and stays quiet afterward', async () => {
    const view = render(
      <>
        <AppBackgroundServices />
        <div data-testid="avatars">
          <GitAuthorAvatar email={EMAIL} name="Ada" />
        </div>
        <Toaster closeButton />
      </>
    )
    const avatars = screen.getByTestId('avatars')
    expect(avatars.querySelectorAll('img')).toHaveLength(1)
    expect(listeners.size).toBe(1)
    flushToast()
    expect(screen.queryByText(WARNING)).toBeNull()

    broadcastAvatarNetworkUnavailable()
    flushToast()

    expect(screen.getByText(WARNING)).toBeTruthy()
    const action = screen.getByRole('button', { name: ACTION_LABEL })
    // The notice marks the network unavailable, so the avatars fall back to initials.
    expect(avatars.querySelectorAll('img')).toHaveLength(0)

    await act(async () => {
      fireEvent.click(action)
      for (let i = 0; i < 6; i++) {
        await Promise.resolve()
      }
    })

    expect(settingsSetCalls).toContainEqual({ sourceControlShowAvatars: false })
    expect(persistedSettings.sourceControlShowAvatars).toBe(false)
    expect(useAppStore.getState().settings?.sourceControlShowAvatars).toBe(false)

    act(() => {
      toast.dismiss()
    })
    flushToast()
    expect(screen.queryByText(WARNING)).toBeNull()

    // Later broadcast notifications no longer raise the notice after avatars are turned off.
    broadcastAvatarNetworkUnavailable()
    flushToast()
    expect(screen.queryByText(WARNING)).toBeNull()

    const after = render(<GitAuthorAvatar email="after@example.com" name="After" />)
    expect(after.container.querySelector('img')).toBeNull()
    expect(after.container.textContent).toBeTruthy()

    view.unmount()
    expect(listeners.size).toBe(0)
  })
})
