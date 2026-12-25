import { describe, expect, it } from 'vitest'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import type { FileComparisonSide } from '@/store/slices/editor/types/open-file'
import {
  computeEditorTabDescriptions,
  computeTabLabelDescriptions,
  shortenPaths
} from './tab-label-descriptions'

describe('shortenPaths', () => {
  it('matches VS Code shorten for posix paths', () => {
    expect(shortenPaths(['a', 'b'], '/')).toEqual(['a', 'b'])
    expect(shortenPaths(['a/b/c', 'd/b/c'], '/')).toEqual(['a/…', 'd/…'])
    expect(shortenPaths(['a', 'a/b', 'b'], '/')).toEqual(['a', 'a/b', 'b'])
    expect(shortenPaths(['', 'a', 'b', 'b/c', 'a/c'], '/')).toEqual(['./', 'a', 'b', 'b/c', 'a/c'])
    expect(
      shortenPaths(
        [
          'src/vs/workbench/parts/execution/electron-browser',
          'src/vs/workbench/parts/execution/electron-browser/something',
          'src/vs/workbench/parts/terminal/electron-browser'
        ],
        '/'
      )
    ).toEqual(['…/execution/electron-browser', '…/something', '…/terminal/…'])
  })

  it('keeps the root and drive prefixes of absolute paths', () => {
    expect(shortenPaths(['/home/a/src', '/home/b/src'], '/')).toEqual(['/home/a/…', '/home/b/…'])
    expect(shortenPaths(['C:\\x\\a', 'C:\\x\\b'], '\\')).toEqual(['C:\\…\\a', 'C:\\…\\b'])
  })
})

describe('computeTabLabelDescriptions', () => {
  const entry = (id: string, name: string, description: string, longDescription = description) => ({
    id,
    name,
    description,
    longDescription
  })

  it('describes only duplicated names with their shortest distinct parent', () => {
    const result = computeTabLabelDescriptions([
      entry('1', 'index.ts', 'src/api'),
      entry('2', 'index.ts', 'src/web'),
      entry('3', 'main.ts', 'src')
    ])
    expect([...result]).toEqual([
      ['1', '…/api'],
      ['2', '…/web']
    ])
  })

  it('falls back to absolute parents when relative ones collide', () => {
    const result = computeTabLabelDescriptions([
      entry('1', 'index.ts', 'src', '/repos/one/src'),
      entry('2', 'index.ts', 'src', '/repos/two/src')
    ])
    expect(result.get('1')).toBe('/repos/one/…')
    expect(result.get('2')).toBe('/repos/two/…')
  })

  it('leaves identical paths undescribed and marks the workspace root', () => {
    expect(
      computeTabLabelDescriptions([entry('1', 'a.ts', 'src'), entry('2', 'a.ts', 'src')]).size
    ).toBe(0)
    const result = computeTabLabelDescriptions([entry('1', 'a.ts', ''), entry('2', 'a.ts', 'lib')])
    expect(result.get('1')).toBe('./')
    expect(result.get('2')).toBe('lib')
  })
})

describe('computeEditorTabDescriptions grouping', () => {
  const side = (filePath: string, relativePath: string): FileComparisonSide => ({
    filePath,
    relativePath,
    worktreeId: 'wt-1',
    language: 'typescript',
    runtimeEnvironmentId: null,
    operationProvenance: {
      generation: {
        route: { executionHostId: 'local', runtimeEnvironmentId: null },
        runtimeConnectionGeneration: null,
        runtimePairingRevision: undefined,
        runtimeSshGeneration: null,
        nestedSshGeneration: null,
        directSshGeneration: null
      },
      ownershipProjection: 'explicit' as const
    }
  })

  it('isolates regular editor tabs from single comparison sides and single names from duplicate groups', () => {
    const regularApi = makeOpenFile({
      id: 'regular-api',
      worktreeId: 'wt-1',
      filePath: '/repo/src/api/index.ts',
      relativePath: 'src/api/index.ts'
    })
    const regularWeb = makeOpenFile({
      id: 'regular-web',
      worktreeId: 'wt-1',
      filePath: '/repo/src/web/index.ts',
      relativePath: 'src/web/index.ts'
    })
    const main = makeOpenFile({
      id: 'main',
      worktreeId: 'wt-1',
      filePath: '/repo/src/main.ts',
      relativePath: 'src/main.ts'
    })
    const comparison = makeOpenFile({
      id: 'comparison',
      worktreeId: 'wt-1',
      mode: 'diff',
      filePath: '/repo/src/left/index.ts',
      relativePath: 'src/left/index.ts',
      fileComparison: {
        left: side('/repo/src/left/index.ts', 'src/left/index.ts'),
        right: side('/repo/src/right/index.ts', 'src/right/index.ts')
      }
    })

    const descriptions = computeEditorTabDescriptions([
      { id: 'regular-api', file: regularApi },
      { id: 'regular-web', file: regularWeb },
      { id: 'main', file: main },
      { id: 'comparison', file: comparison }
    ])
    expect(descriptions.get('regular-api')).toBe('…/api')
    expect(descriptions.get('regular-web')).toBe('…/web')
    expect(descriptions.has('main')).toBe(false)
    // Each comparison side forms its own name group, so a lone same-named side is not described.
    expect(descriptions.has('comparison')).toBe(false)
  })

  it('describes each side of duplicate comparison tabs with its own shortest parent suffix', () => {
    const comparison = (id: string, leftRoot: string, rightRoot: string) =>
      makeOpenFile({
        id,
        worktreeId: 'wt-1',
        mode: 'diff',
        filePath: `/repos/${leftRoot}/src/a/index.ts`,
        relativePath: 'src/a/index.ts',
        fileComparison: {
          left: side(`/repos/${leftRoot}/src/a/index.ts`, 'src/a/index.ts'),
          right: side(`/repos/${rightRoot}/src/x/index.ts`, 'src/x/index.ts')
        }
      })
    const descriptions = computeEditorTabDescriptions([
      { id: 'first', file: comparison('first', 'one', 'alpha') },
      { id: 'second', file: comparison('second', 'two', 'beta') }
    ])
    expect(descriptions.get('first')).toBe('/repos/one/… ↔ /repos/alpha/…')
    expect(descriptions.get('second')).toBe('/repos/two/… ↔ /repos/beta/…')
  })
})
