// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest'
import { flattenSourceControlTree } from '../../../../../shared/source-control/listing/source-control-tree'
import { loadScmViewsFilesLayout, saveScmViewsFilesLayout } from './scm-layout-persistence'
import {
  buildCommitFilesTree,
  isScmViewsFilesLayout,
  resolveScmViewsFilesLayout
} from './scm-views-files-layout'

describe('scm-views-files-layout', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('persists views files layout and falls back to auto for unknown values', () => {
    expect(loadScmViewsFilesLayout()).toBe('auto')
    saveScmViewsFilesLayout('tree')
    expect(loadScmViewsFilesLayout()).toBe('tree')
    saveScmViewsFilesLayout('list')
    expect(loadScmViewsFilesLayout()).toBe('list')
    window.localStorage.setItem('orca.scm.views.filesLayout', 'invalid')
    expect(loadScmViewsFilesLayout()).toBe('auto')
  })
  it('validates layout values', () => {
    expect(isScmViewsFilesLayout('auto')).toBe(true)
    expect(isScmViewsFilesLayout('list')).toBe(true)
    expect(isScmViewsFilesLayout('tree')).toBe(true)
    expect(isScmViewsFilesLayout('flat')).toBe(false)
    expect(isScmViewsFilesLayout(null)).toBe(false)
  })

  it('resolves list, tree, and auto layouts against the threshold', () => {
    expect(resolveScmViewsFilesLayout('list', 100)).toBe('list')
    expect(resolveScmViewsFilesLayout('tree', 1)).toBe('tree')
    expect(resolveScmViewsFilesLayout('auto', 0)).toBe('list')
    expect(resolveScmViewsFilesLayout('auto', 5)).toBe('list')
    expect(resolveScmViewsFilesLayout('auto', 6)).toBe('tree')
    expect(resolveScmViewsFilesLayout('auto', 3, 2)).toBe('tree')
  })

  it('compacts single-child directory chains and respects collapsed directories', () => {
    const roots = buildCommitFilesTree([
      { path: 'README.md' },
      { path: 'src/a/b/alpha.ts' },
      { path: 'src/a/c/beta.ts' },
      { path: 'src/a/c/gamma.ts' }
    ])

    const expanded = flattenSourceControlTree(roots, new Set())
    expect(
      expanded.map((node) => ({
        type: node.type,
        name: node.name,
        path: node.path,
        depth: node.depth,
        fileCount: node.type === 'directory' ? node.fileCount : undefined
      }))
    ).toEqual([
      { type: 'directory', name: 'src/a', path: 'src/a', depth: 0, fileCount: 3 },
      { type: 'directory', name: 'b', path: 'src/a/b', depth: 1, fileCount: 1 },
      { type: 'file', name: 'alpha.ts', path: 'src/a/b/alpha.ts', depth: 2, fileCount: undefined },
      { type: 'directory', name: 'c', path: 'src/a/c', depth: 1, fileCount: 2 },
      { type: 'file', name: 'beta.ts', path: 'src/a/c/beta.ts', depth: 2, fileCount: undefined },
      { type: 'file', name: 'gamma.ts', path: 'src/a/c/gamma.ts', depth: 2, fileCount: undefined },
      { type: 'file', name: 'README.md', path: 'README.md', depth: 0, fileCount: undefined }
    ])

    const cDir = expanded.find((node) => node.type === 'directory' && node.path === 'src/a/c')
    expect(cDir).toBeDefined()
    const collapsed = flattenSourceControlTree(roots, new Set(cDir ? [cDir.key] : []))
    expect(collapsed.map((node) => node.path)).toEqual([
      'src/a',
      'src/a/b',
      'src/a/b/alpha.ts',
      'src/a/c',
      'README.md'
    ])
  })
})
