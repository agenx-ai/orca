// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { FileExplorerTreeStatus } from '@/components/right-sidebar/file-explorer/tree/FileExplorerTreeStatus'
import { FileExplorerToolbar } from '@/components/right-sidebar/file-explorer/panel/FileExplorerToolbar'
import { SearchQueryRow } from '@/components/right-sidebar/file-explorer/content-search/SearchQueryRow'
import { SearchReplaceRow } from '@/components/right-sidebar/file-explorer/content-search/SearchReplaceRow'
import { SearchFilters } from '@/components/right-sidebar/file-explorer/content-search/SearchFilters'
import { CombinedSearchRowView } from '@/components/right-sidebar/file-explorer/combined-search/CombinedSearchRowView'
import { SearchReplacePreviewDialog } from '@/components/right-sidebar/file-explorer/content-search/SearchReplacePreviewDialog'
import type { CombinedSearchRow } from '@/components/right-sidebar/file-explorer/combined-search/combined-search-rows'
import type { FileSearchReplaceModel } from '@/components/right-sidebar/file-explorer/content-search/use-file-search-replace'
import type { SearchReplacePlan } from '@/components/right-sidebar/file-explorer/content-search/search-replace-apply'
import type { NameMatchRowActions } from '@/components/right-sidebar/file-explorer/combined-search/use-name-match-row-actions'
import type { SearchFileResult, SearchMatch } from '../../../shared/file-search/code-search-types'

const mocks = vi.hoisted(() => ({
  planSearchReplace: vi.fn()
}))

vi.mock('@/components/sidebar/workspace-actions/open/WorktreeOpenInMenu', () => ({
  WorktreeOpenInMenuItems: () => null
}))
vi.mock('@/components/right-sidebar/file-explorer/content-search/search-replace-apply', () => ({
  planSearchReplace: (...args: unknown[]) => mocks.planSearchReplace(...args)
}))

const noop = (): void => {}

const ROW_ACTIONS_STUB: NameMatchRowActions = {
  open: noop,
  copyPaths: noop,
  startNew: noop,
  startRename: noop,
  duplicate: noop,
  requestDelete: noop,
  dragStart: noop,
  canOpenInOrcaBrowser: () => false,
  deleteShortcutLabel: 'Backspace',
  connectionId: null,
  runtimeDownloadContext: null
}

function fileResult(matchCount: number): SearchFileResult {
  const matches: SearchMatch[] = Array.from({ length: matchCount }, (_, index) => ({
    line: index + 9,
    column: 7,
    matchLength: 4,
    lineContent: `const cart = ${index + 1}`
  }))
  return {
    filePath: '/repo/src/cart/CartDrawer.tsx',
    relativePath: 'src/cart/CartDrawer.tsx',
    matches
  }
}

function matchFixture(): SearchMatch {
  return { line: 9, column: 7, matchLength: 4, lineContent: 'const cart = 1' }
}

function replaceModel(): FileSearchReplaceModel {
  return {
    active: true,
    enabled: true,
    previewOnOpen: false,
    replacementFor: () => 'basket',
    onReplaceMatch: vi.fn(),
    onReplaceFile: vi.fn(),
    onReplaceAll: vi.fn(),
    preview: {
      target: null,
      options: { query: 'cart', caseSensitive: false, wholeWord: false, useRegex: false },
      replace: { text: 'basket', preserveCase: false },
      onClose: noop,
      onConfirm: async () => true
    },
    openPreview: noop
  }
}

const combinedRows: CombinedSearchRow[] = [
  { type: 'section', section: 'files', count: '2' },
  { type: 'section', section: 'text', count: '3' },
  { type: 'show-all', total: 12 },
  { type: 'error', section: 'text', message: 'permission denied' },
  { type: 'refine', section: 'text' },
  { type: 'no-results' },
  { type: 'empty', section: 'files' },
  { type: 'empty', section: 'text' },
  { type: 'search-text' },
  { type: 'text-pending' },
  { type: 'file', fileResult: fileResult(1), collapsed: false },
  { type: 'file', fileResult: fileResult(3), collapsed: true },
  { type: 'match', fileResult: fileResult(1), match: matchFixture(), matchIndex: 0 }
]

