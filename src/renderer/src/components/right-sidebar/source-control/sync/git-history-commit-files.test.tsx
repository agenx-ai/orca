// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContextMenuItem } from '@/components/ui/context-menu'
import type { GitBranchChangeEntry } from '../../../../../../shared/git/diff/git-diff-compare-types'
import { ScmViewRowSelection } from '../scm/views/scm-view-row-selection'
import { ScmViewsFilesLayoutProvider } from '../scm/views/scm-views-files-layout-context'
import { GitHistoryCommitFiles } from './git-history-commit-files'

function makeEntries(paths: readonly string[]): GitBranchChangeEntry[] {
  return paths.map((path) => ({ path, status: 'modified', added: 2, removed: 1 }))
}

const SIX_ENTRIES = makeEntries([
  'src/a/b/one.ts',
  'src/a/b/two.ts',
  'src/a/c/three.ts',
  'src/a/c/four.ts',
  'src/a/c/five.ts',
  'README.md'
])

afterEach(() => {
  cleanup()
})

describe('GitHistoryCommitFiles layout and interactions', () => {
  it('stays flat outside ScmViewsFilesLayoutProvider even above the auto threshold', () => {
    render(
      <GitHistoryCommitFiles
        state={{ status: 'ready', entries: SIX_ENTRIES }}
        onOpenFile={vi.fn()}
      />
    )

    expect(screen.queryAllByTestId('git-history-commit-dir')).toHaveLength(0)
    const rows = screen.getAllByTestId('git-history-commit-file')
    expect(rows).toHaveLength(6)
    expect(rows[0]?.textContent).toContain('one.ts')
    expect(rows[0]?.textContent).toContain('src/a/b')
  })

  it('switches automatically at the threshold under auto layout', () => {
    const five = SIX_ENTRIES.slice(0, 5)
    const { rerender } = render(
      <ScmViewsFilesLayoutProvider value="auto">
        <GitHistoryCommitFiles state={{ status: 'ready', entries: five }} onOpenFile={vi.fn()} />
      </ScmViewsFilesLayoutProvider>
    )

    expect(screen.queryAllByTestId('git-history-commit-dir')).toHaveLength(0)

    rerender(
      <ScmViewsFilesLayoutProvider value="auto">
        <GitHistoryCommitFiles
          state={{ status: 'ready', entries: SIX_ENTRIES }}
          onOpenFile={vi.fn()}
        />
      </ScmViewsFilesLayoutProvider>
    )

    const dirs = screen.getAllByTestId('git-history-commit-dir')
    expect(dirs.map((node) => node.getAttribute('data-dir-path'))).toEqual([
      'src/a',
      'src/a/b',
      'src/a/c'
    ])
    expect(dirs[0]?.textContent).toContain('src/a')
  })

  it('keeps click, double-click, selection, inline action, and context menu identical in tree layout', () => {
    const onOpenFile = vi.fn()
    const onInline = vi.fn()
    const onMenu = vi.fn()
    const entries = makeEntries(['src/nested/deep/app.ts', 'README.md'])

    render(
      <ScmViewRowSelection>
        <ScmViewsFilesLayoutProvider value="tree">
          <GitHistoryCommitFiles
            selectionPrefix="commit:c1"
            state={{ status: 'ready', entries }}
            onOpenFile={onOpenFile}
            fileActions={{
              inline: (entry) => (
                <button
                  type="button"
                  data-testid={`inline-${entry.path}`}
                  onClick={() => onInline(entry.path)}
                >
                  Open
                </button>
              ),
              menu: (entry) => (
                <ContextMenuItem
                  data-testid={`menu-${entry.path}`}
                  onSelect={() => onMenu(entry.path)}
                >
                  Restore {entry.path}
                </ContextMenuItem>
              )
            }}
          />
        </ScmViewsFilesLayoutProvider>
      </ScmViewRowSelection>
    )

    const fileRow = screen
      .getAllByTestId('git-history-commit-file')
      .find((row) => row.textContent?.includes('app.ts'))
    expect(fileRow).toBeDefined()
    expect(fileRow?.textContent).not.toContain('src/nested/deep')

    fireEvent.click(fileRow!)
    expect(fileRow?.getAttribute('data-current')).toBe('true')
    expect(onOpenFile).toHaveBeenNthCalledWith(1, entries[0], {
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false
    })

    fireEvent.doubleClick(fileRow!)
    expect(onOpenFile).toHaveBeenNthCalledWith(2, entries[0], {
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      openAsPermanent: true
    })

    fireEvent.click(screen.getByTestId('inline-src/nested/deep/app.ts'))
    expect(onInline).toHaveBeenCalledWith('src/nested/deep/app.ts')

    fireEvent.contextMenu(fileRow!)
    fireEvent.click(screen.getByTestId('menu-src/nested/deep/app.ts'))
    expect(onMenu).toHaveBeenCalledWith('src/nested/deep/app.ts')
  })

  it('collapses and expands directories on click and Left/Right arrow keys', () => {
    const entries = makeEntries(['src/a/b/alpha.ts', 'src/a/c/beta.ts', 'README.md'])

    render(
      <ScmViewRowSelection>
        <ScmViewsFilesLayoutProvider value="tree">
          <GitHistoryCommitFiles
            selectionPrefix="commit:c2"
            state={{ status: 'ready', entries }}
            onOpenFile={vi.fn()}
          />
        </ScmViewsFilesLayoutProvider>
      </ScmViewRowSelection>
    )

    const rootDir = screen
      .getAllByTestId('git-history-commit-dir')
      .find((node) => node.getAttribute('data-dir-path') === 'src/a')
    expect(rootDir).toBeDefined()
    expect(rootDir?.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByTestId('git-history-commit-file')).toHaveLength(3)

    // ArrowLeft collapses an expanded directory and hides nested files and folders.
    fireEvent.keyDown(rootDir!, { key: 'ArrowLeft' })
    expect(rootDir?.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getAllByTestId('git-history-commit-dir')).toHaveLength(1)
    expect(screen.getAllByTestId('git-history-commit-file')).toHaveLength(1)

    // Repeated ArrowLeft stays collapsed.
    fireEvent.keyDown(rootDir!, { key: 'ArrowLeft' })
    expect(rootDir?.getAttribute('aria-expanded')).toBe('false')

    // ArrowRight expands it back.
    fireEvent.keyDown(rootDir!, { key: 'ArrowRight' })
    expect(rootDir?.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByTestId('git-history-commit-file')).toHaveLength(3)

    // Click toggles collapse as well.
    fireEvent.click(rootDir!)
    expect(rootDir?.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getAllByTestId('git-history-commit-file')).toHaveLength(1)
  })
})
