// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  probeQuickOpenAbsoluteDirectPath,
  probeQuickOpenRelativeDirectPath,
  resolveQuickOpenDisplayItems,
  resolveQuickOpenEffectiveTarget
} from './use-quick-open-direct-path'
import { statQuickOpenDirectPath } from '@/runtime/files/metadata/runtime-file-metadata-client'
import { wslDistroStoppedMessage } from '../../../../../shared/remote-runtime/wsl-hosts/wsl-distro-not-running-refusal'

describe('resolveQuickOpenDisplayItems (direct path stat, WSL stopped, & retained list guard)', () => {
  it('shows confirmed absolute/~ file using resolvedPath and hides missing paths or directories', () => {
    const confirmed = resolveQuickOpenDisplayItems({
      absoluteQuery: true,
      pathQuery: '~/notes.md',
      directPath: {
        relativeMatchPath: null,
        absoluteStat: { status: 'file', resolvedPath: '/home/demo/notes.md' },
        absoluteDisplayPath: '/home/demo/notes.md',
        pending: false
      },
      rankedRelativeItems: [],
      loading: false,
      refreshing: false,
      retainedItems: []
    })
    expect(confirmed.items).toEqual([{ path: '/home/demo/notes.md', score: 0 }])
    expect(confirmed.showLoading).toBe(false)

    const missingOrDir = resolveQuickOpenDisplayItems({
      absoluteQuery: true,
      pathQuery: '/tmp/does-not-exist',
      directPath: {
        relativeMatchPath: null,
        absoluteStat: { status: 'not-file' },
        absoluteDisplayPath: '/tmp/does-not-exist',
        pending: false
      },
      rankedRelativeItems: [],
      loading: false,
      refreshing: false,
      retainedItems: []
    })
    expect(missingOrDir.items).toEqual([])
    expect(missingOrDir.showLoading).toBe(false)

    const pendingStat = resolveQuickOpenDisplayItems({
      absoluteQuery: true,
      pathQuery: '/etc/hostname',
      directPath: {
        relativeMatchPath: null,
        absoluteStat: null,
        absoluteDisplayPath: null,
        pending: true
      },
      rankedRelativeItems: [],
      loading: false,
      refreshing: false,
      retainedItems: []
    })
    expect(pendingStat.items).toEqual([])
    expect(pendingStat.showLoading).toBe(true)

    const legacyHost = resolveQuickOpenDisplayItems({
      absoluteQuery: true,
      pathQuery: '/etc/hostname',
      directPath: {
        relativeMatchPath: null,
        absoluteStat: { status: 'unsupported-outside-workspace' },
        absoluteDisplayPath: '/etc/hostname',
        pending: false
      },
      rankedRelativeItems: [],
      loading: false,
      refreshing: false,
      retainedItems: []
    })
    expect(legacyHost.items).toEqual([{ path: '/etc/hostname', score: 0 }])

    // Stopped WSL distro keeps typed path selectable so Enter can wake and validate (#6).
    const stoppedWsl = resolveQuickOpenDisplayItems({
      absoluteQuery: true,
      pathQuery: '/etc/hosts',
      directPath: {
        relativeMatchPath: null,
        absoluteStat: { status: 'wsl-distro-not-running' },
        absoluteDisplayPath: '/etc/hosts',
        pending: false
      },
      rankedRelativeItems: [],
      loading: false,
      refreshing: false,
      retainedItems: []
    })
    expect(stoppedWsl.items).toEqual([{ path: '/etc/hosts', score: 0 }])
  })

  it('keeps stale results visible while refreshing with zero matches, but marks retained list non-selectable', () => {
    const retained = [{ path: 'src/previous.ts', score: 100 }]
    const whileRefreshing = resolveQuickOpenDisplayItems({
      absoluteQuery: false,
      pathQuery: 'brandnew',
      directPath: {
        relativeMatchPath: null,
        absoluteStat: null,
        absoluteDisplayPath: null,
        pending: false
      },
      rankedRelativeItems: [],
      loading: false,
      refreshing: true,
      retainedItems: retained
    })
    expect(whileRefreshing.items).toEqual(retained)
    expect(whileRefreshing.isShowingRetainedList).toBe(true)

    const settledEmpty = resolveQuickOpenDisplayItems({
      absoluteQuery: false,
      pathQuery: 'brandnew',
      directPath: {
        relativeMatchPath: null,
        absoluteStat: null,
        absoluteDisplayPath: null,
        pending: false
      },
      rankedRelativeItems: [],
      loading: false,
      refreshing: false,
      retainedItems: retained
    })
    expect(settledEmpty.items).toEqual([])
    expect(settledEmpty.isShowingRetainedList).toBe(false)
  })
})

