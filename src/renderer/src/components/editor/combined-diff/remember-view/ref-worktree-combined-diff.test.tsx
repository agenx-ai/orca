// @vitest-environment happy-dom
import { useCallback, useRef, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import type { GitDiffResult } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { useEditorTypography } from '@/lib/editor/appearance/use-editor-typography'
import { createProgrammaticScrollMarks } from '@/lib/list-interaction/virtualized-scrolling/programmatic-scroll-marks'
import { DiffSectionBody } from '../../diff/sections/DiffSectionBody'
import type { DiffSection } from '../../diff/sections/diff-section-types'
import { CombinedDiffFileTree } from '../browse-files/combined-diff-file-tree'
import { useCombinedDiffTreeNavigation } from '../browse-files/use-combined-diff-tree-navigation'
import { useCombinedDiffSectionLoadRegistry } from '../load-sections/combined-diff-section-load-registry'
import { useCombinedDiffSectionLoader } from '../load-sections/use-combined-diff-section-loader'
import { useCombinedDiffSectionRetry } from '../load-sections/use-combined-diff-section-retry'
import {
  EMPTY_GIT_BRANCH_ENTRIES,
  EMPTY_GIT_STATUS_ENTRIES,
  useCombinedDiffEntrySet
} from '../resolve-changes/use-combined-diff-entry-set'
import { useCombinedDiffSectionIndexMap } from '../resolve-changes/use-combined-diff-section-index-map'
import { combinedDiffViewPreferences } from './combined-diff-view-memory'
import { clearCombinedDiffViewMemory } from './combined-diff-view-cache'
import { readCombinedDiffViewSeed } from './combined-diff-view-seed'
import { useCombinedDiffViewPersist } from './use-combined-diff-view-persist'
import { useCombinedDiffViewRestore } from './use-combined-diff-view-restore'
import { useCombinedDiffScrollPersistence } from '../scroll-viewport/use-combined-diff-scroll-persistence'

vi.mock('@/lib/editor/monaco/monaco-setup', () => ({ monaco: {} }))
vi.mock('@monaco-editor/react', () => ({
  DiffEditor: () => null
}))

const mocks = vi.hoisted(() => ({ refDiff: vi.fn() }))

vi.mock('@/runtime/source-control/git/runtime-git-diff-client', () => ({
  getRuntimeGitBranchDiff: vi.fn(),
  getRuntimeGitCommitDiff: vi.fn(),
  getRuntimeGitDiff: vi.fn(),
  getRuntimeGitRefWorkingTreeDiff: mocks.refDiff,
  gitDiffEncodingFromSettings: (
    settings: { diffFileEncoding?: string; diffGuessFileEncoding?: boolean } | null
  ) => ({
    ...(settings?.diffFileEncoding && settings.diffFileEncoding !== 'utf8'
      ? { fileEncoding: settings.diffFileEncoding }
      : {}),
    guessFileEncoding: settings?.diffGuessFileEncoding !== false
  })
}))

vi.mock('@/components/editor/combined-diff/load-sections/combined-diff-section-connection', () => ({
  acquireCombinedDiffSectionOperation: () => ({
    context: {
      target: { kind: 'local' },
      worktreeId: 'wt-ref-test',
      worktreePath: '/repo'
    },
    assertCurrent: () => {}
  })
}))

type RefDiffArgs = { commitOid: string; filePath: string; oldPath?: string }

function textDiff(originalContent: string, modifiedContent: string): GitDiffResult {
  return {
    kind: 'text',
    originalContent,
    modifiedContent,
    originalIsBinary: false,
    modifiedIsBinary: false
  }
}

function makeRefWorktreeFile(entries: OpenFile['refWorktreeEntriesSnapshot']): OpenFile {
  return makeOpenFile({
    id: 'ref-worktree-tab',
    filePath: '/repo',
    relativePath: '',
    worktreeId: 'wt-ref-test',
    mode: 'diff',
    diffSource: 'combined-ref-worktree',
    refWorktreeCompare: {
      ref: 'main',
      label: 'main',
      commitOid: 'a'.repeat(40)
    },
    refWorktreeEntriesSnapshot: entries
  })
}

const DEFAULT_ENTRIES = [
  { path: 'src/a.ts', status: 'modified' as const, added: 1, removed: 1 },
  { path: 'src/b.ts', status: 'added' as const, added: 2, removed: 0 }
]

function Harness({
  file,
  viewStateKey,
  onScrollToIndex
}: {
  file: OpenFile
  viewStateKey: string
  onScrollToIndex?: (index: number) => void
}) {
  const [sections, setSections] = useState<DiffSection[]>([])
  const [sectionHeights, setSectionHeights] = useState<Record<number, number>>({})
  const [generation, setGeneration] = useState(0)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const [viewSeed] = useState(() => readCombinedDiffViewSeed(viewStateKey, file.worktreeId))
  const [viewSeedConsumed, setViewSeedConsumed] = useState(viewSeed.unsavedEntries.length === 0)
  const markViewSeedConsumed = useCallback(() => setViewSeedConsumed(true), [])
  const registry = useCombinedDiffSectionLoadRegistry(sections)
  const entrySet = useCombinedDiffEntrySet({
    file,
    gitStatusEntries: EMPTY_GIT_STATUS_ENTRIES,
    liveBranchEntries: EMPTY_GIT_BRANCH_ENTRIES,
    sectionsRef: registry.sectionsRef,
    viewSeed,
    viewSeedConsumed
  })
  const restore = useCombinedDiffViewRestore({
    entrySet,
    file,
    gitStatusEntries: EMPTY_GIT_STATUS_ENTRIES,
    registry,
    setGeneration,
    setSectionHeights,
    setSections,
    viewSeed,
    onViewSeedConsumed: markViewSeedConsumed,
    viewStateKey
  })
  const { loadDeferredSection } = useCombinedDiffSectionLoader({
    entrySet,
    file,
    isVisible: true,
    generation,
    registry,
    sectionCount: sections.length,
    setSectionHeights,
    setSections
  })
  const { ensureSectionLoaded, retrySection } = useCombinedDiffSectionRetry({
    invalidateViewStateCache: restore.invalidateViewStateCache,
    registry,
    setSectionHeights,
    setSections
  })
  useCombinedDiffViewPersist({
    combinedGitStatusSignature: '',
    entryCount: entrySet.entries.length,
    entrySignature: entrySet.entrySignature,
    loadedIndicesRef: registry.loadedIndicesRef,
    memoryLeaseRef: restore.memoryLeaseRef,
    scrollContainerRef,
    sectionHeights,
    sections,
    viewStateKey
  })
  const programmaticScrollMarks = useRef(createProgrammaticScrollMarks()).current
  const noopAnchors = useRef({
    persistScrollAnchor: () => {},
    scrollToSectionIndex: () => {},
    recordDomScrollAnchor: () => false,
    recordVirtualScrollAnchor: () => {},
    writeScrollAnchor: () => {}
  }).current
  useCombinedDiffScrollPersistence({
    anchors: noopAnchors,
    entrySignature: entrySet.entrySignature,
    hasDirectScrollInput: () => false,
    latestDomScrollAnchorRef: restore.latestDomScrollAnchorRef,
    memoryLeaseRef: restore.memoryLeaseRef,
    programmaticScrollMarks,
    scrollAnchorRef: restore.scrollAnchorRef,
    scrollContainerRef,
    scrollOffsetRef: restore.scrollOffsetRef,
    sectionCount: sections.length,
    sectionHeights,
    sections,
    setClampRestoreCount: () => {},
    updateScrollbar: () => {},
    viewStateKey
  })
  const sectionIndexByKey = useCombinedDiffSectionIndexMap({
    entrySignature: entrySet.entrySignature,
    sections
  })
  const markDirectScrollInput = useCallback(() => {}, [])
  const toggleSection = useCallback(
    (index: number) => {
      const section = registry.sectionsRef.current[index]
      const shouldLoadAfterExpand = section?.collapsed ?? false
      const anchor = restore.scrollAnchorRef.current
      if (section && !section.collapsed && anchor?.key === section.key) {
        anchor.offset = 0
      }
      setSections((prev) =>
        prev.map((existing, sectionIndex) =>
          sectionIndex === index ? { ...existing, collapsed: !existing.collapsed } : existing
        )
      )
      if (shouldLoadAfterExpand) {
        registry.loadSchedulerRef.current.request(index)
      }
    },
    [registry.loadSchedulerRef, registry.sectionsRef, restore.scrollAnchorRef]
  )
  const treeNavigation = useCombinedDiffTreeNavigation({
    ensureSectionLoaded,
    entrySignature: entrySet.entrySignature,
    markDirectScrollInput,
    scrollToIndex: (index) => onScrollToIndex?.(index),
    sectionIndexByKey,
    sections,
    sectionsRef: registry.sectionsRef,
    toggleSection,
    treeMode: entrySet.treeMode
  })
  const typography = useEditorTypography('diff')
  return (
    <div
      data-testid="combined-harness"
      data-tree-mode={entrySet.treeMode}
      data-active-key={treeNavigation.activeTreeSectionKey ?? ''}
      data-scroll-offset={restore.scrollOffsetRef.current}
    >
      <div
        ref={(node) => {
          scrollContainerRef.current = node
        }}
        data-testid="scroll-container"
      >
        {sections.map((section, index) => (
          <div
            key={section.key}
            data-testid={`section-${index}`}
            data-section-key={section.key}
            data-collapsed={section.collapsed ? 'true' : 'false'}
            data-loading={section.loading ? 'true' : 'false'}
            data-error={section.error ?? ''}
            data-original={section.originalContent}
            data-modified={section.modifiedContent}
            data-height={sectionHeights[index] ?? ''}
            data-loaded={registry.loadedIndicesRef.current.has(index) ? 'true' : 'false'}
          >
            <button type="button" onClick={() => toggleSection(index)}>
              {`toggle-${index}`}
            </button>
            <button
              type="button"
              onClick={() => setSectionHeights((previous) => ({ ...previous, [index]: 240 }))}
            >
              {`height-${index}`}
            </button>
            {!section.collapsed && (
              <DiffSectionBody
                section={section}
                index={index}
                sectionBodyHeight={sectionHeights[index]}
                useIntrinsicImageHeight={false}
                isBranchMode={false}
                sideBySide={false}
                isDark={false}
                language="plaintext"
                modelPathBase={`${file.id}:${index}`}
                isEditable={false}
                typography={typography}
                diffWordWrap={false}
                diffShowWhitespace={false}
                onRetrySection={retrySection}
                onLoadDeferredSection={loadDeferredSection}
                onSaveLimitedDiff={() => {}}
                onMount={() => {}}
              />
            )}
          </div>
        ))}
      </div>
      <CombinedDiffFileTree
        mode={entrySet.treeMode}
        worktreePath={file.filePath}
        entries={entrySet.entries}
        sectionIndexByKey={treeNavigation.sectionIndexByKey}
        activeSectionKey={treeNavigation.activeTreeSectionKey}
        viewedSectionKeys={treeNavigation.viewedSectionKeys}
        collapsed={false}
        onCollapsedChange={() => {}}
        onNavigate={treeNavigation.handleTreeNavigate}
      />
    </div>
  )
}

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver)
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture') },
    editorFontZoomLevel: 0
  })
  mocks.refDiff.mockReset()
  combinedDiffViewPreferences.collapsed = null
  combinedDiffViewPreferences.fileTreeCollapsed = null
  clearCombinedDiffViewMemory()
})

