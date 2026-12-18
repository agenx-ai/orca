// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { registerActiveTextEditor } from '@/components/editor/monaco/active-text-editor-registry'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makePersistedUI } from '@/store/slices/ui/ui-slice-test-harness'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { stubCanvasMeasureText } from '@/test-support/monaco/canvas-measure-text-stub'
import type { PersistedUIState } from '../../../../../shared/orca-profiles/persisted-ui-state-types'
import { createEmptyRateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { RateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { DEFAULT_STATUS_BAR_ITEMS } from '../../../../../shared/status-bar/status-bar-defaults'
import { StatusBarSurface } from '../StatusBarSurface'

const mocks = vi.hoisted((): { rateLimits: RateLimitState | null } => ({ rateLimits: null }))

vi.mock('@/store/workspaces/floating/floating-workspace-unread-selector', () => ({
  selectFloatingWorkspaceHasUnread: () => false
}))
vi.mock('@/lib/keyboard/with-shortcut-hint', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useFloatingWorkspaceShortcutLabel: () => null
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  useShortcutKeyComboDetails: () => []
}))
vi.mock('../usage/use-usage-host-options', () => ({
  useUsageMachine: () => ({ pickedHostId: null })
}))
vi.mock('../usage/use-owner-usage-rate-limits', () => ({
  getUsageOwnerHostScope: () => null,
  useOwnerUsageRateLimits: () => ({
    owner: null,
    rateLimits: mocks.rateLimits,
    accounts: null,
    remoteOwner: null,
    refreshRemote: null
  })
}))
vi.mock('../usage/UsageRefreshButton', () => ({
  useProviderUsageRefresh: () => ({
    handleRefreshProvider: () => Promise.resolve(),
    isProviderRefreshing: () => false
  })
}))
vi.mock('../usage/ProviderDetailsMenu', () => ({
  useStatusBarMenuFocusHandoff: () => ({
    reset: () => {},
    onPointerDownOutside: () => {},
    onCloseAutoFocus: () => {}
  })
}))
vi.mock('../plugins/PluginStatusBarItems', () => ({ PluginStatusBarItems: () => null }))
vi.mock('../StatusBarUsageArea', () => ({ StatusBarUsageArea: () => null }))
vi.mock('../CaffeinateStatusSegment', () => ({ CaffeinateStatusSegment: () => null }))
vi.mock('../../workspace-cleanup/removal/run/WorkspaceCleanupStatusChip', () => ({
  WorkspaceCleanupStatusChip: () => null
}))
vi.mock('../attention/StatusBarAttentionPill', () => ({ StatusBarAttentionPill: () => null }))
vi.mock('../GitBlameStatusSegment', () => ({ GitBlameStatusSegment: () => null }))
vi.mock('../ScmRepoStatusSegment', () => ({ ScmRepoStatusSegment: () => null }))
vi.mock('../PetStatusSegment', () => ({ PetStatusSegment: () => null }))
vi.mock('../resources/ResourceUsageStatusSegment', () => ({
  ResourceUsageStatusSegment: () => null
}))
vi.mock('../host-connections/PortsStatusSegment', () => ({ PortsStatusSegment: () => null }))
vi.mock('../host-connections/SshStatusSegment', () => ({ SshStatusSegment: () => null }))

const FILE: OpenFile = {
  id: 'a',
  filePath: '/repo/a.txt',
  relativePath: 'a.txt',
  worktreeId: 'wt-1',
  language: 'plaintext',
  isDirty: false,
  mode: 'edit'
}

const cleanups: (() => void)[] = []
let originalClipboardItemDescriptor: PropertyDescriptor | undefined
let originalClipboardDescriptor: PropertyDescriptor | undefined

function setWorkspaceState(): void {
  useAppStore.setState({
    activeWorktreeId: 'wt-1',
    activeTabType: 'editor',
    activeFileId: FILE.id,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    repos: [],
    worktreesByRepo: {
      'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId: 'local' })]
    },
    openFiles: [FILE],
    editorDrafts: {},
    runtimeEnvironments: [],
    ensureDetectedAgents: async () => []
  })
}

function registerEditor(): void {
  const model = monaco.editor.createModel(
    'const answer = 42\n',
    'plaintext',
    monaco.Uri.parse('inmemory://editor-visibility/a.txt')
  )
  model.updateOptions({ tabSize: 2, indentSize: 2, insertSpaces: true })
  const host = document.createElement('div')
  const editor = monaco.editor.create(host, {
    model,
    automaticLayout: false,
    minimap: { enabled: false },
    occurrencesHighlight: 'off'
  })
  const unregister = registerActiveTextEditor({
    editor,
    fileId: FILE.id,
    readOnly: false,
    floating: false,
    listLanguages: () => monaco.languages.getLanguages()
  })
  cleanups.push(() => {
    unregister()
    editor.dispose()
    model.dispose()
  })
}

function statusBarElement(container: HTMLElement): HTMLElement {
  const element = container.querySelector('[data-orca-status-bar]')
  if (!(element instanceof HTMLElement)) {
    throw new Error('status bar root missing')
  }
  return element
}

function renderSurface() {
  return render(
    <TooltipProvider>
      <StatusBarSurface floatingTerminalOpen={false} />
    </TooltipProvider>
  )
}

