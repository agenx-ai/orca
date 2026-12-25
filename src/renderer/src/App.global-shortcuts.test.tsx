// @vitest-environment happy-dom
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply(await importOriginal<typeof RuntimeRpcCallModule>())
)

vi.mock('./hooks/app-commands/use-global-keybindings', () => ({
  useGlobalKeybindings: () => {}
}))
vi.mock('./components/orca-profiles/ManagedSignInGate', () => ({
  ManagedSignInGate: () => null
}))
vi.mock('./components/plugins/dialogs/PluginUpdateReviewHost', () => ({
  PluginUpdateReviewHost: () => null
}))
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }))
vi.mock('@/components/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>
}))
vi.mock('./components/dismiss/confirmation/confirmation-dialog', () => ({
  ConfirmationDialogProvider: ({ children }: { children: ReactNode }) => <>{children}</>
}))
vi.mock('./components/browser-pane/page-prompts/browser-webauthn-account-dialog', () => ({
  BrowserWebAuthnAccountDialog: () => null
}))
vi.mock('./components/browser-pane/page-prompts/browser-extension-install-dialog', () => ({
  BrowserExtensionInstallDialog: () => null
}))
vi.mock('./components/browser-pane/page-prompts/browser-page-prompts', () => ({
  BrowserPagePrompts: () => null
}))
vi.mock('./components/link-actions/link-routing-preference-dialog', () => ({
  LinkRoutingPreferenceDialogProvider: ({ children }: { children: ReactNode }) => <>{children}</>
}))
vi.mock('./components/skills/freshness/SkillFreshnessNudge', () => ({
  SkillFreshnessNudge: () => null
}))
vi.mock('./components/terminal-pane/layout/close/PinnedTabCloseDialog', () => ({
  default: () => null
}))
vi.mock('./components/terminal-pane/layout/close/RunningTerminalCloseDialog', () => ({
  default: () => null
}))
vi.mock(
  './components/sidebar/workspace-creation/base-ref-update/WorktreeBaseFallbackDialog',
  () => ({
    default: () => null
  })
)
vi.mock('./components/provider-accounts/account-switch/AccountSwitchDialog', () => ({
  default: () => null
}))
vi.mock('./attention/unread/UnreadDockBadgeSync', () => ({
  UnreadDockBadgeSync: () => null
}))
vi.mock('./app-shell/AppBackgroundServices', () => ({
  AppBackgroundServices: () => null
}))
vi.mock('./app-shell/AppRootSurfaces', () => ({
  AppRootSurfaces: () => null
}))
vi.mock('./app-shell/AppWorkspaceShell', () => ({
  AppWorkspaceShell: function AppWorkspaceShellStub() {
    return (
      <div data-testid="workspace-shell">
        <div className="monaco-editor">
          <textarea className="inputarea" data-testid="editor-input" />
        </div>
        <textarea className="xterm-helper-textarea" data-testid="terminal-input" />
        <input data-ignore-file-explorer-keys="true" data-testid="combined-search-input" />
      </div>
    )
  }
}))
vi.mock('./app-shell/chrome/WindowControls', () => ({
  WindowControls: () => null
}))
vi.mock('./app-shell/chrome/use-app-chrome-layout', () => ({
  useAppChromeLayout: () => ({
    activeView: 'workspace',
    creationLayoutActive: false,
    workspaceChromeActive: true,
    collapsedSidebarHeaderWidth: 64
  })
}))
vi.mock('./app-shell/storage/use-app-session-persistence', () => ({
  useAppSessionPersistence: () => {}
}))
vi.mock('./app-shell/use-app-shell-services', () => ({
  useAppShellServices: () => {}
}))
vi.mock('./app-shell/startup/use-app-startup-hydration', () => ({
  useAppStartupHydration: () => {}
}))
vi.mock('./components/native-chat/drafts/native-chat-draft-startup', () => ({
  startNativeChatDraftLoad: () => {}
}))
vi.mock('./lib/workspace/persistence/wsl-move-renderer-store-rewrites', () => ({
  runWslMoveRendererStoreRewrites: () => Promise.resolve()
}))
vi.mock('./lib/workspace/persistence/wsl-drive-unc-renderer-store-rewrites', () => ({
  runWslDriveUncRendererStoreRewrites: () => Promise.resolve()
}))
vi.mock('./app-shell/appearance/use-document-appearance', () => ({
  useDocumentAppearance: () => {}
}))
vi.mock('./components/floating-terminal/workspace/use-floating-workspace-panel', () => ({
  useFloatingWorkspacePanel: () => ({
    open: false,
    visibleTabCount: 0,
    openMaximized: () => {},
    setOpenWithFocus: () => {},
    cancelReturnFocusFrame: () => {}
  })
}))
vi.mock('./app-shell/startup/use-onboarding-and-feature-tips', () => ({
  useOnboardingAndFeatureTips: () => ({ applyStartupOnboardingState: () => {} })
}))
vi.mock('./app-shell/storage/use-persisted-ui-writer', () => ({
  usePersistedUIWriter: () => {}
}))
vi.mock('./runtime/sync-runtime-graph/use-runtime-graph-sync', () => ({
  useRuntimeGraphSync: () => {}
}))
vi.mock('./app-shell/chrome/use-window-visibility-effects', () => ({
  useWindowVisibilityEffects: () => {}
}))
vi.mock('./components/workspace-space/SpaceWindowStatePublisher', () => ({
  SpaceWindowStatePublisher: () => null
}))
vi.mock('./components/plain-ssh-terminal/PlainSshTerminalPanels', () => ({
  PlainSshTerminalPanels: () => null
}))
vi.mock('./components/plugins/view/PluginShotReplayMount', () => ({
  PluginShotReplayMount: () => null
}))
vi.mock('./components/native-chat/selection-quotes/AddToChatPointMenuHost', () => ({
  AddToChatPointMenuHost: () => null
}))
vi.mock('./lib/workspace/activation/active-worktree-removal-successor', () => ({
  installActiveWorktreeRemovalSuccessor: () => () => {}
}))

