// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { FileExplorerToolbar } from './FileExplorerToolbar'

vi.mock('@/components/sidebar/workspace-actions/open/WorktreeOpenInMenu', () => ({
  WorktreeOpenInMenuItems: () => null
}))

function renderToolbar(
  overrides: { canLocateActiveFile?: boolean; onLocateActiveFile?: () => void } = {}
) {
  const onLocateActiveFile = overrides.onLocateActiveFile ?? vi.fn()
  const view = render(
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
          canLocateActiveFile={overrides.canLocateActiveFile ?? true}
          onLocateActiveFile={onLocateActiveFile}
        />
      </TooltipProvider>
    </TranslationScopeProvider>
  )
  return { view, onLocateActiveFile }
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
})

afterEach(async () => {
  cleanup()
  document.body.innerHTML = ''
  await act(async () => {
    await setRendererUiLanguage('en')
  })
})

describe('FileExplorerToolbar locate current file', () => {
  it('places the locate button directly after the search button', () => {
    const { view } = renderToolbar()
    const search = view.container.querySelector('[data-explorer-search-toggle]')
    const locate = view.container.querySelector('[data-explorer-locate-active-file]')
    if (!search || !locate) {
      throw new Error('expected search and locate toolbar buttons')
    }
    expect(search.compareDocumentPosition(locate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(search.nextElementSibling).toBe(locate)
  })

  it('invokes onLocateActiveFile when enabled', () => {
    const { onLocateActiveFile } = renderToolbar()
    const locate = screen.getByRole('button', { name: 'Locate Current File' })
    expect(locate.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(locate)
    expect(onLocateActiveFile).toHaveBeenCalledTimes(1)
  })

  it('marks the button aria-disabled and ignores clicks when disabled', () => {
    const { onLocateActiveFile } = renderToolbar({ canLocateActiveFile: false })
    const locate = screen.getByRole('button', { name: 'Locate Current File' })
    expect(locate.getAttribute('aria-disabled')).toBe('true')
    expect(locate.hasAttribute('disabled')).toBe(false)
    fireEvent.click(locate)
    expect(onLocateActiveFile).not.toHaveBeenCalled()
  })
})
