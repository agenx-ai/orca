// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as LayoutApplySendModule from '@/runtime/workspace-layout/commands/layout-apply-send'
import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
import { FILE_READ_DIR_PAGED_RUNTIME_CAPABILITY } from '../../../../../../shared/file-access/files-runtime-capabilities'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { runtimeEnvironmentStatusFromSnapshot } from '../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { useAppStore } from '@/store/index'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { EditorBreadcrumbPicker } from './EditorBreadcrumbPicker'
import { useEditorBreadcrumbPicker } from './use-editor-breadcrumb-picker'

const callRuntimeRpcMock = vi.hoisted(() => vi.fn())
const readDirMock = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCallModule>()),
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))
vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => ({
  ...(await importOriginal<typeof LayoutApplySendModule>()),
  sendLayoutApply: (
    _state: unknown,
    _worktreeId: string,
    _command: unknown,
    handlers: { asToday: () => void }
  ): boolean => {
    handlers.asToday()
    return true
  }
}))

const LOCAL_REPO = 'repo-local'
const LOCAL_WORKTREE = 'repo-local::/repo'
const REMOTE_ENV = 'env-page'
const REMOTE_HOST = toRuntimeExecutionHostId(REMOTE_ENV)
const REMOTE_REPO = 'repo-remote'
const REMOTE_WORKTREE = 'repo-remote::/remote/work'
const initialAppState = useAppStore.getInitialState()

function entry(name: string, isDirectory = false): DirEntry {
  return { name, isDirectory, isSymlink: false }
}

function localFile() {
  return makeOpenFile({
    id: 'local-edit',
    worktreeId: LOCAL_WORKTREE,
    filePath: '/repo/src/app.ts',
    relativePath: 'src/app.ts',
    language: 'typescript',
    mode: 'edit'
  })
}

function remoteFile() {
  return makeOpenFile({
    id: 'remote-edit',
    worktreeId: REMOTE_WORKTREE,
    filePath: '/remote/work/src/app.ts',
    relativePath: 'src/app.ts',
    language: 'typescript',
    mode: 'edit',
    runtimeEnvironmentId: REMOTE_ENV
  })
}

function seedLocal(): void {
  useAppStore.setState(initialAppState, true)
  const file = localFile()
  useAppStore.setState({
    repos: [
      {
        id: LOCAL_REPO,
        path: '/repo',
        displayName: 'Local',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: 'local'
      }
    ],
    worktreesByRepo: {
      [LOCAL_REPO]: [
        makeWorktree({
          id: LOCAL_WORKTREE,
          repoId: LOCAL_REPO,
          path: '/repo',
          hostId: 'local'
        })
      ]
    },
    activeWorktreeId: LOCAL_WORKTREE,
    activeWorkspaceExecutionHostId: 'local',
    openFiles: [file],
    activeFileId: file.id
  })
}

function seedRemote(): void {
  useAppStore.setState(initialAppState, true)
  const file = remoteFile()
  useAppStore.setState({
    repos: [
      {
        id: REMOTE_REPO,
        path: '/remote/work',
        displayName: 'Remote',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: REMOTE_HOST
      }
    ],
    worktreesByRepo: {
      [REMOTE_REPO]: [
        makeWorktree({
          id: REMOTE_WORKTREE,
          repoId: REMOTE_REPO,
          path: '/remote/work',
          hostId: REMOTE_HOST
        })
      ]
    },
    activeWorktreeId: REMOTE_WORKTREE,
    activeWorkspaceExecutionHostId: REMOTE_HOST,
    activeWorkspaceKey: null,
    runtimeEnvironments: [publicRuntimeEnvironment({ id: REMOTE_ENV, name: 'Remote Host' })],
    runtimeEnvironmentCatalogHydrated: true,
    runtimeStatusByEnvironmentId: new Map([
      [
        REMOTE_ENV,
        runtimeEnvironmentStatusFromSnapshot({
          environmentId: REMOTE_ENV,
          pairingRevision: 1,
          sequence: 1,
          checkedAt: 0,
          transport: 'ready',
          verification: 'verified',
          status: {
            runtimeId: 'runtime-remote',
            rendererGraphEpoch: 1,
            graphStatus: 'ready',
            authoritativeWindowId: 1,
            liveTabCount: 0,
            liveLeafCount: 0,
            capabilities: [FILE_READ_DIR_PAGED_RUNTIME_CAPABILITY]
          }
        })
      ]
    ]),
    openFiles: [file],
    activeFileId: file.id
  })
}

