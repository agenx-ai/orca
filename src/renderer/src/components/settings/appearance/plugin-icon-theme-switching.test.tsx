// @vitest-environment happy-dom
import React, { useCallback } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { createGlobalSettingsFixture } from '../../../../../shared/settings/global-settings-test-fixture'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { AppearanceInterfaceSection } from './AppearanceInterfaceSection'
import { FileExplorerRow } from '@/components/right-sidebar/file-explorer/panel/FileExplorerRow'
import type { TreeNode } from '@/components/right-sidebar/file-explorer/tree/file-explorer-types'
import { TabLeadingIcon } from '@/components/tab-bar/strip/TabLeadingIcon'
import { UncommittedEntryRow } from '@/components/right-sidebar/source-control/listing/uncommitted-entry-row'
import {
  activateMonochromeIconTheme,
  useActivePluginIconTheme,
  usePluginIconThemeActivation,
  usePluginIconThemeStore
} from '@/store/plugins/appearance/plugin-icon-themes'
import {
  BUILT_IN_MATERIAL_ICON_THEME,
  getBuiltInMaterialIconThemeCss
} from '@/lib/file-icons/built-in-material-icon-theme'
import {
  getPluginFileTypeIconIndex,
  getPluginFolderIconIndex
} from '@/lib/file-icons/file-type-icons'

vi.mock('./themes/AppearanceThemeControl', () => ({
  AppearanceThemeControl: () => null,
  AppearanceThemeSlotSelect: () => null,
  CodeEditorThemeSelect: () => null
}))
vi.mock('./UIZoomControl', () => ({ UIZoomControl: () => null }))
vi.mock('./fonts/AppFontFamilyControl', () => ({ AppFontFamilyControl: () => null }))
vi.mock('./ReduceVisualEffectsSetting', () => ({ ReduceVisualEffectsSetting: () => null }))
vi.mock('./AppearanceLanguageSetting', () => ({ AppearanceLanguageSetting: () => null }))
vi.mock('./AppearanceShortcutHintList', () => ({ ShortcutHintList: () => null }))

const PLUGIN_KEY = 'acme.pack'
const PLUGIN_THEME_ID = `plugin:${PLUGIN_KEY}/studio-icons`
const PLUGIN_THEME_LABEL = 'Studio Icons'

const SVG_FILE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#111111"/></svg>'
const SVG_FOLDER =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#222222"/></svg>'
const SVG_FOLDER_OPEN =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#333333"/></svg>'
const SVG_WIDGET =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#444444"/></svg>'
const SVG_SRC =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#555555"/></svg>'

const PLUGIN_METADATA = {
  id: PLUGIN_THEME_ID,
  pluginKey: PLUGIN_KEY,
  label: PLUGIN_THEME_LABEL,
  revision: 'r1'
}

const PLUGIN_REGISTRATION = {
  ...PLUGIN_METADATA,
  svgs: [SVG_FILE, SVG_FOLDER, SVG_FOLDER_OPEN, SVG_SRC, SVG_WIDGET],
  icons: { file: 0, folder: 1, 'folder-open': 2 },
  fileNames: { 'widget.ts': 4 },
  fileExtensions: { ts: 0 },
  folderNames: { src: 3 },
  folderNamesExpanded: { src: 2 }
}

const FILE_NODE: TreeNode = {
  name: 'widget.ts',
  path: '/repo/widget.ts',
  relativePath: 'widget.ts',
  isDirectory: false,
  depth: 0,
  operationOwner: { kind: 'local' }
}

const FOLDER_NODE: TreeNode = {
  name: 'src',
  path: '/repo/src',
  relativePath: 'src',
  isDirectory: true,
  depth: 0,
  operationOwner: { kind: 'local' }
}

const noop = (): void => {}
const noopAsync = async (): Promise<void> => {}