import { act, type ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { useAppStore } from '@/store/index'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import type { SearchResult } from '../../shared/file-search/code-search-types'
import App from './App'

const ROOT = '/repo'
const WT = 'folder:folder-1'
const FILE_A = `${ROOT}/src/a.ts`
const FILE_B = `${ROOT}/src/b.ts`
const RESULTS: SearchResult = {
  files: [
    {
      filePath: FILE_A,
      relativePath: 'src/a.ts',
      matches: [
        { line: 2, column: 5, matchLength: 6, lineContent: 'code needle here' },
        { line: 4, column: 1, matchLength: 6, lineContent: 'needle again' }
      ]
    },
    {
      filePath: FILE_B,
      relativePath: 'src/b.ts',
      matches: [{ line: 8, column: 3, matchLength: 6, lineContent: '  needle tail' }]
    }
  ],
  totalMatches: 3,
  truncated: false
}
const initialAppState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
let runWindowShortcutAction: ReturnType<typeof vi.fn>
let openCommandPaletteListener: ((source: { browserPageId?: string }) => void) | null

function dispatchQuickOpenChord(target: EventTarget): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'p',
    code: 'KeyP',
    ctrlKey: shortcutPlatform !== 'darwin',
    metaKey: shortcutPlatform === 'darwin',
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

function dispatchCommandPaletteChord(target: EventTarget): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'P',
    code: 'KeyP',
    ctrlKey: shortcutPlatform !== 'darwin',
    metaKey: shortcutPlatform === 'darwin',
    shiftKey: true,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

function dispatchF4(target: EventTarget, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'F4',
    code: 'F4',
    shiftKey,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

function setActiveSearch(): void {
  useAppStore.getState().updateFileSearchState(WT, {
    active: true,
    loading: false,
    query: 'needle',
    results: RESULTS,
    resultOwner: createFileSearchResultOwner(WT, null, {
      rootPath: ROOT,
      executionHostId: 'local'
    }),
    collapsedFiles: new Set([FILE_A, FILE_B]),
    activeRow: null
  })
}

describe('App global shortcut wiring', () => {
  beforeEach(() => {
    useAppStore.setState(initialAppState, true)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    runWindowShortcutAction = vi.fn()
    openCommandPaletteListener = null
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ui: {
          onOpenCommandPalette: (callback: (source: { browserPageId?: string }) => void) => {
            openCommandPaletteListener = callback
            return () => {
              if (openCommandPaletteListener === callback) {
                openCommandPaletteListener = null
              }
            }
          },
          runWindowShortcutAction
        }
      }
    })
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: WT,
      activeWorkspaceExecutionHostId: 'local',
      modalData: {},
      folderWorkspaces: [makeFolderWorkspace({ folderPath: ROOT, executionHostId: 'local' })],
      activeModal: 'none',
      keybindings: {},
      openFiles: [],
      pendingEditorReveal: null
    })
    setActiveSearch()
  })

  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    useAppStore.setState(initialAppState, true)
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens the command palette from a global shortcut with the mounted App and runs the chosen command', async () => {
    render(<App />)
    expect(openCommandPaletteListener).not.toBeNull()
    const editorInput = screen.getByTestId('editor-input')
    act(() => {
      editorInput.focus()
    })

    const captured: { event?: KeyboardEvent } = {}
    act(() => {
      captured.event = dispatchCommandPaletteChord(editorInput)
    })
    expect(captured.event).toBeInstanceOf(KeyboardEvent)
    expect(captured.event?.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('command-palette')

    const item = await screen.findByText('Open settings', {}, { timeout: 5000 })
    expect(screen.getByPlaceholderText('Type the name of a command to run.')).toBeTruthy()
    act(() => {
      item.click()
    })
    await vi.waitFor(() => {
      expect(runWindowShortcutAction).toHaveBeenCalledWith('app.settings')
    })
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('opens Quick Open from editor focus and steps the active search with F4 and Shift+F4 at the App root', async () => {
    render(<App />)
    const editorInput = screen.getByTestId('editor-input')
    act(() => {
      editorInput.focus()
    })

    const quickOpenEvent = dispatchQuickOpenChord(editorInput)
    expect(quickOpenEvent.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('quick-open')
    const closeQuickOpenEvent = dispatchQuickOpenChord(editorInput)
    expect(closeQuickOpenEvent.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('none')

    const nextEvent = dispatchF4(editorInput)
    expect(nextEvent.defaultPrevented).toBe(true)
    let state = useAppStore.getState()
    expect(state.fileSearchStateByWorktree[WT]?.collapsedFiles.has(FILE_A)).toBe(false)
    expect(state.fileSearchStateByWorktree[WT]?.activeRow).toEqual({
      filePath: FILE_A,
      matchIndex: 0
    })
    expect(state.openFiles.map((file) => file.filePath)).toContain(FILE_A)
    await vi.waitFor(() => {
      expect(useAppStore.getState().pendingEditorReveal).toEqual(
        expect.objectContaining({ filePath: FILE_A, line: 2, column: 5, matchLength: 6 })
      )
    })

    const previousEvent = dispatchF4(editorInput, true)
    expect(previousEvent.defaultPrevented).toBe(true)
    state = useAppStore.getState()
    expect(state.fileSearchStateByWorktree[WT]?.collapsedFiles.has(FILE_B)).toBe(false)
    expect(state.fileSearchStateByWorktree[WT]?.activeRow).toEqual({
      filePath: FILE_B,
      matchIndex: 0
    })
    expect(state.openFiles.map((file) => file.filePath)).toContain(FILE_B)
    await vi.waitFor(() => {
      expect(useAppStore.getState().pendingEditorReveal).toEqual(
        expect.objectContaining({ filePath: FILE_B, line: 8, column: 3, matchLength: 6 })
      )
    })
  })

  it('opens Quick Open from terminal focus while leaving F4 to the terminal', async () => {
    render(<App />)
    const terminalInput = screen.getByTestId('terminal-input')
    act(() => {
      terminalInput.focus()
    })

    const quickOpenEvent = dispatchQuickOpenChord(terminalInput)
    expect(quickOpenEvent.defaultPrevented).toBe(true)
    expect(useAppStore.getState().activeModal).toBe('quick-open')
    act(() => {
      useAppStore.getState().closeModal()
    })

    const before = useAppStore.getState()
    const nextEvent = dispatchF4(terminalInput)
    const previousEvent = dispatchF4(terminalInput, true)
    expect(nextEvent.defaultPrevented).toBe(false)
    expect(previousEvent.defaultPrevented).toBe(false)
    const after = useAppStore.getState()
    expect(after.fileSearchStateByWorktree[WT]?.activeRow).toEqual(
      before.fileSearchStateByWorktree[WT]?.activeRow
    )
    expect(after.fileSearchStateByWorktree[WT]?.collapsedFiles.has(FILE_A)).toBe(true)
    expect(after.openFiles).toEqual([])
  })

  it('steps the active search from the combined search input through App global shortcuts', async () => {
    render(<App />)
    const searchInput = screen.getByTestId('combined-search-input')
    act(() => {
      searchInput.focus()
    })

    const nextEvent = dispatchF4(searchInput)
    expect(nextEvent.defaultPrevented).toBe(true)
    let state = useAppStore.getState()
    expect(state.fileSearchStateByWorktree[WT]?.collapsedFiles.has(FILE_A)).toBe(false)
    expect(state.fileSearchStateByWorktree[WT]?.activeRow).toEqual({
      filePath: FILE_A,
      matchIndex: 0
    })
    expect(state.openFiles.map((file) => file.filePath)).toContain(FILE_A)
    await vi.waitFor(() => {
      expect(useAppStore.getState().pendingEditorReveal).toEqual(
        expect.objectContaining({ filePath: FILE_A, line: 2, column: 5, matchLength: 6 })
      )
    })

    const previousEvent = dispatchF4(searchInput, true)
    expect(previousEvent.defaultPrevented).toBe(true)
    state = useAppStore.getState()
    expect(state.fileSearchStateByWorktree[WT]?.collapsedFiles.has(FILE_B)).toBe(false)
    expect(state.fileSearchStateByWorktree[WT]?.activeRow).toEqual({
      filePath: FILE_B,
      matchIndex: 0
    })
    expect(state.openFiles.map((file) => file.filePath)).toContain(FILE_B)
    await vi.waitFor(() => {
      expect(useAppStore.getState().pendingEditorReveal).toEqual(
        expect.objectContaining({ filePath: FILE_B, line: 8, column: 3, matchLength: 6 })
      )
    })
  })
})