describe('statQuickOpenDirectPath WSL handling (#6) & literal-first absolute probe (#5)', () => {
  const originalApi = window.api

  afterEach(() => {
    Object.defineProperty(window, 'api', {
      value: originalApi,
      writable: true,
      configurable: true
    })
  })

  it('converts POSIX absolute paths to WSL UNC paths on win32 WSL workspaces before stat', async () => {
    const statMock = vi.fn(async () => ({
      size: 12,
      isDirectory: false,
      mtime: 1000,
      resolvedPath: '\\\\wsl.localhost\\Ubuntu\\etc\\hosts'
    }))
    Object.defineProperty(window, 'api', {
      value: {
        platform: { get: () => ({ platform: 'win32' }) },
        fs: { stat: statMock }
      },
      writable: true,
      configurable: true
    })

    const result = await statQuickOpenDirectPath(
      {
        target: { kind: 'local' },
        worktreeId: 'wt-wsl',
        worktreePath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
      },
      '/etc/hosts'
    )

    expect(statMock).toHaveBeenCalledWith({
      filePath: '\\\\wsl.localhost\\Ubuntu\\etc\\hosts',
      wakeWslDistro: false
    })
    expect(result).toEqual({
      status: 'file',
      resolvedPath: '\\\\wsl.localhost\\Ubuntu\\etc\\hosts'
    })
  })

  it('refuses tilde (~) direct stat on Windows WSL workspaces without falling back to Windows homedir (#2)', async () => {
    const statMock = vi.fn(async () => ({
      size: 12,
      isDirectory: false,
      mtime: 1000,
      resolvedPath: 'C:\\Users\\dev\\notes.md'
    }))
    Object.defineProperty(window, 'api', {
      value: {
        platform: { get: () => ({ platform: 'win32' }) },
        fs: { stat: statMock }
      },
      writable: true,
      configurable: true
    })

    const result = await statQuickOpenDirectPath(
      {
        target: { kind: 'local' },
        worktreeId: 'wt-wsl',
        worktreePath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
      },
      '~/notes.md'
    )

    expect(result).toEqual({ status: 'not-file' })
    expect(statMock).not.toHaveBeenCalled()
  })

  it('distinguishes stopped WSL distro refusals from missing files on local stat (#6)', async () => {
    const statMock = vi
      .fn()
      .mockRejectedValueOnce(new Error(wslDistroStoppedMessage('Ubuntu')))
      .mockRejectedValueOnce(new Error('ENOENT: no such file or directory'))
    Object.defineProperty(window, 'api', {
      value: {
        platform: { get: () => ({ platform: 'win32' }) },
        fs: { stat: statMock }
      },
      writable: true,
      configurable: true
    })

    const context = {
      target: { kind: 'local' as const },
      worktreeId: 'wt-wsl',
      worktreePath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
    }
    expect(await statQuickOpenDirectPath(context, '/etc/hosts')).toEqual({
      status: 'wsl-distro-not-running'
    })
    expect(await statQuickOpenDirectPath(context, '/etc/does-not-exist')).toEqual({
      status: 'not-file'
    })
  })

  it('probes literal absolute path before falling back to parsed path without :line (#5)', async () => {
    const statMock = vi.fn(async ({ filePath }: { filePath: string }) => {
      if (filePath === '/repo/report:12') {
        return { size: 10, isDirectory: false, mtime: 1000, resolvedPath: '/repo/report:12' }
      }
      if (filePath === '/repo/app.ts') {
        return { size: 20, isDirectory: false, mtime: 1000, resolvedPath: '/repo/app.ts' }
      }
      throw new Error('ENOENT')
    })
    Object.defineProperty(window, 'api', {
      value: {
        platform: { get: () => ({ platform: 'linux' }) },
        fs: { stat: statMock }
      },
      writable: true,
      configurable: true
    })

    const context = {
      target: { kind: 'local' as const },
      worktreeId: 'wt-1',
      worktreePath: '/repo'
    }

    // Literal file `/repo/report:12` wins immediately without falling back to `/repo/report`.
    const literalHit = await probeQuickOpenAbsoluteDirectPath({
      context,
      rawPath: '/repo/report:12',
      parsedPath: '/repo/report'
    })
    expect(literalHit).toEqual({
      absoluteStat: { status: 'file', resolvedPath: '/repo/report:12' },
      absoluteDisplayPath: '/repo/report:12',
      matchedLiteralAbsolute: true
    })
    expect(statMock).toHaveBeenCalledTimes(1)

    // When literal `/repo/app.ts:42` does not exist, falls back to `/repo/app.ts`.
    statMock.mockClear()
    const parsedFallback = await probeQuickOpenAbsoluteDirectPath({
      context,
      rawPath: '/repo/app.ts:42',
      parsedPath: '/repo/app.ts'
    })
    expect(parsedFallback).toEqual({
      absoluteStat: { status: 'file', resolvedPath: '/repo/app.ts' },
      absoluteDisplayPath: '/repo/app.ts',
      matchedLiteralAbsolute: false
    })
    expect(statMock.mock.calls.map((call) => call[0].filePath)).toEqual([
      '/repo/app.ts:42',
      '/repo/app.ts'
    ])
  })

  it('probes literal relative path before falling back to parsed path without :line', async () => {
    const statMock = vi.fn(async ({ filePath }: { filePath: string }) => {
      if (filePath === '/repo/notes:12' || filePath === '/repo/notes') {
        return { size: 10, isDirectory: false, mtime: 1000, resolvedPath: filePath }
      }
      if (filePath === '/repo/readme.md') {
        return { size: 20, isDirectory: false, mtime: 1000, resolvedPath: filePath }
      }
      throw new Error('ENOENT')
    })
    Object.defineProperty(window, 'api', {
      value: {
        platform: { get: () => ({ platform: 'linux' }) },
        fs: { stat: statMock }
      },
      writable: true,
      configurable: true
    })

    const context = {
      target: { kind: 'local' as const },
      worktreeId: 'wt-1',
      worktreePath: '/repo'
    }

    // Literal relative file `notes:12` wins even when `notes` is also known to exist.
    const literalHit = await probeQuickOpenRelativeDirectPath({
      context,
      literalPath: 'notes:12',
      parsedPath: 'notes',
      parsedKnownToExist: true
    })
    expect(literalHit).toEqual({
      relativeMatchPath: 'notes:12',
      matchedLiteralRelative: true
    })
    expect(statMock).toHaveBeenCalledTimes(1)
    expect(
      resolveQuickOpenEffectiveTarget({
        rawQuery: './notes:12',
        parsedTarget: { pathQuery: 'notes', line: 12 },
        directPath: { ...literalHit, matchedLiteralAbsolute: false }
      })
    ).toEqual({ pathQuery: 'notes:12' })

    // Missing literal `readme.md:42` reuses known parsed file without a second stat.
    statMock.mockClear()
    const knownFallback = await probeQuickOpenRelativeDirectPath({
      context,
      literalPath: 'readme.md:42',
      parsedPath: 'readme.md',
      parsedKnownToExist: true
    })
    expect(knownFallback).toEqual({
      relativeMatchPath: 'readme.md',
      matchedLiteralRelative: false
    })
    expect(statMock).toHaveBeenCalledTimes(1)
    expect(
      resolveQuickOpenEffectiveTarget({
        rawQuery: 'readme.md:42',
        parsedTarget: { pathQuery: 'readme.md', line: 42 },
        directPath: { ...knownFallback, matchedLiteralAbsolute: false }
      })
    ).toEqual({ pathQuery: 'readme.md', line: 42 })

    // Missing literal `readme.md:42` falls back to statting `readme.md` when not in knownFiles.
    statMock.mockClear()
    const uncachedFallback = await probeQuickOpenRelativeDirectPath({
      context,
      literalPath: 'readme.md:42',
      parsedPath: 'readme.md',
      parsedKnownToExist: false
    })
    expect(uncachedFallback).toEqual({
      relativeMatchPath: 'readme.md',
      matchedLiteralRelative: false
    })
    expect(statMock.mock.calls.map((call) => call[0].filePath)).toEqual([
      '/repo/readme.md:42',
      '/repo/readme.md'
    ])
  })
})
