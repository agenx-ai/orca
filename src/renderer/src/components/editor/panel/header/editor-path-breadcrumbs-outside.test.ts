import { describe, expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  BreadcrumbInteractionQueue,
  BreadcrumbInteractionSupersededError
} from './breadcrumb-interaction-guard'
import {
  breadcrumbOutsideProjectListingSource,
  buildOutsideProjectBreadcrumbSegments,
  canBrowseOutsideProjectPath,
  normalizeOutsideProjectPath,
  outsideProjectDirectoryBrowsePath,
  shouldOpenBreadcrumbNodeDirectly
} from './editor-path-breadcrumbs-outside'
import { isBreadcrumbEligibleFile } from './editor-path-breadcrumbs'

function makeOpenFile(overrides: Partial<OpenFile> = {}): OpenFile {
  return {
    id: '/repo/src/components/Button.tsx',
    filePath: '/repo/src/components/Button.tsx',
    relativePath: 'src/components/Button.tsx',
    worktreeId: 'wt-1',
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    ...overrides
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('outside-project eligibility', () => {
  it('allows user-named outside files only when the host can list them', () => {
    const outsideFile = makeOpenFile({
      filePath: '/home/me/notes.md',
      relativePath: '/home/me/notes.md'
    })
    expect(isBreadcrumbEligibleFile(outsideFile)).toBe(false)
    expect(isBreadcrumbEligibleFile(outsideFile, { allowOutsideProjectPath: true })).toBe(true)

    const grantFile = makeOpenFile({
      filePath: '/root/notes.md',
      relativePath: '/root/notes.md',
      runtimeEnvironmentId: 'env-1',
      terminalArtifactGrantId: 'grant-1'
    })
    expect(isBreadcrumbEligibleFile(grantFile)).toBe(false)
    expect(isBreadcrumbEligibleFile(grantFile, { allowOutsideProjectPath: true })).toBe(true)
    expect(
      isBreadcrumbEligibleFile(
        { ...grantFile, externalSshTargetId: 'ssh-1' },
        { allowOutsideProjectPath: true }
      )
    ).toBe(false)
  })

  it('requires a resolved owner host for outside paths', () => {
    expect(canBrowseOutsideProjectPath({ isOutsideProjectPath: false, targetKind: 'local' })).toBe(
      false
    )
    expect(canBrowseOutsideProjectPath({ isOutsideProjectPath: true, targetKind: 'local' })).toBe(
      true
    )
    expect(
      canBrowseOutsideProjectPath({
        isOutsideProjectPath: true,
        targetKind: 'environment'
      })
    ).toBe(true)
    expect(canBrowseOutsideProjectPath({ isOutsideProjectPath: true, targetKind: null })).toBe(
      false
    )
    expect(
      canBrowseOutsideProjectPath({
        isOutsideProjectPath: true,
        targetKind: 'local',
        externalSshTargetId: 'ssh-1'
      })
    ).toBe(false)
  })

  it('uses the server browser only for outside folders owned by an environment', () => {
    expect(
      breadcrumbOutsideProjectListingSource({
        outsideProject: false,
        environmentId: 'env-1'
      })
    ).toBe('workspace-listing')
    expect(
      breadcrumbOutsideProjectListingSource({
        outsideProject: true,
        environmentId: 'env-1'
      })
    ).toBe('server-browse')
    expect(breadcrumbOutsideProjectListingSource({ outsideProject: true })).toBe(
      'workspace-listing'
    )
  })

  it('opens outside-project nodes through the direct path, project links through the explorer', () => {
    expect(shouldOpenBreadcrumbNodeDirectly(true)).toBe(true)
    expect(shouldOpenBreadcrumbNodeDirectly(false)).toBe(false)
  })
})

describe('outside-project breadcrumb segments', () => {
  it('segments outside POSIX paths from the filesystem root without showing the root', () => {
    expect(buildOutsideProjectBreadcrumbSegments('/home/me/notes.md', 'posix')).toEqual([
      { name: 'home', path: '/home', parentDirPath: '/', isFile: false },
      { name: 'me', path: '/home/me', parentDirPath: '/home', isFile: false },
      {
        name: 'notes.md',
        path: '/home/me/notes.md',
        parentDirPath: '/home/me',
        isFile: true
      }
    ])
  })

  it('shows the drive as the first Windows segment and lists the drive root from it', () => {
    expect(buildOutsideProjectBreadcrumbSegments('C:\\work\\notes.md', 'win32')).toEqual([
      { name: 'C:', path: 'C:\\', parentDirPath: 'C:\\', isFile: false },
      { name: 'work', path: 'C:\\work', parentDirPath: 'C:\\', isFile: false },
      { name: 'notes.md', path: 'C:\\work\\notes.md', parentDirPath: 'C:\\work', isFile: true }
    ])
  })

  it('shows the UNC share as the first segment and lists the share root from it', () => {
    expect(
      buildOutsideProjectBreadcrumbSegments(
        '\\\\wsl.localhost\\Ubuntu\\home\\me\\notes.md',
        'win32'
      )
    ).toEqual([
      {
        name: 'Ubuntu',
        path: '\\\\wsl.localhost\\Ubuntu\\',
        parentDirPath: '\\\\wsl.localhost\\Ubuntu\\',
        isFile: false
      },
      {
        name: 'home',
        path: '\\\\wsl.localhost\\Ubuntu\\home',
        parentDirPath: '\\\\wsl.localhost\\Ubuntu\\',
        isFile: false
      },
      {
        name: 'me',
        path: '\\\\wsl.localhost\\Ubuntu\\home\\me',
        parentDirPath: '\\\\wsl.localhost\\Ubuntu\\home',
        isFile: false
      },
      {
        name: 'notes.md',
        path: '\\\\wsl.localhost\\Ubuntu\\home\\me\\notes.md',
        parentDirPath: '\\\\wsl.localhost\\Ubuntu\\home\\me',
        isFile: true
      }
    ])
  })

  it('uses the host path flavor rather than the path spelling and keeps forward slashes', () => {
    expect(buildOutsideProjectBreadcrumbSegments('C:\\work\\notes.md', 'posix')).toBeNull()
    expect(buildOutsideProjectBreadcrumbSegments('C:/work/notes.md', 'win32')).toEqual([
      { name: 'C:', path: 'C:/', parentDirPath: 'C:/', isFile: false },
      { name: 'work', path: 'C:/work', parentDirPath: 'C:/', isFile: false },
      { name: 'notes.md', path: 'C:/work/notes.md', parentDirPath: 'C:/work', isFile: true }
    ])
  })

  it('returns null for relative or root-only paths', () => {
    expect(buildOutsideProjectBreadcrumbSegments('notes.md', 'posix')).toBeNull()
    expect(buildOutsideProjectBreadcrumbSegments('/', 'posix')).toBeNull()
    expect(buildOutsideProjectBreadcrumbSegments('C:\\', 'win32')).toBeNull()
    expect(buildOutsideProjectBreadcrumbSegments('C:/', 'win32')).toBeNull()
    expect(buildOutsideProjectBreadcrumbSegments('\\\\wsl.localhost\\Ubuntu\\', 'win32')).toBeNull()
  })
})

describe('outside-project lexical normalization', () => {
  it('folds . and .. before ownership and segmentation decisions', () => {
    expect(normalizeOutsideProjectPath('/repo/../outside/notes.md', 'posix')).toBe(
      '/outside/notes.md'
    )
    expect(normalizeOutsideProjectPath('/home//me/./notes.md', 'posix')).toBe('/home/me/notes.md')
    expect(normalizeOutsideProjectPath('/../notes.md', 'posix')).toBe('/notes.md')
    expect(normalizeOutsideProjectPath('C:\\work\\..\\outside\\notes.md', 'win32')).toBe(
      'C:\\outside\\notes.md'
    )
    expect(normalizeOutsideProjectPath('C:/work/../outside/notes.md', 'win32')).toBe(
      'C:/outside/notes.md'
    )
    expect(normalizeOutsideProjectPath('\\\\server\\share\\a\\..\\notes.md', 'win32')).toBe(
      '\\\\server\\share\\notes.md'
    )
    expect(normalizeOutsideProjectPath('notes.md', 'posix')).toBe('notes.md')
  })

  it('segments normalized paths as the user would see them', () => {
    expect(buildOutsideProjectBreadcrumbSegments('/repo/../outside/notes.md', 'posix')).toEqual([
      { name: 'outside', path: '/outside', parentDirPath: '/', isFile: false },
      {
        name: 'notes.md',
        path: '/outside/notes.md',
        parentDirPath: '/outside',
        isFile: true
      }
    ])
  })
})

describe('outside-project directory browse path', () => {
  it('appends a trailing separator so folder names ending in spaces survive the host trim', () => {
    expect(outsideProjectDirectoryBrowsePath('/outside/docs ', 'posix')).toBe('/outside/docs /')
    expect(outsideProjectDirectoryBrowsePath('/outside/docs', 'posix')).toBe('/outside/docs/')
    expect(outsideProjectDirectoryBrowsePath('/', 'posix')).toBe('/')
    expect(outsideProjectDirectoryBrowsePath('C:\\work ', 'win32')).toBe('C:\\work \\')
    expect(outsideProjectDirectoryBrowsePath('C:/work', 'win32')).toBe('C:/work/')
    expect(outsideProjectDirectoryBrowsePath('C:\\', 'win32')).toBe('C:\\')
    expect(outsideProjectDirectoryBrowsePath('\\\\server\\share', 'win32')).toBe(
      '\\\\server\\share\\'
    )
  })
})

describe('breadcrumb interaction ordering', () => {
  it('only opens the newer of two requests whose results arrive in reverse order', async () => {
    const queue = new BreadcrumbInteractionQueue()
    const opened: string[] = []
    const request = async (name: string, gate: Promise<void>): Promise<void> => {
      const interaction = queue.begin()
      await gate
      try {
        interaction.assertCurrent()
        opened.push(name)
      } catch (error) {
        if (!(error instanceof BreadcrumbInteractionSupersededError)) {
          throw error
        }
      }
    }
    const aGate = deferred()
    const bGate = deferred()
    const aRequest = request('a', aGate.promise)
    const bRequest = request('b', bGate.promise)
    bGate.resolve()
    await bRequest
    aGate.resolve()
    await aRequest
    expect(opened).toEqual(['b'])
  })

  it('invalidates a pending request when the dropdown closes', async () => {
    const queue = new BreadcrumbInteractionQueue()
    const interacted = queue.begin()
    queue.invalidate()
    expect(interacted.isCurrent()).toBe(false)
    expect(() => interacted.assertCurrent()).toThrow(BreadcrumbInteractionSupersededError)
  })
})