function rowProps(node: TreeNode) {
  return {
    node,
    isExpanded: false,
    isLoading: false,
    isSelected: false,
    isFlashing: false,
    selectedPaths: new Set<string>(),
    nodeStatus: null,
    statusColor: null,
    isIgnored: false,
    deleteShortcutLabel: '',
    canOpenInOrcaBrowser: false,
    canCollapseFolderSubtree: false,
    targetDir: '/repo',
    targetDepth: 0,
    selectionSize: 1,
    onClick: noop,
    onDoubleClick: noop,
    onViewFile: noop,
    onContextMenuSelect: noop,
    onCopyPaths: noop,
    onCut: noop,
    onCopy: noop,
    onPaste: noop,
    canPaste: false,
    onStartNew: noop,
    onStartRename: noop,
    onDuplicate: noop,
    onAddFolderAsProject: noop,
    canAddAsProject: () => false,
    onOpenInTerminal: noop,
    onRequestDelete: noop,
    onCollapseFolderSubtree: noop,
    onFindInFolder: noop,
    onMoveDrop: noop,
    onDragTargetChange: noop,
    onDragSourceChange: noop,
    onDragExpandDir: noop,
    onNativeDragTargetChange: noop,
    onNativeDragExpandDir: noop
  }
}

function IconThemeApp(): React.JSX.Element | null {
  const settings = useAppStore((state) => state.settings)
  const selected = settings?.pluginIconTheme ?? null
  usePluginIconThemeActivation(selected)
  const updateSettings = useCallback((updates: Partial<GlobalSettings>) => {
    useAppStore.setState((state) =>
      state.settings ? { settings: { ...state.settings, ...updates } } : state
    )
  }, [])
  if (!settings) {
    return null
  }
  return (
    <TranslationScopeProvider>
      <TooltipProvider>
        <AppearanceInterfaceSection
          settings={settings}
          updateSettings={updateSettings}
          applyTheme={noop}
          fontSuggestions={[]}
          isDesktopMac={false}
          supportsSystemTray={false}
        />
        <FileExplorerRow {...rowProps(FILE_NODE)} />
        <FileExplorerRow {...rowProps(FOLDER_NODE)} />
        <div data-testid="tab-icon">
          <TabLeadingIcon
            spec={{
              kind: 'editor',
              file: { filePath: '/repo/widget.ts', mode: 'edit', language: 'typescript' }
            }}
            isActive={false}
          />
        </div>
        <UncommittedEntryRow
          entryKey="unstaged:widget.ts"
          entry={{ path: 'widget.ts', status: 'modified', area: 'unstaged' }}
          currentWorktreeId="wt-1"
          worktreePath="/repo"
          selected={false}
          onRevealInExplorer={noop}
          connectionId={null}
          onOpen={noop}
          onStage={noopAsync}
          onResolveConflict={noopAsync}
          onUnstage={noopAsync}
          onDiscard={noop}
          commentCount={0}
        />
      </TooltipProvider>
    </TranslationScopeProvider>
  )
}

let originalCreateObjectURL: unknown
let originalRevokeObjectURL: unknown
let blobCounter = 0
const createdBlobUrls: string[] = []

function installBlobUrlStubs(): void {
  originalCreateObjectURL = Reflect.get(URL, 'createObjectURL')
  originalRevokeObjectURL = Reflect.get(URL, 'revokeObjectURL')
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: () => {
      blobCounter += 1
      const url = `blob:orca-plugin-icon-${blobCounter}`
      createdBlobUrls.push(url)
      return url
    }
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: noop
  })
}

function restoreBlobUrlStubs(): void {
  if (originalCreateObjectURL === undefined) {
    Reflect.deleteProperty(URL, 'createObjectURL')
  } else {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: originalCreateObjectURL
    })
  }
  if (originalRevokeObjectURL === undefined) {
    Reflect.deleteProperty(URL, 'revokeObjectURL')
  } else {
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: originalRevokeObjectURL
    })
  }
}

function iconAttributeOf(container: Element): string | null {
  return container.querySelector('[data-plugin-icon]')?.getAttribute('data-plugin-icon') ?? null
}

function explorerIconIndex(name: string): string | null {
  const row = Array.from(document.querySelectorAll('[data-file-explorer-row]')).find((element) =>
    element.textContent?.includes(name)
  )
  return row ? iconAttributeOf(row) : null
}

function surfaceIconIndexes() {
  return {
    explorerFile: explorerIconIndex('widget.ts'),
    explorerFolder: explorerIconIndex('src'),
    tab: iconAttributeOf(screen.getByTestId('tab-icon')),
    scm: iconAttributeOf(screen.getByTestId('source-control-entry'))
  }
}

function findComputedBuiltInFileIndex(): number | null {
  return getPluginFileTypeIconIndex(BUILT_IN_MATERIAL_ICON_THEME, 'widget.ts')
}

function findComputedBuiltInFolderIndex(): number | null {
  return getPluginFolderIconIndex(BUILT_IN_MATERIAL_ICON_THEME, 'src', false)
}

