import { describe, expect, it } from 'vitest'
import type { TreeNode } from '../tree/file-explorer-types'
import { resolveFileExplorerPasteTargets } from './file-explorer-clipboard'

function node(path: string, isDirectory: boolean): TreeNode {
  return {
    name: path.slice(path.lastIndexOf('/') + 1),
    path,
    relativePath: path.slice('/w/'.length),
    isDirectory,
    depth: path.split('/').length - 3
  }
}

describe('explorer paste targets', () => {
  const x = node('/w/x', true)

  it('pastes a folder onto itself beside itself', () => {
    expect(resolveFileExplorerPasteTargets([x], x, '/w')).toEqual([{ source: x, destDir: '/w' }])
  })

  it('pastes into a folder, beside a file, or into the shown root', () => {
    const file = node('/w/f.ts', false)
    expect(resolveFileExplorerPasteTargets([file], node('/w/y', true), '/w')?.[0]?.destDir).toBe(
      '/w/y'
    )
    expect(
      resolveFileExplorerPasteTargets([file], node('/w/y/g.ts', false), '/w')?.[0]?.destDir
    ).toBe('/w/y')
    expect(resolveFileExplorerPasteTargets([file], null, '/w/y')?.[0]?.destDir).toBe('/w/y')
  })

  it('refuses a destination inside a pasted folder', () => {
    expect(resolveFileExplorerPasteTargets([x], node('/w/x/sub', true), '/w')).toBeNull()
    expect(resolveFileExplorerPasteTargets([x], node('/w/x/a.ts', false), '/w')).toBeNull()
  })
})