async function openStatusBarMenu(container: HTMLElement): Promise<void> {
  // Let a previous close finish restoring focus before reopening; a focus event after open dismisses it.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  await act(async () => {
    fireEvent.contextMenu(statusBarElement(container), {
      button: 2,
      clientX: 24,
      clientY: 12
    })
  })
  await screen.findByRole('menu', {}, { timeout: 10_000 })
}

function editorStatusToggle(): HTMLElement {
  return screen.getByRole('menuitemcheckbox', { name: 'Editor Status' })
}

function stubClipboardWorkaround(): void {
  class ClipboardItemStub {
    data: Record<string, Promise<unknown>>
    constructor(data: Record<string, Promise<unknown>>) {
      this.data = data
    }
  }
  Object.defineProperty(window, 'ClipboardItem', {
    configurable: true,
    value: ClipboardItemStub
  })
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: (items: readonly { data: Record<string, Promise<unknown>> }[]) => {
        for (const item of items) {
          for (const promise of Object.values(item.data)) {
            promise.catch(() => {})
          }
        }
        return Promise.resolve()
      }
    }
  })
}

function restoreClipboardWorkaround(): void {
  if (originalClipboardItemDescriptor) {
    Object.defineProperty(window, 'ClipboardItem', originalClipboardItemDescriptor)
  } else {
    Reflect.deleteProperty(window, 'ClipboardItem')
  }
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor)
  } else {
    Reflect.deleteProperty(navigator, 'clipboard')
  }
}

beforeEach(() => {
  originalClipboardItemDescriptor = Object.getOwnPropertyDescriptor(window, 'ClipboardItem')
  originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  stubCanvasMeasureText()
  stubClipboardWorkaround()
  useAppStore.setState(useAppStore.getInitialState(), true)
  mocks.rateLimits = createEmptyRateLimitState()
  setWorkspaceState()
  registerEditor()
})

afterEach(() => {
  cleanup()
  for (const dispose of cleanups.splice(0)) {
    dispose()
  }
  Reflect.deleteProperty(window, 'api')
  restoreClipboardWorkaround()
  vi.restoreAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('editor status bar visibility toggle', () => {
  it('defaults Editor Status on, hides and restores the editor status segment from the status bar menu', async () => {
    expect(DEFAULT_STATUS_BAR_ITEMS).toContain('editor-status')

    const persisted: Partial<PersistedUIState> = {}
    const uiSet = vi.fn((patch: Partial<PersistedUIState>) => {
      Object.assign(persisted, patch)
      return Promise.resolve()
    })
    Object.assign(window, { api: { ui: { set: uiSet } } })

    useAppStore
      .getState()
      .hydratePersistedUI(makePersistedUI({ statusBarItems: ['claude'] }), 'startup')
    expect(useAppStore.getState().statusBarItems).toContain('editor-status')
    expect(persisted._editorStatusStatusBarDefaultAdded).toBe(true)

    const { container } = renderSurface()
    expect(screen.getByRole('button', { name: 'Spaces: 2' })).toBeTruthy()

    await openStatusBarMenu(container)
    const initialToggle = editorStatusToggle()
    expect(initialToggle.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(initialToggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(useAppStore.getState().statusBarItems).not.toContain('editor-status')
    expect(screen.queryByRole('button', { name: 'Spaces: 2' })).toBeNull()
    expect(persisted.statusBarItems).not.toContain('editor-status')
    expect(uiSet).toHaveBeenCalledWith(
      expect.objectContaining({ statusBarItems: useAppStore.getState().statusBarItems })
    )

    await openStatusBarMenu(container)
    const hiddenToggle = editorStatusToggle()
    expect(hiddenToggle.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(hiddenToggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(useAppStore.getState().statusBarItems).toContain('editor-status')
    expect(screen.getByRole('button', { name: 'Spaces: 2' })).toBeTruthy()
    expect(persisted.statusBarItems).toContain('editor-status')
  })

  it('keeps Editor Status hidden across a simulated reload when it was turned off', async () => {
    const persisted: Partial<PersistedUIState> = {}
    const uiSet = vi.fn((patch: Partial<PersistedUIState>) => {
      Object.assign(persisted, patch)
      return Promise.resolve()
    })
    Object.assign(window, { api: { ui: { set: uiSet } } })
    useAppStore
      .getState()
      .hydratePersistedUI(makePersistedUI({ statusBarItems: ['claude'] }), 'startup')

    const first = renderSurface()
    await openStatusBarMenu(first.container)
    fireEvent.click(editorStatusToggle())
    await act(async () => {
      await Promise.resolve()
    })
    expect(useAppStore.getState().statusBarItems).not.toContain('editor-status')
    expect(persisted.statusBarItems).not.toContain('editor-status')
    first.unmount()

    cleanup()
    useAppStore.setState(useAppStore.getInitialState(), true)
    useAppStore.getState().hydratePersistedUI(makePersistedUI(persisted), 'startup')
    expect(useAppStore.getState().statusBarItems).not.toContain('editor-status')

    setWorkspaceState()
    const reloaded = renderSurface()
    expect(screen.queryByRole('button', { name: 'Spaces: 2' })).toBeNull()

    await openStatusBarMenu(reloaded.container)
    expect(editorStatusToggle().getAttribute('aria-checked')).toBe('false')
  })
})