afterEach(() => {
  cleanup()
  clearCombinedDiffViewMemory()
  combinedDiffViewPreferences.collapsed = null
  combinedDiffViewPreferences.fileTreeCollapsed = null
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('loads a real ref-worktree combined diff tab and its file sections', async () => {
  mocks.refDiff.mockImplementation(
    async (_context: unknown, args: RefDiffArgs): Promise<GitDiffResult> => {
      if (args.filePath === 'src/a.ts') {
        return textDiff('old a', 'new a')
      }
      return textDiff('', 'added b')
    }
  )
  const file = makeRefWorktreeFile(DEFAULT_ENTRIES)
  render(<Harness file={file} viewStateKey="ref-worktree-load" />)

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-0').dataset.modified).toBe('new a')
    expect(screen.getByTestId('section-1').dataset.modified).toBe('added b')
  })
  expect(screen.getByTestId('combined-harness').dataset.treeMode).toBe('ref-worktree')
  expect(screen.getByTestId('section-0').dataset.sectionKey).toBe('ref-worktree:src/a.ts')
  expect(screen.getByTestId('section-1').dataset.sectionKey).toBe('ref-worktree:src/b.ts')
  expect(mocks.refDiff).toHaveBeenCalledTimes(2)
  expect(mocks.refDiff).toHaveBeenCalledWith(
    expect.anything(),
    { commitOid: 'a'.repeat(40), filePath: 'src/a.ts' },
    { wakeWslDistro: false }
  )
})

