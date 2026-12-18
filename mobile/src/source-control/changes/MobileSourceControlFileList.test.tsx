import { createElement, Fragment, type ReactNode } from 'react'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MobileBranchCompareResult } from './mobile-branch-compare-types'
import { MobileSourceControlFileList, type FileListState } from './MobileSourceControlFileList'

type MockSection<T> = {
  key: string
  data: readonly T[]
}

vi.mock('react-native', () => ({
  ActivityIndicator: (props: Record<string, unknown>) => createElement('ActivityIndicator', props),
  Pressable: ({ children, ...props }: { children?: ReactNode; [key: string]: unknown }) =>
    createElement('Pressable', props, children),
  SectionList: <Item, Section extends MockSection<Item>>({
    sections,
    ListHeaderComponent,
    renderSectionHeader,
    renderItem
  }: {
    sections: readonly Section[]
    ListHeaderComponent?: ReactNode
    renderSectionHeader?: (info: { section: Section }) => ReactNode
    renderItem?: (info: { item: Item; index: number; section: Section }) => ReactNode
  }) =>
    createElement(
      'SectionList',
      null,
      ListHeaderComponent,
      sections.map((section) =>
        createElement(
          Fragment,
          { key: section.key },
          renderSectionHeader?.({ section }),
          section.data.map((item, index) =>
            createElement(
              Fragment,
              { key: `${section.key}:${index}` },
              renderItem?.({ item, index, section })
            )
          )
        )
      )
    ),
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles,
    hairlineWidth: 1
  },
  Text: ({ children, ...props }: { children?: ReactNode; [key: string]: unknown }) =>
    createElement('Text', props, children),
  View: ({ children, ...props }: { children?: ReactNode; [key: string]: unknown }) =>
    createElement('View', props, children)
}))

vi.mock('lucide-react-native', () => ({
  ChevronDown: () => createElement('ChevronDown'),
  Minus: () => createElement('Minus'),
  Plus: () => createElement('Plus'),
  Undo2: () => createElement('Undo2')
}))

vi.mock('../../theme/use-mobile-color-scheme', () => ({
  useMobileColorScheme: () => 'light',
  useMobileColors: () => ({
    text: '#111',
    textSecondary: '#555',
    textMuted: '#777',
    accent: '#06f',
    danger: '#d00',
    sheetGroup: '#fff',
    separator: '#ddd',
    surface: '#fff',
    surfacePressed: '#eee',
    border: '#ccc',
    added: '#0a0',
    removed: '#c00',
    modified: '#ca0'
  })
}))

vi.mock('../../i18n/use-mobile-translation', () => ({
  useMobileTranslation:
    () => (_key: string, fallback: string, params?: Record<string, string | number>) =>
      params
        ? Object.entries(params).reduce(
            (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
            fallback
          )
        : fallback
}))

vi.mock('./MobileSourceControlFileRows', () => ({
  BranchFileRow: () => createElement('BranchFileRow'),
  ChangeFileRow: () => createElement('ChangeFileRow'),
  GitFileRow: () => createElement('GitFileRow'),
  InertChangeFileRow: () => createElement('InertChangeFileRow')
}))

vi.mock('./file-row-moves', () => ({
  LeavingFileRow: ({ children }: { children?: ReactNode }) => createElement('View', null, children),
  MovingFileRow: ({ children }: { children?: ReactNode }) => createElement('View', null, children),
  useFileRowMoves: <Item, Section extends { key: string; data: readonly Item[] }>(
    sections: readonly Section[],
    keyOf: (item: Item) => string
  ) =>
    sections.map((section) => ({
      ...section,
      data: section.data.map((item) => ({
        key: keyOf(item),
        item,
        leaving: false,
        arriving: false
      }))
    }))
}))

function makeBranchCompareResult(baseRef: string | undefined): MobileBranchCompareResult {
  return {
    summary: {
      status: 'ready',
      baseRef: baseRef ?? '',
      baseOid: '1111111',
      compareRef: 'HEAD',
      headOid: '2222222',
      mergeBase: '1111111',
      changedFiles: 1,
      commitsAhead: 1
    },
    entries: []
  }
}

function makeFileListState(baseRef?: string): FileListState {
  return {
    sections: [],
    status: { entries: [] },
    shouldShowBranchCompareSection: true,
    branchEntries: [],
    branchCompareState: { kind: 'ready' },
    branchCompareResult: baseRef !== undefined ? makeBranchCompareResult(baseRef) : null,
    stageablePaths: [],
    unstageablePaths: [],
    stageAll: async () => {},
    unstageAll: async () => {},
    busyAction: null,
    openDiffForFile: () => {},
    resolveConflict: async () => {},
    runGitAction: async () => {},
    setDiscardTarget: () => {}
  }
}

function collectText(node: ReactTestInstance): string[] {
  return node
    .findAll((candidate) => String(candidate.type) === 'Text')
    .map((textNode) =>
      textNode.children
        .map((child) =>
          typeof child === 'string' || typeof child === 'number' ? String(child) : ''
        )
        .join('')
    )
}

let tree: ReactTestRenderer | null = null

afterEach(() => {
  act(() => {
    tree?.unmount()
  })
  tree = null
})

describe('MobileSourceControlFileList base branch label', () => {
  it.each([
    { baseRef: 'refs/remotes/origin/main', expected: 'vs main' },
    { baseRef: 'refs/heads/main', expected: 'vs main' },
    { baseRef: 'refs/heads/feature/auth', expected: 'vs feature/auth' },
    { baseRef: 'refs/remotes/upstream/release/v2', expected: 'vs upstream/release/v2' },
    { baseRef: 'refs/tags/v1.4.310', expected: 'vs v1.4.310' },
    { baseRef: 'origin/develop', expected: 'vs develop' }
  ])('renders short base branch label "$expected" for "$baseRef"', ({ baseRef, expected }) => {
    act(() => {
      tree = create(
        <MobileSourceControlFileList
          state={makeFileListState(baseRef)}
          header={null}
          bottomInset={0}
          animateMoves={false}
        />
      )
    })

    const texts = collectText(tree!.root)
    expect(texts).toContain('On this branch 0')
    expect(texts).toContain(expected)
    for (const text of texts) {
      expect(text).not.toContain('refs/remotes/')
      expect(text).not.toContain('refs/heads/')
      expect(text).not.toContain('refs/tags/')
    }
  })

  it('omits the base branch comparison subtitle when baseRef is absent', () => {
    act(() => {
      tree = create(
        <MobileSourceControlFileList
          state={makeFileListState()}
          header={null}
          bottomInset={0}
          animateMoves={false}
        />
      )
    })

    const texts = collectText(tree!.root)
    expect(texts).toContain('On this branch 0')
    expect(texts.some((text) => text.startsWith('vs '))).toBe(false)
  })
})
