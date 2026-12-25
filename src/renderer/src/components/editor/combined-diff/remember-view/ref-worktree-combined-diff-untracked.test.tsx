// @vitest-environment happy-dom
import { useCallback, useRef, useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

const ENTRIES = [
  {
    path: 'src/renamed.ts',
    status: 'renamed' as const,
    oldPath: 'src/original.ts',
    added: 2,
    removed: 1
  },
  { path: 'src/plain.ts', status: 'modified' as const, added: 1, removed: 0 },
  { path: 'src/untracked.txt', status: 'untracked' as const }
]

function Harness({ file }: { file: OpenFile }) {
  const [sections, setSections] = useState<DiffSection[]>([])
  const [sectionHeights, setSectionHeights] = useState<Record<number, number>>({})
  const [generation, setGeneration] = useState(0)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const [viewSeed] = useState(() =>
    readCombinedDiffViewSeed('ref-worktree-combined-diff-untracked', file.worktreeId)
  )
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
    viewStateKey: 'ref-worktree-combined-diff-untracked'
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
    viewStateKey: 'ref-worktree-combined-diff-untracked'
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
    viewStateKey: 'ref-worktree-combined-diff-untracked'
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
    scrollToIndex: () => {},
    sectionIndexByKey,
    sections,
    sectionsRef: registry.sectionsRef,
    toggleSection,
    treeMode: entrySet.treeMode
  })
  const typography = useEditorTypography('diff')
  return (
    <div data-testid="combined-harness">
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
            data-loading={section.loading ? 'true' : 'false'}
            data-on-demand={section.loadOnDemand ? 'true' : 'false'}
            data-original={section.originalContent}
            data-modified={section.modifiedContent}
          >
            <button type="button" onClick={() => toggleSection(index)}>
              {`toggle-${index}`}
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

let refCalls: { args: RefDiffArgs; hasOldPath: boolean }[] = []

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver)
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture') },
    editorFontZoomLevel: 0
  })
  mocks.refDiff.mockReset()
  refCalls = []
  mocks.refDiff.mockImplementation(
    async (_context: unknown, args: RefDiffArgs): Promise<GitDiffResult> => {
      refCalls.push({ args, hasOldPath: Object.hasOwn(args, 'oldPath') })
      if (args.filePath === 'src/renamed.ts') {
        return textDiff('old renamed content', 'new renamed content')
      }
      if (args.filePath === 'src/plain.ts') {
        return textDiff('old plain content', 'new plain content')
      }
      return textDiff('', 'untracked content')
    }
  )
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

describe('ref-worktree combined diff untracked and rename loads', () => {
  it('defers only the untracked row in the same comparison, loads it on request, and maps rename old paths to the ref without passing oldPath for plain rows', async () => {
    const file = makeRefWorktreeFile(ENTRIES)
    render(<Harness file={file} />)

    await vi.waitFor(() => {
      expect(screen.getByTestId('section-0').dataset.modified).toBe('new renamed content')
      expect(screen.getByTestId('section-1').dataset.modified).toBe('new plain content')
    })

    expect(screen.getByTestId('section-0').dataset.original).toBe('old renamed content')
    expect(screen.getByTestId('section-0').dataset.onDemand).toBe('false')
    expect(screen.getByTestId('section-1').dataset.onDemand).toBe('false')
    expect(screen.getByTestId('section-2').dataset.onDemand).toBe('true')
    expect(screen.getByTestId('section-2').dataset.loading).toBe('false')
    expect(refCalls.map((call) => call.args.filePath)).toEqual(['src/renamed.ts', 'src/plain.ts'])

    const renamedCall = refCalls.find((call) => call.args.filePath === 'src/renamed.ts')
    expect(renamedCall?.args).toMatchObject({
      commitOid: 'a'.repeat(40),
      filePath: 'src/renamed.ts',
      oldPath: 'src/original.ts'
    })
    expect(renamedCall?.hasOldPath).toBe(true)
    const plainCall = refCalls.find((call) => call.args.filePath === 'src/plain.ts')
    expect(plainCall?.args).toMatchObject({
      commitOid: 'a'.repeat(40),
      filePath: 'src/plain.ts'
    })
    expect(plainCall?.hasOldPath).toBe(false)

    expect(screen.getByTestId('section-2').textContent).toContain(
      "This diff's size isn't known yet, so it loads on request."
    )
    fireEvent.click(screen.getByRole('button', { name: 'Load diff' }))

    await vi.waitFor(() => {
      expect(screen.getByTestId('section-2').dataset.modified).toBe('untracked content')
    })
    expect(screen.getByTestId('section-2').dataset.onDemand).toBe('false')
    expect(screen.getByTestId('section-2').dataset.original).toBe('')
    const untrackedCall = refCalls.find((call) => call.args.filePath === 'src/untracked.txt')
    expect(untrackedCall?.args).toMatchObject({
      commitOid: 'a'.repeat(40),
      filePath: 'src/untracked.txt'
    })
    expect(untrackedCall?.hasOldPath).toBe(false)
    expect(refCalls).toHaveLength(3)
  })
})