it('file tree navigation jumps to and expands the target ref-worktree section', async () => {
  combinedDiffViewPreferences.collapsed = true
  mocks.refDiff.mockImplementation(
    async (_context: unknown, args: RefDiffArgs): Promise<GitDiffResult> =>
      textDiff(`old ${args.filePath}`, `new ${args.filePath}`)
  )
  const scrollToIndex = vi.fn()
  const file = makeRefWorktreeFile(DEFAULT_ENTRIES)
  render(
    <Harness file={file} viewStateKey="ref-worktree-tree-jump" onScrollToIndex={scrollToIndex} />
  )

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-0').dataset.collapsed).toBe('true')
    expect(screen.getByTestId('section-1').dataset.collapsed).toBe('true')
  })
  expect(mocks.refDiff).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: /b\.ts/ }))

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-1').dataset.collapsed).toBe('false')
    expect(screen.getByTestId('section-1').dataset.modified).toBe('new src/b.ts')
  })
  expect(screen.getByTestId('section-0').dataset.collapsed).toBe('true')
  expect(screen.getByTestId('combined-harness').dataset.activeKey).toBe('ref-worktree:src/b.ts')
  expect(scrollToIndex).toHaveBeenCalledWith(1)
  expect(mocks.refDiff).toHaveBeenCalledTimes(1)
  expect(mocks.refDiff.mock.calls[0]?.[1]).toMatchObject({ filePath: 'src/b.ts' })
})

