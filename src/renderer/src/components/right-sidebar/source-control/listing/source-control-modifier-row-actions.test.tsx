// @vitest-environment happy-dom
import { useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import {
  createEmptySplitGroupMock,
  openDiffMock,
  openFileMock
} from './use-row-opening.test-fixture'
import type { FlatEntry } from './use-selection'

vi.mock('@/store', async () => ({
  useAppStore: (await import('./use-row-opening.test-fixture')).rowOpeningTestStore
}))
vi.mock('@/store/index', async () => ({
  useAppStore: (await import('./use-row-opening.test-fixture')).rowOpeningTestStore
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))

import { useSourceControlSelection } from './use-selection'
import { useSourceControlRowOpening } from './use-row-opening'
import { isSourceControlAltSplitOpenModifier } from './split-open'

const ENTRIES: FlatEntry[] = ['a.ts', 'b.ts'].map((path) => ({
  key: `unstaged:${path}`,
  area: 'unstaged',
  entry: { path, status: 'modified', area: 'unstaged' } satisfies GitStatusEntry
}))

const ENTRIES_BY_KEY = new Map(ENTRIES.map((entry) => [entry.key, entry]))
const NO_BRANCH_PATHS = new Set<string>()

function Harness(): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const opening = useSourceControlRowOpening({
    splitOpenModifier: isSourceControlAltSplitOpenModifier,
    activeWorktreeId: 'wt',
    worktreePath: '/repo',
    flatEntriesByKey: ENTRIES_BY_KEY,
    visibleBranchPaths: NO_BRANCH_PATHS,
    branchSummary: null
  })
  const { selectedKeys, handleSelect } = useSourceControlSelection({
    flatEntries: ENTRIES,
    flatEntriesByKey: ENTRIES_BY_KEY,
    onOpenDiff: opening.handleOpenDiff,
    shouldOpenAsSplit: isSourceControlAltSplitOpenModifier,
    containerRef
  })
  return (
    <div data-source-control-worktree="" ref={containerRef}>
      {ENTRIES.map(({ key, entry }) => (
        <div
          key={key}
          data-testid={`row-${entry.path}`}
          data-selected={selectedKeys.has(key) ? 'true' : 'false'}
          onClick={(event) => handleSelect(event, key, entry)}
        >
          <button
            type="button"
            data-testid={`open-${entry.path}`}
            onClick={(event) => {
              event.stopPropagation()
              opening.handleOpenFile(entry, event)
            }}
          >
            open
          </button>
        </div>
      ))}
    </div>
  )
}

function selected(path: string): string | undefined {
  return screen.getByTestId(`row-${path}`).dataset.selected
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(cleanup)

describe('Modifier row clicks and split open', () => {
  it('keeps Ctrl and Shift clicks selecting rows without splitting or opening files', () => {
    render(<Harness />)

    fireEvent.click(screen.getByTestId('row-a.ts'), { ctrlKey: true })
    fireEvent.click(screen.getByTestId('row-b.ts'), { ctrlKey: true })
    expect(selected('a.ts')).toBe('true')
    expect(selected('b.ts')).toBe('true')
    expect(openDiffMock).not.toHaveBeenCalled()
    expect(openFileMock).not.toHaveBeenCalled()
    expect(createEmptySplitGroupMock).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('row-a.ts'))
    expect(selected('a.ts')).toBe('false')
    expect(selected('b.ts')).toBe('false')
    expect(openDiffMock).toHaveBeenCalledOnce()
    expect(createEmptySplitGroupMock).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('row-b.ts'), { shiftKey: true })
    expect(selected('a.ts')).toBe('true')
    expect(selected('b.ts')).toBe('true')
    expect(openDiffMock).toHaveBeenCalledOnce()
    expect(openFileMock).not.toHaveBeenCalled()
    expect(createEmptySplitGroupMock).not.toHaveBeenCalled()
  })

  it('splits only an Alt-clicked row diff and clears the multi-selection without opening the file', () => {
    render(<Harness />)

    fireEvent.click(screen.getByTestId('row-a.ts'), { ctrlKey: true })
    expect(selected('a.ts')).toBe('true')

    fireEvent.click(screen.getByTestId('row-b.ts'), { altKey: true })
    expect(selected('a.ts')).toBe('false')
    expect(selected('b.ts')).toBe('false')
    expect(createEmptySplitGroupMock).toHaveBeenCalledOnce()
    expect(openDiffMock).toHaveBeenCalledOnce()
    expect(openDiffMock.mock.lastCall?.[1]).toBe('/repo/b.ts')
    expect(openDiffMock.mock.lastCall?.[5]).toMatchObject({ targetGroupId: 'split-group' })
    expect(openFileMock).not.toHaveBeenCalled()
  })

  it('uses the inline Open File split modifier without changing the row selection', () => {
    render(<Harness />)

    fireEvent.click(screen.getByTestId('row-a.ts'), { ctrlKey: true })
    fireEvent.click(screen.getByTestId('open-b.ts'), { ctrlKey: true })
    expect(selected('a.ts')).toBe('true')
    expect(selected('b.ts')).toBe('false')
    expect(openDiffMock).not.toHaveBeenCalled()
    expect(openFileMock).toHaveBeenCalledOnce()
    expect(openFileMock.mock.lastCall?.[1]).toMatchObject({ targetGroupId: 'split-group' })
  })
})
