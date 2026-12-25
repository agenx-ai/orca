// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { CombinedDiffSectionLoadRegistry } from './combined-diff-section-load-registry'
import type { CombinedDiffEntrySet } from '../resolve-changes/use-combined-diff-entry-set'
import type { DiffSection } from '../../diff/sections/diff-section-types'
import { useCombinedDiffSectionLoader } from './use-combined-diff-section-loader'

const storeState = vi.hoisted(() => ({
  settings: { diffFileEncoding: 'utf8', diffGuessFileEncoding: true }
}))
vi.mock('@/store', () => {
  const subscribe = () => () => {}
  const useAppStore = Object.assign(
    (selector: (state: typeof storeState) => unknown) => selector(storeState),
    {
      getState: () => storeState,
      getInitialState: () => storeState,
      subscribe,
      subscribeKeys: subscribe
    }
  )
  return { useAppStore }
})

const fetchSection = vi.hoisted(() => vi.fn())
vi.mock('./fetch-combined-diff-section', () => ({ fetchCombinedDiffSection: fetchSection }))
const operation = vi.hoisted(() => ({ assertCurrent: () => {} }))
vi.mock('./combined-diff-section-connection', () => ({
  acquireCombinedDiffSectionOperation: () => operation
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the fields the loader reads.
const file = {
  id: 'combined',
  filePath: '/repo',
  relativePath: '',
  worktreeId: 'wt',
  language: 'plaintext',
  mode: 'diff',
  diffSource: 'combined-uncommitted',
  isDirty: false
} as OpenFile

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the fields the loader reads.
const entrySet = {
  branchCompare: null,
  commitCompare: null,
  entries: [{ path: 'a.txt', status: 'modified', area: 'unstaged' }],
  entrySignature: 'entry',
  isAllMode: false,
  isBranchMode: false,
  isCommitMode: false,
  refWorktreeCompare: null
} as unknown as CombinedDiffEntrySet

describe('useCombinedDiffSectionLoader', () => {
  it('reloads a dirty section with keepDraft and updates only its original side', async () => {
    const dirtySection = {
      key: 'unstaged:a.txt',
      path: 'a.txt',
      status: 'modified',
      area: 'unstaged',
      originalContent: 'old original\n',
      modifiedContent: 'draft\n',
      collapsed: false,
      loading: false,
      dirty: true,
      diffResult: {
        kind: 'text',
        originalContent: 'old original\n',
        modifiedContent: 'draft\n',
        originalIsBinary: false,
        modifiedIsBinary: false
      },
      encodingKey: 'utf8:true',
      largeDiffRenderLimit: null
    } satisfies DiffSection
    const sectionsRef: { current: DiffSection[] } = { current: [dirtySection] }
    const setSections = vi.fn(
      (update: DiffSection[] | ((prev: DiffSection[]) => DiffSection[])): void => {
        sectionsRef.current = typeof update === 'function' ? update(sectionsRef.current) : update
      }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the fields the loader reads.
    const registry = {
      generationRef: { current: 1 },
      deferredLoadRequestsRef: { current: new Set<number>() },
      loadSchedulerRef: {
        current: {
          request: vi.fn(),
          rerequest: vi.fn(),
          reset: vi.fn(),
          dispose: vi.fn()
        }
      },
      loadSectionRef: { current: async () => {} },
      loadedIndicesRef: { current: new Set<number>() },
      loadingIndicesRef: { current: new Set<number>() },
      pendingIndexOidReloadsRef: { current: new Map<number, string>() },
      retriedIndicesRef: { current: new Set<number>() },
      sectionLoadTokensRef: { current: new Map([[0, 1]]) },
      supersededLoadIndicesRef: { current: new Set<number>() },
      requestSectionReloadRef: { current: vi.fn() },
      sectionsRef
    } as unknown as CombinedDiffSectionLoadRegistry

    fetchSection.mockResolvedValue({
      result: {
        kind: 'text',
        originalContent: 'new original\n',
        modifiedContent: 'draft\n',
        originalIsBinary: false,
        modifiedIsBinary: false
      },
      operation
    })

    renderHook(() =>
      useCombinedDiffSectionLoader({
        entrySet,
        file,
        isVisible: true,
        generation: 1,
        registry,
        sectionCount: 1,
        setSectionHeights: () => {},
        setSections
      })
    )

    // requestSectionReload(index, { keepDraft: true }) clears the loaded marker before the fetch.
    registry.loadedIndicesRef.current.delete(0)
    await act(async () => {
      await registry.loadSectionRef.current(0)
    })

    expect(fetchSection).toHaveBeenCalledTimes(1)
    expect(sectionsRef.current[0]).toMatchObject({
      originalContent: 'new original\n',
      modifiedContent: 'draft\n',
      dirty: true
    })
    expect(sectionsRef.current[0]?.diffResult).toMatchObject({
      originalContent: 'new original\n',
      modifiedContent: 'draft\n'
    })
  })
})