it('remounting a view restores the previous ref-worktree sections, collapse state, heights and scroll', async () => {
  mocks.refDiff.mockImplementation(
    async (_context: unknown, args: RefDiffArgs): Promise<GitDiffResult> =>
      textDiff(`old ${args.filePath}`, `new ${args.filePath}`)
  )
  const file = makeRefWorktreeFile(DEFAULT_ENTRIES)
  const first = render(<Harness file={file} viewStateKey="ref-worktree-restore" />)

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-0').dataset.modified).toBe('new src/a.ts')
    expect(screen.getByTestId('section-1').dataset.modified).toBe('new src/b.ts')
  })
  expect(mocks.refDiff).toHaveBeenCalledTimes(2)
  const scrollContainer = screen.getByTestId('scroll-container')
  scrollContainer.scrollTop = 180
  act(() => {
    fireEvent.scroll(scrollContainer)
  })
  fireEvent.click(screen.getByRole('button', { name: 'height-0' }))
  fireEvent.click(screen.getByRole('button', { name: 'toggle-0' }))
  await vi.waitFor(() => {
    expect(screen.getByTestId('section-0').dataset.collapsed).toBe('true')
    expect(screen.getByTestId('section-0').dataset.height).toBe('240')
  })

  first.unmount()
  expect(mocks.refDiff).toHaveBeenCalledTimes(2)

  render(<Harness file={file} viewStateKey="ref-worktree-restore" />)

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-1').dataset.modified).toBe('new src/b.ts')
  })
  expect(screen.getByTestId('section-0').dataset.collapsed).toBe('true')
  expect(screen.getByTestId('section-0').dataset.height).toBe('240')
  expect(screen.getByTestId('section-0').dataset.original).toBe('old src/a.ts')
  expect(screen.getByTestId('section-0').dataset.loaded).toBe('true')
  expect(screen.getByTestId('section-1').dataset.loaded).toBe('true')
  expect(screen.getByTestId('combined-harness').dataset.scrollOffset).toBe('180')
  expect(mocks.refDiff).toHaveBeenCalledTimes(2)
})

