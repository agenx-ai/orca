// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { useAppStore } from '@/store/index'
import { createGlobalSettingsFixture } from '../../../shared/settings/global-settings-test-fixture'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import QuickOpen from '@/components/file-actions/quick-open/QuickOpen'
import CommandPalette from '@/components/command-palette/CommandPalette'
import { recordCommandPaletteRun } from '@/components/command-palette/command-palette-history'
import { EditorFileTabCloseButton } from '@/components/tab-bar/editor-tabs/EditorFileTabCloseButton'
import { EditorFileTabContextMenu } from '@/components/tab-bar/editor-tabs/EditorFileTabContextMenu'
import { AppearanceInterfaceSection } from '@/components/settings/appearance/AppearanceInterfaceSection'

const mocks = vi.hoisted(() => ({
  quickOpenResults: vi.fn(),
  workspaceSymbols: vi.fn(),
  openQuickOpenFile: vi.fn(),
  modalReturnFocus: {
    captureReturnFocus: vi.fn(),
    capturedReturnElement: () => null,
    skipReturnFocus: vi.fn(),
    captureReturnFocusFrom: vi.fn(),
    rearmReturnFocus: vi.fn()
  }
}))

vi.mock('@/components/file-actions/quick-open/use-quick-open-file-results', () => ({
  useQuickOpenFileResults: (...args: unknown[]) => mocks.quickOpenResults(...args)
}))
vi.mock('@/components/file-actions/quick-open/use-quick-open-workspace-symbols', () => ({
  useQuickOpenWorkspaceSymbols: (...args: unknown[]) => mocks.workspaceSymbols(...args),
  openWorkspaceSymbolHit: vi.fn()
}))
vi.mock('@/components/file-actions/quick-open/use-quick-open-interaction', () => ({
  useQuickOpenInteraction: () => ({
    opening: false,
    invalidate: () => {},
    begin: () => ({
      isCurrent: () => true,
      assertCurrent: () => {},
      finish: () => {}
    })
  })
}))
vi.mock('@/components/file-actions/quick-open/quick-open-file-navigation', () => ({
  openQuickOpenFile: mocks.openQuickOpenFile
}))
vi.mock('@/lib/pane-manager/pane-focus/useModalReturnFocus', () => ({
  useModalReturnFocus: () => mocks.modalReturnFocus
}))
vi.mock('@/store/workspaces/selection/use-selected-worktree', () => ({
  useActiveWorktree: () => ({ id: 'wt-1', path: '/repo' })
}))
vi.mock('@/components/command-palette/use-command-palette-shortcut', () => ({
  registerQuickOpenCommandPaletteSwitch: () => () => {}
}))
vi.mock('@/components/icons/FileTypeIcon', () => ({
  FileTypeIcon: () => null
}))
vi.mock('@/components/file-actions/file-path-cursor-tooltip', () => ({
  FilePathCursorTooltip: ({ children }: { children: ReactNode }) => children,
  splitTrailingSegment: (path: string) => {
    const slash = path.lastIndexOf('/')
    return slash === -1
      ? { directory: '', filename: path }
      : { directory: path.slice(0, slash), filename: path.slice(slash + 1) }
  }
}))
vi.mock('@/components/tab-bar/pane-actions/tab-move-to-pane-column', () => ({
  canMoveTabToNewPaneColumn: () => false,
  moveTabToNewPaneColumn: vi.fn()
}))
vi.mock('@/components/tab-bar/pane-actions/tab-window-menu-model', () => ({
  useTabWindowMenuModel: () => null
}))
vi.mock('@/store/plugins/appearance/plugin-icon-themes', () => ({
  usePluginIconThemes: () => []
}))
vi.mock('@/components/settings/appearance/themes/AppearanceThemeControl', () => ({
  AppearanceThemeControl: () => null,
  AppearanceThemeSlotSelect: () => null,
  CodeEditorThemeSelect: () => null
}))
vi.mock('@/components/settings/appearance/UIZoomControl', () => ({
  UIZoomControl: () => null
}))
vi.mock('@/components/settings/appearance/fonts/AppFontFamilyControl', () => ({
  AppFontFamilyControl: () => null
}))
vi.mock('@/components/settings/appearance/ReduceVisualEffectsSetting', () => ({
  ReduceVisualEffectsSetting: () => null
}))
vi.mock('@/components/settings/appearance/AppearanceLanguageSetting', () => ({
  AppearanceLanguageSetting: () => null
}))
vi.mock('@/components/settings/appearance/AppearanceShortcutHintList', () => ({
  ShortcutHintList: () => null
}))

