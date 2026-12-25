// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  clearActiveWorkspaceFileDragForTest,
  writeWorkspaceFileDragPaths
} from '@/lib/files/drop/workspace-file-drag'
import type * as MoveDropModule from './useFileExplorerMoveDrop'

const moveDrop = vi.hoisted(() => vi.fn())
vi.mock('./useFileExplorerMoveDrop', async (importOriginal) => ({
  ...(await importOriginal<typeof MoveDropModule>()),
  useFileExplorerMoveDrop: () => moveDrop
}))

import { useFileExplorerDragDrop } from './useFileExplorerDragDrop'

const EXPANDED = new Set<string>()
const SCROLL_REF = { current: null }

function Background(): React.JSX.Element {
  const { rootDragHandlers } = useFileExplorerDragDrop({
    worktreePath: '/repo',
    activeWorktreeId: 'wt-1',
    expanded: EXPANDED,
    toggleDir: () => {},
    refreshDir: async () => {},
    scrollRef: SCROLL_REF,
    getOperationOwnerForPath: () => undefined
  })
  return <div data-testid="background" {...rootDragHandlers} />
}

afterEach(() => {
  cleanup()
  clearActiveWorkspaceFileDragForTest()
  moveDrop.mockReset()
})

it('moves only the outer folder when a background drop also carries paths inside it', () => {
  render(<Background />)
  const data = new Map<string, string>()
  const dataTransfer = {
    get types() {
      return [...data.keys()]
    },
    setData: (type: string, value: string) => {
      data.set(type, value)
    },
    getData: (type: string) => data.get(type) ?? ''
  }
  writeWorkspaceFileDragPaths(
    dataTransfer,
    ['/repo/pkg/src/a.ts', '/repo/pkg/src', '/repo/pkg/src-other/b.ts'],
    '/repo/pkg/src'
  )

  act(() => {
    fireEvent.drop(screen.getByTestId('background'), { dataTransfer })
  })

  expect(moveDrop.mock.calls).toEqual([
    ['/repo/pkg/src', '/repo'],
    ['/repo/pkg/src-other/b.ts', '/repo']
  ])
})