function renderCombinedRows(scopeLabel?: string) {
  return render(
    <TranslationScopeProvider>
      <TooltipProvider>
        <div>
          {combinedRows.map((row, index) => (
            <CombinedSearchRowView
              key={JSON.stringify(row)}
              row={row}
              replace={replaceModel()}
              index={index}
              active={false}
              onActivate={noop}
              scopeLabel={scopeLabel}
              query="cart"
              rowActions={ROW_ACTIONS_STUB}
              toNode={() => null}
              workspaceId={null}
              onMenuClosed={noop}
            />
          ))}
        </div>
      </TooltipProvider>
    </TranslationScopeProvider>
  )
}

let resolvePlan: ((plan: SearchReplacePlan | null) => void) | null = null

beforeEach(async () => {
  await setRendererUiLanguage('en')
  mocks.planSearchReplace.mockReset()
  resolvePlan = null
})

afterEach(async () => {
  cleanup()
  vi.clearAllMocks()
  document.body.innerHTML = ''
  await act(async () => {
    await setRendererUiLanguage('en')
  })
  expect(i18n.language).toBe('en')
})

describe('file explorer, search, replace and result counts', () => {
  it('switches explorer empty and error states between English and Chinese', async () => {
    const view = render(
      <TranslationScopeProvider>
        <FileExplorerTreeStatus isLoading={false} error="EACCES" isEmpty={false} scopedToFolder />
      </TranslationScopeProvider>
    )
    expect(screen.getByText(/Could not load this folder:/)).toBeTruthy()
    expect(screen.getByText(/EACCES/)).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByText(/无法加载此文件夹：/)).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('en')
    })
    view.rerender(
      <TranslationScopeProvider>
        <FileExplorerTreeStatus isLoading={false} error="EACCES" isEmpty={false} />
      </TranslationScopeProvider>
    )
    expect(screen.getByText(/Could not load files for this workspace:/)).toBeTruthy()
    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByText(/无法加载此工作区的文件：/)).toBeTruthy()
    await act(async () => {
      await setRendererUiLanguage('en')
    })

    view.rerender(
      <TranslationScopeProvider>
        <FileExplorerTreeStatus isLoading={false} error={null} isEmpty />
      </TranslationScopeProvider>
    )
    expect(screen.getByText('No files in this workspace')).toBeTruthy()
    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByText('此工作区中没有文件')).toBeTruthy()
    await act(async () => {
      await setRendererUiLanguage('en')
    })
    view.rerender(
      <TranslationScopeProvider>
        <FileExplorerTreeStatus isLoading={false} error={null} isEmpty scopedToFolder />
      </TranslationScopeProvider>
    )
    expect(screen.getByText('No files in this folder')).toBeTruthy()
    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByText('此文件夹中没有文件')).toBeTruthy()
  })

  it('switches explorer toolbar action labels and more-actions menu copy between English and Chinese', async () => {
    render(
      <TranslationScopeProvider>
        <TooltipProvider>
          <FileExplorerToolbar
            repoName="Repo"
            worktreePath="/repo"
            refresh={{
              isRefreshing: false,
              showRefreshSpinner: false,
              handleRefresh: vi.fn()
            }}
            canCollapseAll
            onCollapseAll={vi.fn()}
            showGitIgnoredFilesToggle
            showGitIgnoredFiles={false}
            onToggleGitIgnoredFiles={vi.fn()}
            compactFolders
            onCompactFoldersChange={vi.fn()}
            showDotfiles={false}
            onToggleDotfiles={vi.fn()}
            searchOpen={false}
            hasActiveSearchFilters={false}
            onToggleSearch={vi.fn()}
            canLocateActiveFile
            onLocateActiveFile={vi.fn()}
          />
        </TooltipProvider>
      </TranslationScopeProvider>
    )
    expect(screen.getByRole('button', { name: 'Search files' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Locate Current File' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Collapse All' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh Explorer' })).toBeTruthy()
    const more = screen.getByRole('button', { name: 'More Explorer Actions' })
    expect(more).toBeTruthy()
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
    expect(await screen.findByText('Show Dotfiles')).toBeTruthy()
    expect(screen.getByText('Show Git Ignored Files')).toBeTruthy()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByRole('button', { name: '搜索文件' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '定位当前文件' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '全部折叠' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新文件管理器' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '更多文件管理器操作' })).toBeTruthy()
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多文件管理器操作' }), {
      button: 0,
      ctrlKey: false
    })
    expect(await screen.findByText('显示点文件')).toBeTruthy()
    expect(screen.getByText('显示 Git 忽略的文件')).toBeTruthy()
  })

  it('switches search query hints, replace row and filter controls between English and Chinese', async () => {
    const inputRef = { current: null }
    const view = render(
      <TranslationScopeProvider>
        <TooltipProvider>
          <SearchQueryRow
            inputRef={inputRef}
            query="cart"
            loading={false}
            expanded={false}
            caseSensitive={false}
            wholeWord={false}
            useRegex={false}
            filtersOpen
            filterSummary="Include: src/**"
            replaceOpen
            onToggleReplace={noop}
            onQueryChange={noop}
            onKeyDown={noop}
            onClearSearch={noop}
            onCloseSearch={noop}
            onToggleCaseSensitive={noop}
            onToggleWholeWord={noop}
            onToggleRegex={noop}
            onToggleFilters={noop}
          />
          <SearchReplaceRow
            open
            regionId="replace-region"
            replaceText="basket"
            preserveCase={false}
            onReplaceTextChange={noop}
            onTogglePreserveCase={noop}
          />
          <SearchFilters
            open
            regionId="filters-region"
            includePattern="src/**"
            excludePattern="dist/**"
            onIncludeChange={noop}
            onExcludeChange={noop}
          />
        </TooltipProvider>
      </TranslationScopeProvider>
    )
    expect(screen.getByRole('combobox', { name: 'Search files' })).toBeTruthy()
    expect(screen.getByPlaceholderText('Search')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Match Case' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Match Whole Word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Use Regular Expression' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Toggle Replace' })).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'Toggle search details (Include: src/**)' })
    ).toBeTruthy()
    expect(screen.getByPlaceholderText('Replace')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Preserve Case' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('2 active')
    expect(screen.getByText('files to include')).toBeTruthy()
    expect(screen.getByText('files to exclude')).toBeTruthy()
    expect(screen.getByPlaceholderText('e.g. *.ts, src/**')).toBeTruthy()
    expect(screen.getByPlaceholderText('e.g. *.min.js, dist/**')).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByRole('combobox', { name: '搜索文件' })).toBeTruthy()
    expect(screen.getByPlaceholderText('搜索')).toBeTruthy()
    expect(screen.getByRole('button', { name: '清除搜索' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '区分大小写' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '匹配整个单词' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '使用正则表达式' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '切换替换' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '切换搜索详情 (Include: src/**)' })).toBeTruthy()
    expect(screen.getByPlaceholderText('替换')).toBeTruthy()
    expect(screen.getByRole('button', { name: '保留大小写' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('2 个已启用')
    expect(screen.getByText('要包含的文件')).toBeTruthy()
    expect(screen.getByText('要排除的文件')).toBeTruthy()
    expect(screen.getByPlaceholderText('例如 *.ts、src/**')).toBeTruthy()
    expect(screen.getByPlaceholderText('例如 *.min.js、dist/**')).toBeTruthy()
    view.unmount()
  })

  it('switches combined search states, actions and singular/plural result aria labels', async () => {
    renderCombinedRows('src/cart')
    expect(screen.getByText('Files in src/cart')).toBeTruthy()
    expect(screen.getByText('Text in workspace')).toBeTruthy()
    expect(screen.getByText('Show all 12')).toBeTruthy()
    expect(screen.getByText('Search failed')).toBeTruthy()
    expect(screen.getByText('Too many matches')).toBeTruthy()
    expect(screen.getByText('No results')).toBeTruthy()
    expect(screen.getByText('No files')).toBeTruthy()
    expect(screen.getByText('No matches')).toBeTruthy()
    expect(screen.getByText('Search text for "cart"')).toBeTruthy()
    expect(screen.getByText('Searching…')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Replace All' })).toBeTruthy()
    expect(
      screen.getByRole('option', { name: 'CartDrawer.tsx, src/cart, 1 match, expanded' })
    ).toBeTruthy()
    expect(
      screen.getByRole('option', { name: 'CartDrawer.tsx, src/cart, 3 matches, collapsed' })
    ).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Line 9: const cart = 1' })).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByText('src/cart 中的文件')).toBeTruthy()
    expect(screen.getByText('工作区中的文本')).toBeTruthy()
    expect(screen.getByText('显示全部 12 项')).toBeTruthy()
    expect(screen.getByText('搜索失败')).toBeTruthy()
    expect(screen.getByText('匹配项过多')).toBeTruthy()
    expect(screen.getByText('无结果')).toBeTruthy()
    expect(screen.getByText('没有文件')).toBeTruthy()
    expect(screen.getByText('无匹配项')).toBeTruthy()
    expect(screen.getByText('在文本中搜索“cart”')).toBeTruthy()
    expect(screen.getByText('正在搜索…')).toBeTruthy()
    expect(screen.getByRole('button', { name: '全部替换' })).toBeTruthy()
    expect(
      screen.getByRole('option', { name: 'CartDrawer.tsx，src/cart，1 个匹配项，已展开' })
    ).toBeTruthy()
    expect(
      screen.getByRole('option', { name: 'CartDrawer.tsx，src/cart，3 个匹配项，已折叠' })
    ).toBeTruthy()
    expect(screen.getByRole('option', { name: '第 9 行：const cart = 1' })).toBeTruthy()

    fireEvent.contextMenu(
      screen.getByRole('option', { name: 'CartDrawer.tsx，src/cart，1 个匹配项，已展开' })
    )
    expect(await screen.findByText('复制路径')).toBeTruthy()
    expect(screen.getByText('替换此文件中的全部')).toBeTruthy()
  })

  it('switches replace preview loading, binary error, title and actions between English and Chinese', async () => {
    const pending = new Promise<SearchReplacePlan | null>((resolve) => {
      resolvePlan = resolve
    })
    mocks.planSearchReplace.mockReturnValue(pending)
    const targetFile = {
      owner: { worktreeId: 'wt-1', runtimeEnvironmentId: null },
      filePath: '/repo/src/a.ts',
      relativePath: 'src/a.ts'
    }
    const match = matchFixture()
    render(
      <TranslationScopeProvider>
        <SearchReplacePreviewDialog
          target={{
            file: targetFile,
            matches: [match],
            focusLine: 9
          }}
          options={{ query: 'cart', caseSensitive: false, wholeWord: false, useRegex: false }}
          replace={{ text: 'basket', preserveCase: false }}
          onClose={vi.fn()}
          onConfirm={async () => true}
        />
      </TranslationScopeProvider>
    )
    expect(screen.getByText('Loading preview...')).toBeTruthy()
    expect(screen.getByText('a.ts ↔ a.ts (Replace Preview)')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Replace All in File' })).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'Replace All in File' }).hasAttribute('disabled')
    ).toBe(true)

    await act(async () => {
      resolvePlan?.(null)
    })
    expect(await screen.findByText('Binary files have no preview.')).toBeTruthy()

    mocks.planSearchReplace.mockReturnValue(Promise.resolve(null))
    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(await screen.findByText('a.ts ↔ a.ts（替换预览）')).toBeTruthy()
    expect(await screen.findByText('二进制文件没有预览')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '关闭' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: '替换此文件中的全部' })).toBeTruthy()
  })
})