function quickOpenResult(overrides: {
  items?: { path: string; score: number }[]
  showLoading?: boolean
  loadError?: string | null
  truncated?: boolean
  recentError?: string | null
}) {
  const items = overrides.items ?? []
  return {
    parsedTarget: { pathQuery: '' },
    effectiveTarget: { pathQuery: '' },
    directPath: null,
    absoluteQuery: false,
    display: { items, showLoading: overrides.showLoading ?? false },
    isSelectionStale: false,
    loading: false,
    loadError: overrides.loadError ?? null,
    truncated: overrides.truncated ?? false,
    recentError: overrides.recentError ?? null
  }
}

function renderQuickOpen(initialQuery: string) {
  useAppStore.setState({
    activeModal: 'quick-open',
    activeWorktreeId: 'wt-1',
    modalData: { initialQuery }
  })
  return render(
    <TranslationScopeProvider>
      <QuickOpen />
    </TranslationScopeProvider>
  )
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
  mocks.quickOpenResults.mockReset()
  mocks.workspaceSymbols.mockReset()
  mocks.workspaceSymbols.mockReturnValue({
    symbols: [],
    loading: false,
    error: null,
    runtimeEnvironmentId: null
  })
  mocks.openQuickOpenFile.mockReset()
  mocks.modalReturnFocus.captureReturnFocus.mockReset()
  mocks.modalReturnFocus.skipReturnFocus.mockReset()
  mocks.modalReturnFocus.captureReturnFocusFrom.mockReset()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({ settingsSearchQuery: '' })
  window.localStorage.clear()
})

afterEach(async () => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  window.localStorage.clear()
  vi.clearAllMocks()
  document.body.innerHTML = ''
  await act(async () => {
    await setRendererUiLanguage('en')
  })
  expect(i18n.language).toBe('en')
})

