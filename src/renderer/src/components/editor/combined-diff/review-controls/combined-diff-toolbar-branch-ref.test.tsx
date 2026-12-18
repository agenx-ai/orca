// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitBranchCompareSummary } from '../../../../../../shared/git/diff/git-diff-compare-types'
import { createEditorTabsStore } from '@/store/slices/editor/editor-slice-test-harness'
import { getEditorDisplayLabel } from '../../panel/header/editor-labels'
import { CombinedDiffToolbar } from './combined-diff-toolbar'

vi.mock('@/store', async () => ({
  useAppStore: (await import('../../review-note-delivery/notes-send-menu-store.test-fixture'))
    .notesSendTestStore
}))
vi.mock('@/store/index', async () => ({
  useAppStore: (await import('../../review-note-delivery/notes-send-menu-store.test-fixture'))
    .notesSendTestStore
}))
vi.mock('@/store/retained-views/app-state-view', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAppStateValue: (await import('../../review-note-delivery/notes-send-menu-store.test-fixture'))
    .useNotesSendTestStateValue
}))

const READY: GitBranchCompareSummary = {
  baseRef: 'refs/heads/main',
  baseOid: '1111111111111111111111111111111111111111',
  compareRef: 'feature',
  headOid: '2222222222222222222222222222222222222222',
  mergeBase: '3333333333333333333333333333333333333333',
  changedFiles: 1,
  status: 'ready'
}

afterEach(cleanup)

describe('branch diff base ref label', () => {
  it('titles an opened branch diff tab and its toolbar with the short base ref', () => {
    const store = createEditorTabsStore()
    store.setState({
      gitStatusByWorktree: { 'wt-1': [] },
      gitBranchCompareSummaryByWorktree: { 'wt-1': READY },
      gitBranchChangesByWorktree: { 'wt-1': [{ path: 'src/a.ts', status: 'modified' }] }
    })
    store.getState().openBranchAllDiffs('wt-1', '/repo', READY)
    const [file] = store.getState().openFiles
    expect(file).toMatchObject({
      diffSource: 'combined-branch',
      relativePath: 'Branch Changes (main)'
    })
    expect(file?.id).toContain('refs/heads/main')
    if (!file) {
      throw new Error('Expected the branch diff tab to open')
    }
    expect(getEditorDisplayLabel(file)).toBe('Branch Changes (main)')

    render(
      <TooltipProvider>
        <CombinedDiffToolbar
          activeGroupId={undefined}
          allSectionsCollapsed={false}
          branchCompare={file.branchCompare ?? null}
          commitCompare={null}
          commentOwner={null}
          diffCommentsForWorktree={[]}
          diffShowWhitespace={false}
          diffWordWrap={false}
          file={file}
          fileTreeCollapsed={false}
          isAllMode={false}
          isBranchMode
          isCommitMode={false}
          onOpenAlternateDiff={() => {}}
          onShowFileTree={() => {}}
          sectionCount={1}
          setAllSectionsCollapsed={() => {}}
          sideBySide={false}
          toggleDiffShowWhitespace={() => {}}
          toggleDiffWordWrap={() => {}}
          toggleSideBySide={() => {}}
        />
      </TooltipProvider>
    )
    expect(screen.getByText('1 changed file vs main')).toBeTruthy()
    expect(screen.queryByText(/refs\/heads/)).toBeNull()
  })
})