it('shows an error for one failed section and retries only it without resetting loaded siblings', async () => {
  let resolveRetry: ((result: GitDiffResult) => void) | undefined
  const retryResult = new Promise<GitDiffResult>((resolve) => {
    resolveRetry = resolve
  })
  let bAttempts = 0
  mocks.refDiff.mockImplementation(
    async (_context: unknown, args: RefDiffArgs): Promise<GitDiffResult> => {
      if (args.filePath === 'src/b.ts') {
        bAttempts += 1
        if (bAttempts === 1) {
          throw new Error('ref read failed')
        }
        return retryResult
      }
      return textDiff(`old ${args.filePath}`, `new ${args.filePath}`)
    }
  )
  const file = makeRefWorktreeFile([
    { path: 'src/a.ts', status: 'modified', added: 1, removed: 0 },
    { path: 'src/b.ts', status: 'modified', added: 1, removed: 0 },
    { path: 'src/c.ts', status: 'modified', added: 1, removed: 0 }
  ])
  render(<Harness file={file} viewStateKey="ref-worktree-retry" />)

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-0').dataset.modified).toBe('new src/a.ts')
    expect(screen.getByTestId('section-2').dataset.modified).toBe('new src/c.ts')
    expect(screen.getByTestId('section-1').dataset.error).toBe('ref read failed')
  })
  expect(screen.getByText('ref read failed')).toBeTruthy()
  expect(screen.getByTestId('section-0').dataset.loading).toBe('false')
  expect(screen.getByTestId('section-2').dataset.loading).toBe('false')
  const calls = (path: string) =>
    mocks.refDiff.mock.calls.filter((call) => {
      const args: unknown = call[1]
      return (
        typeof args === 'object' && args !== null && 'filePath' in args && args.filePath === path
      )
    }).length
  expect(calls('src/a.ts')).toBe(1)
  expect(calls('src/b.ts')).toBe(1)
  expect(calls('src/c.ts')).toBe(1)
  expect(mocks.refDiff.mock.calls.map((call): unknown => call[2])).toEqual(
    Array.from({ length: 3 }, () => ({ wakeWslDistro: false }))
  )

  fireEvent.click(screen.getByRole('button', { name: /Retry/ }))

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-1').dataset.loading).toBe('true')
  })
  expect(screen.getByTestId('section-0').dataset.modified).toBe('new src/a.ts')
  expect(screen.getByTestId('section-2').dataset.modified).toBe('new src/c.ts')
  expect(screen.getByTestId('section-0').dataset.loading).toBe('false')
  expect(screen.getByTestId('section-2').dataset.loading).toBe('false')
  expect(calls('src/a.ts')).toBe(1)
  expect(calls('src/b.ts')).toBe(2)
  expect(calls('src/c.ts')).toBe(1)
  // Only the user's Retry may start a stopped WSL distro.
  expect(mocks.refDiff.mock.lastCall?.[2]).toEqual({ wakeWslDistro: true })

  await act(async () => {
    resolveRetry?.(textDiff('old src/b.ts', 'retried src/b.ts'))
  })

  await vi.waitFor(() => {
    expect(screen.getByTestId('section-1').dataset.modified).toBe('retried src/b.ts')
    expect(screen.getByTestId('section-1').dataset.error).toBe('')
    expect(screen.getByTestId('section-1').dataset.loading).toBe('false')
  })
  expect(screen.getByTestId('section-0').dataset.modified).toBe('new src/a.ts')
  expect(screen.getByTestId('section-2').dataset.modified).toBe('new src/c.ts')
  expect(calls('src/a.ts')).toBe(1)
  expect(calls('src/b.ts')).toBe(2)
  expect(calls('src/c.ts')).toBe(1)
})