const listIconThemes = vi.fn(async () => [PLUGIN_METADATA])
const loadIconTheme = vi.fn(async (_id: string) => PLUGIN_REGISTRATION)

beforeEach(() => {
  installBlobUrlStubs()
  blobCounter = 0
  createdBlobUrls.length = 0
  listIconThemes.mockClear()
  loadIconTheme.mockClear()
  useActivePluginIconTheme.setState({ theme: null })
  usePluginIconThemeStore.setState(usePluginIconThemeStore.getInitialState(), true)
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({ settings: createGlobalSettingsFixture({ pluginIconTheme: null }) })
  Object.assign(window, {
    api: {
      plugins: {
        listIconThemes,
        loadIconTheme,
        onChanged: () => noop
      }
    }
  })
})

afterEach(() => {
  cleanup()
  activateMonochromeIconTheme()
  useActivePluginIconTheme.setState({ theme: null })
  usePluginIconThemeStore.setState(usePluginIconThemeStore.getInitialState(), true)
  useAppStore.setState(useAppStore.getInitialState(), true)
  Reflect.deleteProperty(window, 'api')
  restoreBlobUrlStubs()
  vi.restoreAllMocks()
})

describe('appearance icon theme picker updates Explorer, tabs, and SCM and survives restart', () => {
  it('switches from default Material icons to a real plugin theme and reloads it after restart', async () => {
    const builtInFile = findComputedBuiltInFileIndex()
    const builtInFolder = findComputedBuiltInFolderIndex()
    expect(builtInFile).not.toBeNull()
    expect(builtInFolder).not.toBeNull()
    expect(builtInFile).not.toBe(4)
    expect(builtInFolder).not.toBe(3)

    const first = render(<IconThemeApp />)
    await waitFor(() => expect(listIconThemes).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      expect(surfaceIconIndexes()).toEqual({
        explorerFile: String(builtInFile),
        explorerFolder: String(builtInFolder),
        tab: String(builtInFile),
        scm: String(builtInFile)
      })
    })
    expect(document.getElementById('orca-plugin-icon-theme')?.textContent).toBe(
      getBuiltInMaterialIconThemeCss('data-plugin-icon')
    )
    expect(screen.getByRole('combobox', { name: 'Icon theme' }).textContent).toContain(
      'Material Icons'
    )

    fireEvent.click(screen.getByRole('combobox', { name: 'Icon theme' }))
    const pluginOption = await screen.findByRole('option', { name: /Studio Icons/ })
    fireEvent.click(pluginOption)

    await waitFor(() => expect(loadIconTheme).toHaveBeenCalledWith(PLUGIN_THEME_ID))
    await waitFor(() => {
      expect(surfaceIconIndexes()).toEqual({
        explorerFile: '4',
        explorerFolder: '3',
        tab: '4',
        scm: '4'
      })
    })
    const pluginStyle = document.getElementById('orca-plugin-icon-theme')
    expect(pluginStyle?.textContent).toContain('[data-plugin-icon="4"]')
    expect(pluginStyle?.textContent).toContain('[data-plugin-icon="3"]')
    expect(pluginStyle?.textContent).toContain('url("blob:orca-plugin-icon-')
    expect(createdBlobUrls.length).toBeGreaterThanOrEqual(5)
    expect(useActivePluginIconTheme.getState().theme?.fileNames['widget.ts']).toBe(4)
    expect(screen.getByRole('combobox', { name: 'Icon theme' }).textContent).toContain(
      'Studio Icons'
    )

    first.unmount()
    activateMonochromeIconTheme()
    useActivePluginIconTheme.setState({ theme: null })
    usePluginIconThemeStore.setState(usePluginIconThemeStore.getInitialState(), true)
    expect(document.getElementById('orca-plugin-icon-theme')).toBeNull()

    render(<IconThemeApp />)
    await waitFor(() => expect(listIconThemes).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(loadIconTheme).toHaveBeenCalledTimes(2))
    await waitFor(() => {
      expect(surfaceIconIndexes()).toEqual({
        explorerFile: '4',
        explorerFolder: '3',
        tab: '4',
        scm: '4'
      })
    })
    expect(document.getElementById('orca-plugin-icon-theme')?.textContent).toContain(
      '[data-plugin-icon="4"]'
    )
    expect(screen.getByRole('combobox', { name: 'Icon theme' }).textContent).toContain(
      'Studio Icons'
    )
  })
})
