// @vitest-environment happy-dom
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseQuickOpenQueryTarget } from '../../../../../shared/quick-open/quick-open-query-target'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { openQuickOpenFile } from './quick-open-file-navigation'

const WORKTREE_ID = 'folder:folder-1'
const initialStoreState = useAppStore.getInitialState()
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')
const tempRoots: string[] = []

function installRealFsApi(homeDir: string): void {
  const expandHome = (filePath: string): string =>
    filePath.startsWith('~/') ? join(homeDir, filePath.slice(2)) : filePath
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      platform: { get: () => ({ platform: 'linux' }) },
      fs: {
        stat: async ({ filePath }: { filePath: string }) => {
          const resolved = expandHome(filePath)
          const stat = statSync(resolved)
          return {
            isDirectory: stat.isDirectory(),
            isSymlink: stat.isSymbolicLink(),
            size: stat.size,
            mtime: stat.mtimeMs,
            ...(resolved !== filePath ? { resolvedPath: resolved } : {})
          }
        }
      }
    }
  })
}

function flushRevealFrames(frames: FrameRequestCallback[]): void {
  for (let round = 0; round < 2; round++) {
    const pending = frames.splice(0)
    for (const callback of pending) {
      callback(0)
    }
  }
}

describe('openQuickOpenFile with real workspace and external files', () => {
  let repoPath: string
  let homePath: string
  let frames: FrameRequestCallback[]

  async function openFromQuery(query: string): Promise<void> {
    const parsed = parseQuickOpenQueryTarget(query)
    await openQuickOpenFile(parsed.pathQuery, WORKTREE_ID, repoPath, parsed, query)
  }

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    const tempRoot = mkdtempSync(join(tmpdir(), 'quick-open-real-'))
    tempRoots.push(tempRoot)
    repoPath = join(tempRoot, 'repo')
    homePath = join(tempRoot, 'home')
    mkdirSync(join(repoPath, 'src', 'folderDir'), { recursive: true })
    mkdirSync(homePath, { recursive: true })
    const outsideDir = join(tempRoot, 'outside')
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(join(repoPath, 'src', 'app.ts'), 'export const app = 1\n'.repeat(20))
    writeFileSync(join(outsideDir, 'note.txt'), 'outside note\n'.repeat(10))
    writeFileSync(join(homePath, 'notes.md'), '# home notes\n'.repeat(10))
    vi.stubEnv('HOME', homePath)
    vi.stubEnv('USERPROFILE', homePath)
    expect(homedir()).toBe(homePath)
    frames = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    installRealFsApi(homePath)
    useAppStore.setState({
      folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
      activeWorktreeId: WORKTREE_ID,
      activeWorkspaceExecutionHostId: 'local',
      openFiles: [],
      pendingEditorReveal: null
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    useAppStore.setState(initialStoreState, true)
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
    for (const tempRoot of tempRoots.splice(0)) {
      rmSync(tempRoot, { recursive: true, force: true })
    }
    vi.unstubAllGlobals()
  })

  it('opens a workspace-relative real file at the parsed line and column', async () => {
    await openFromQuery('src/app.ts:12:4')

    const state = useAppStore.getState()
    const filePath = join(repoPath, 'src', 'app.ts')
    const opened = state.openFiles.find((file) => file.filePath === filePath)
    expect(opened).toBeDefined()
    expect(opened?.relativePath).toBe('src/app.ts')
    expect(opened?.language).toBe('typescript')
    flushRevealFrames(frames)
    expect(useAppStore.getState().pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath,
        fileId: opened?.id,
        line: 12,
        column: 4,
        matchLength: 0
      })
    )
  })

  it('opens a real file outside the workspace by absolute path with its line and column', async () => {
    const outsidePath = join(repoPath, '..', 'outside', 'note.txt')
    await openFromQuery(`${outsidePath}:5:2`)

    const state = useAppStore.getState()
    const opened = state.openFiles.find((file) => file.filePath === outsidePath)
    expect(opened).toBeDefined()
    expect(opened?.relativePath).toBe(outsidePath)
    flushRevealFrames(frames)
    expect(useAppStore.getState().pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath: outsidePath,
        fileId: opened?.id,
        line: 5,
        column: 2,
        matchLength: 0
      })
    )
  })

  it('expands a real file under ~ and opens it at the requested position', async () => {
    await openFromQuery('~/notes.md:7:3')

    const state = useAppStore.getState()
    const resolvedPath = join(homePath, 'notes.md')
    const opened = state.openFiles.find((file) => file.filePath === resolvedPath)
    expect(opened).toBeDefined()
    expect(opened?.relativePath).toBe(resolvedPath)
    expect(opened?.language).toBe('markdown')
    expect(state.markdownViewMode[opened?.id ?? '']).toBe('source')
    flushRevealFrames(frames)
    expect(useAppStore.getState().pendingEditorReveal).toEqual(
      expect.objectContaining({
        filePath: resolvedPath,
        fileId: opened?.id,
        line: 7,
        column: 3,
        matchLength: 0
      })
    )
  })

  it('rejects real directories and missing direct paths without opening a tab', async () => {
    await expect(openFromQuery(join(repoPath, 'src', 'folderDir'))).rejects.toThrow(
      'Choose a file rather than a directory.'
    )
    await expect(openFromQuery(join(repoPath, 'src', 'missing.ts'))).rejects.toThrow(
      /ENOENT|no such file/i
    )
    expect(useAppStore.getState().openFiles).toHaveLength(0)
  })
})