beforeEach(() => {
  callRuntimeRpcMock.mockReset()
  readDirMock.mockReset()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('api', {
    platform: { get: () => ({ platform: 'linux' }) },
    fs: { readDir: readDirMock }
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(initialAppState, true)
})

describe('breadcrumb picker sorting, keyboard, and next page loading', () => {
  it('shows folders first in natural order and navigates then activates nodes with the arrow keys and Enter', async () => {
    seedLocal()
    readDirMock.mockImplementation(async ({ dirPath }: { dirPath: string }) => {
      if (dirPath === '/repo/src') {
        return [
          entry('z.ts'),
          entry('beta', true),
          entry('app.ts'),
          entry('alpha', true),
          entry('a.ts')
        ]
      }
      if (dirPath === '/repo/src/alpha') {
        return [entry('inside.ts')]
      }
      throw new Error(`unexpected readDir ${dirPath}`)
    })
    const onClose = vi.fn()
    render(
      <EditorBreadcrumbPicker
        activeFile={localFile()}
        ownerWorktreeId={LOCAL_WORKTREE}
        executionHostId="local"
        worktreePath="/repo"
        segment={{
          name: 'app.ts',
          path: '/repo/src/app.ts',
          parentDirPath: '/repo/src',
          isFile: true
        }}
        onClose={onClose}
      />
    )

    await waitFor(() => {
      expect(document.querySelectorAll('[data-breadcrumb-picker-item]')).toHaveLength(5)
    })
    const itemPaths = () =>
      [...document.querySelectorAll('[data-breadcrumb-picker-item]')].map((item) =>
        item.getAttribute('data-breadcrumb-item-path')
      )
    expect(itemPaths()).toEqual([
      '/repo/src/alpha',
      '/repo/src/beta',
      '/repo/src/a.ts',
      '/repo/src/app.ts',
      '/repo/src/z.ts'
    ])
    expect(
      document.querySelector('[aria-selected="true"]')?.getAttribute('data-breadcrumb-item-path')
    ).toBe('/repo/src/app.ts')

    const tree = screen.getByRole('tree')
    fireEvent.keyDown(tree, { key: 'ArrowUp' })
    expect(
      document.querySelector('[aria-selected="true"]')?.getAttribute('data-breadcrumb-item-path')
    ).toBe('/repo/src/a.ts')
    fireEvent.keyDown(tree, { key: 'ArrowDown' })
    fireEvent.keyDown(tree, { key: 'ArrowDown' })
    expect(
      document.querySelector('[aria-selected="true"]')?.getAttribute('data-breadcrumb-item-path')
    ).toBe('/repo/src/z.ts')
    fireEvent.keyDown(tree, { key: 'ArrowDown' })
    expect(
      document.querySelector('[aria-selected="true"]')?.getAttribute('data-breadcrumb-item-path')
    ).toBe('/repo/src/alpha')

    fireEvent.keyDown(tree, { key: 'Enter' })
    await waitFor(() => {
      expect(itemPaths()).toContain('/repo/src/alpha/inside.ts')
    })
    expect(readDirMock).toHaveBeenCalledWith(
      expect.objectContaining({ dirPath: '/repo/src/alpha' })
    )

    fireEvent.keyDown(tree, { key: 'ArrowDown' })
    expect(
      document.querySelector('[aria-selected="true"]')?.getAttribute('data-breadcrumb-item-path')
    ).toBe('/repo/src/alpha/inside.ts')
    fireEvent.keyDown(tree, { key: 'Enter' })
    await waitFor(() => {
      expect(
        useAppStore
          .getState()
          .openFiles.some((file) => file.filePath === '/repo/src/alpha/inside.ts')
      ).toBe(true)
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('loads the next remote page with the cursor and merges it without losing existing rows', async () => {
    seedRemote()
    const firstPage = Array.from({ length: 5000 }, (_, index) =>
      entry(`entry-${String(index).padStart(4, '0')}.ts`)
    )
    let readCall = 0
    callRuntimeRpcMock.mockImplementation(
      async (_target: unknown, method: string, params: Record<string, unknown>) => {
        if (method !== 'files.readDir') {
          throw new Error(`unexpected RPC ${method}`)
        }
        readCall += 1
        if (readCall === 1) {
          throw new Error(
            'This folder has 10,000 entries, too many to list over a remote connection.'
          )
        }
        if (readCall === 2) {
          expect(params).toMatchObject({
            worktree: `id:${REMOTE_WORKTREE}`,
            relativePath: 'src',
            limit: 5000
          })
          return { entries: firstPage, total: 5001, hasMore: true }
        }
        expect(params).toMatchObject({
          worktree: `id:${REMOTE_WORKTREE}`,
          relativePath: 'src',
          after: { name: 'entry-4999.ts', isDirectory: false },
          limit: 5000
        })
        return { entries: [entry('extra.ts')], total: 5001, hasMore: false }
      }
    )
    const onClose = vi.fn()
    const { result } = renderHook(() =>
      useEditorBreadcrumbPicker({
        activeFile: remoteFile(),
        ownerWorktreeId: REMOTE_WORKTREE,
        executionHostId: REMOTE_HOST,
        worktreePath: '/remote/work',
        segment: {
          name: 'app.ts',
          path: '/remote/work/src/app.ts',
          parentDirPath: '/remote/work/src',
          isFile: true
        },
        onClose
      })
    )

    await waitFor(() => {
      expect(result.current.rootLoading).toBe(false)
    })
    expect(result.current.rows).toHaveLength(5001)
    expect(result.current.rows.at(-1)).toMatchObject({
      kind: 'load-more',
      dirPath: '/remote/work/src'
    })
    expect(result.current.dirCache['/remote/work/src']?.children[0]?.name).toBe('entry-0000.ts')

    await act(async () => {
      await result.current.loadMoreDirectory('/remote/work/src', 0)
    })

    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(3)
    expect(result.current.rows).toHaveLength(5001)
    expect(result.current.rows.some((row) => row.kind === 'load-more')).toBe(false)
    const children = result.current.dirCache['/remote/work/src']?.children
    expect(children).toHaveLength(5001)
    expect(children?.[0]?.name).toBe('entry-0000.ts')
    expect(children?.at(-1)?.name).toBe('extra.ts')
    expect(result.current.dirCache['/remote/work/src']?.loading).toBe(false)
  })
})