describe('quick open, command palette, tab bar and icon theme settings', () => {
  it('switches quick open placeholder, titles, footer and singular/plural result counts', async () => {
    mocks.quickOpenResults.mockReturnValue(
      quickOpenResult({ items: [{ path: 'src/alpha.ts', score: 10 }] })
    )
    renderQuickOpen('alpha')
    expect(screen.getByPlaceholderText('Go to file (or #symbol)...')).toBeTruthy()
    expect(screen.getByText('Search for a file to open')).toBeTruthy()
    expect(screen.getByText('1 file found')).toBeTruthy()
    expect(screen.getByText('Open')).toBeTruthy()
    expect(screen.getByText('Close')).toBeTruthy()
    expect(screen.getByText('Move')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByPlaceholderText('转到文件（或输入 #符号）...')).toBeTruthy()
    expect(screen.getByText('搜索要打开的文件')).toBeTruthy()
    expect(screen.getByText('找到 1 个文件')).toBeTruthy()
    expect(screen.getByText('打开')).toBeTruthy()
    expect(screen.getByText('关闭')).toBeTruthy()
    expect(screen.getByText('移动')).toBeTruthy()

    mocks.quickOpenResults.mockReturnValue(
      quickOpenResult({
        items: [
          { path: 'src/alpha.ts', score: 10 },
          { path: 'src/beta.ts', score: 9 }
        ]
      })
    )
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'a' } })
    expect(await screen.findByText('找到 2 个文件')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('en')
    })
    expect(await screen.findByText('2 files found')).toBeTruthy()
  })

  it('switches quick open loading and no-results states between English and Chinese', async () => {
    mocks.quickOpenResults.mockReturnValue(quickOpenResult({ showLoading: true }))
    renderQuickOpen('x')
    expect(screen.getByText('Loading files...')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByText('正在加载文件...')).toBeTruthy()

    mocks.quickOpenResults.mockReturnValue(quickOpenResult({ items: [] }))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'xy' } })
    expect(await screen.findByText('没有匹配的文件')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('en')
    })
    expect(await screen.findByText('No matching files.')).toBeTruthy()
  })

  it('switches quick open scan error guidance between English and Chinese', async () => {
    mocks.quickOpenResults.mockReturnValue(
      quickOpenResult({
        loadError:
          'Quick Open scan too large (too many files). Install ripgrep on the remote to enable fast, gitignore-aware listing: sudo apt install ripgrep'
      })
    )
    renderQuickOpen('x')
    expect(await screen.findByText('Quick Open scan too large (too many files).')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy install command' })).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(await screen.findByText('“快速打开”的扫描范围过大（too many files）')).toBeTruthy()
    expect(screen.getByRole('button', { name: '复制安装命令' })).toBeTruthy()
    expect(document.body.textContent).toContain('在远程主机上安装')
  })

  it('switches command palette placeholder, empty state, recent/other groups and command labels', async () => {
    recordCommandPaletteRun('app.settings')
    useAppStore.setState({
      activeModal: 'command-palette',
      activeWorktreeId: 'wt-1',
      modalData: {}
    })
    render(
      <TranslationScopeProvider>
        <CommandPalette />
      </TranslationScopeProvider>
    )
    expect(screen.getByPlaceholderText('Type the name of a command to run.')).toBeTruthy()
    expect(screen.getByText('Show All Commands')).toBeTruthy()
    expect(screen.getByText('Search for a command to run')).toBeTruthy()
    expect(screen.getByText('recently used')).toBeTruthy()
    expect(screen.getByText('other commands')).toBeTruthy()
    expect(screen.getByText('Open settings')).toBeTruthy()
    expect(screen.getAllByText('Global').length).toBeGreaterThan(0)
    expect(screen.getByText('Run')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByPlaceholderText('键入要运行的命令名称。')).toBeTruthy()
    expect(screen.getByText('显示所有命令')).toBeTruthy()
    expect(screen.getByText('搜索要运行的命令')).toBeTruthy()
    expect(screen.getByText('最近使用')).toBeTruthy()
    expect(screen.getByText('其他命令')).toBeTruthy()
    expect(screen.getByText('打开设置')).toBeTruthy()
    expect(screen.getAllByText('全局').length).toBeGreaterThan(0)
    expect(screen.getByText('运行')).toBeTruthy()

    const input = screen.getByPlaceholderText('键入要运行的命令名称。')
    fireEvent.change(input, { target: { value: 'zzzzzzzzzzzzzzzz' } })
    expect(await screen.findByText('没有匹配的命令')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('en')
    })
    expect(await screen.findByText('No matching commands')).toBeTruthy()
  })

  it('switches tab close button and tab context-menu operation labels', async () => {
    const onClose = vi.fn()
    render(
      <TranslationScopeProvider>
        <EditorFileTabCloseButton
          fileIsDirty={false}
          isPinned={false}
          showsSelectionChrome
          onClose={onClose}
        />
      </TranslationScopeProvider>
    )
    expect(screen.getByRole('button', { name: 'Close tab' })).toBeTruthy()
    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByRole('button', { name: '关闭选项卡' })).toBeTruthy()
    cleanup()

    const file = {
      id: 'file-1',
      filePath: '/repo/README.md',
      relativePath: 'README.md',
      worktreeId: 'wt-1',
      language: 'markdown',
      mode: 'edit' as const,
      isDirty: false
    }
    const noop = (): void => {}
    const menuProps = {
      file,
      unifiedTabId: 'tab-1',
      groupId: 'group-1',
      isPinned: false,
      isRenaming: false,
      hasTabsToRight: false,
      hasTabsToLeft: false,
      tabCount: 3,
      canRename: true,
      canShowMarkdownPreview: true,
      resolvedLanguage: 'markdown',
      repoConnectionId: null,
      skipMenuFocusRestoreRef: { current: false },
      onActivate: noop,
      onOpenRenameInput: noop,
      onTogglePin: noop,
      onClose: noop,
      onCloseOthers: noop,
      onCloseAll: noop,
      onCloseToRight: noop,
      onCloseToLeft: noop,
      onOpenMarkdownPreview: noop
    }
    await act(async () => {
      await setRendererUiLanguage('en')
    })
    render(
      <TranslationScopeProvider>
        <ContextMenu open>
          <ContextMenuTrigger>README.md</ContextMenuTrigger>
          <EditorFileTabContextMenu {...menuProps} />
        </ContextMenu>
      </TranslationScopeProvider>
    )
    expect(await screen.findByText('Rename')).toBeTruthy()
    expect(screen.getByText('Pin Tab')).toBeTruthy()
    expect(screen.getByText('Copy Tab ID')).toBeTruthy()
    expect(screen.getByText('Close Others')).toBeTruthy()
    expect(screen.getByText('Close All Editor Tabs')).toBeTruthy()
    expect(screen.getByText('Open Markdown Preview')).toBeTruthy()
    expect(screen.getByText('Copy Path')).toBeTruthy()
    expect(screen.getByText('Copy Relative Path')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(await screen.findByText('重命名')).toBeTruthy()
    expect(screen.getByText('固定标签')).toBeTruthy()
    expect(screen.getByText('复制标签页 ID')).toBeTruthy()
    expect(screen.getByText('关闭其他')).toBeTruthy()
    expect(screen.getByText('关闭所有编辑器选项卡')).toBeTruthy()
    expect(screen.getByText('打开 Markdown 预览')).toBeTruthy()
    expect(screen.getByText('复制路径')).toBeTruthy()
    expect(screen.getByText('复制相对路径')).toBeTruthy()
  })

  it('switches file icon theme setting title, description, options, search placeholder and empty state', async () => {
    const settings = createGlobalSettingsFixture({ pluginIconTheme: null })
    render(
      <TranslationScopeProvider>
        <AppearanceInterfaceSection
          settings={settings}
          updateSettings={vi.fn()}
          applyTheme={vi.fn()}
          fontSuggestions={[]}
          isDesktopMac={false}
          supportsSystemTray={false}
        />
      </TranslationScopeProvider>
    )
    const comboboxEn = screen.getByRole('combobox', { name: 'Icon theme' })
    expect(comboboxEn).toBeTruthy()
    fireEvent.click(comboboxEn)
    expect(await screen.findByPlaceholderText('Search icon themes…')).toBeTruthy()
    expect(screen.getAllByText('Material Icons').length).toBeGreaterThan(0)
    expect(screen.getByText('Monochrome')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    const comboboxZh = screen.getByRole('combobox', { name: '图标主题' })
    if (comboboxZh.getAttribute('aria-expanded') !== 'true') {
      fireEvent.click(comboboxZh)
    }
    expect(await screen.findByPlaceholderText('搜索图标主题…')).toBeTruthy()
    expect(screen.getAllByText('Material 图标').length).toBeGreaterThan(0)
    expect(screen.getByText('单色')).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText('搜索图标主题…'), {
      target: { value: 'zzzz-no-icon-theme' }
    })
    expect(await screen.findByText('没有匹配项')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('en')
    })
    expect(await screen.findByText('No matches.')).toBeTruthy()
  })
})
