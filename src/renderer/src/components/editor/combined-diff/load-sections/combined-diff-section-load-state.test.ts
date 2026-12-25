import { describe, expect, it } from 'vitest'
import type {
  GitDiffResult,
  GitDiffTextResult
} from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { DiffSection } from '../../diff/sections/diff-section-types'
import {
  isUnchangedDiffSectionReload,
  withReloadedOriginalSide
} from './combined-diff-section-load-state'

function text(
  originalContent: string,
  modifiedContent: string,
  extra: Pick<GitDiffTextResult, 'originalMissing' | 'originalConversionFailed'> = {}
): GitDiffResult {
  return {
    kind: 'text',
    originalContent,
    modifiedContent,
    originalIsBinary: false,
    modifiedIsBinary: false,
    ...extra
  }
}

const DIRTY: DiffSection = {
  key: 'uncommitted:unstaged:a.txt',
  path: 'a.txt',
  status: 'modified',
  area: 'unstaged',
  originalContent: 'index\n',
  modifiedContent: 'draft\n',
  collapsed: false,
  loading: false,
  dirty: true,
  diffResult: text('index\n', 'disk\n'),
  largeDiffRenderLimit: null
}

describe('withReloadedOriginalSide', () => {
  it('takes the new index side and keeps the draft and its saved baseline', () => {
    const next = withReloadedOriginalSide(DIRTY, text('staged\n', 'other disk\n'))
    expect(next.originalContent).toBe('staged\n')
    expect(next.modifiedContent).toBe('draft\n')
    expect(next.dirty).toBe(true)
    expect(next.diffResult).toEqual(text('staged\n', 'disk\n'))
  })

  it('returns the same section when the index side is unchanged or not text', () => {
    expect(withReloadedOriginalSide(DIRTY, text('index\n', 'other disk\n'))).toBe(DIRTY)
    expect(
      withReloadedOriginalSide(DIRTY, {
        kind: 'binary',
        originalContent: '',
        modifiedContent: '',
        originalIsBinary: true,
        modifiedIsBinary: true
      })
    ).toBe(DIRTY)
  })

  it('propagates originalMissing and originalConversionFailed metadata changes on reload', () => {
    const failed = withReloadedOriginalSide(
      DIRTY,
      text('index\n', 'other disk\n', { originalConversionFailed: true })
    )
    expect(failed).not.toBe(DIRTY)
    expect(failed.diffResult).toEqual(text('index\n', 'disk\n', { originalConversionFailed: true }))
    expect(
      isUnchangedDiffSectionReload(
        {
          diffResult: DIRTY.diffResult,
          error: undefined,
          largeDiffRenderLimit: null,
          originalContent: DIRTY.originalContent,
          modifiedContent: DIRTY.modifiedContent
        },
        {
          diffResult: failed.diffResult,
          error: undefined,
          largeDiffRenderLimit: null,
          originalContent: DIRTY.originalContent,
          modifiedContent: DIRTY.modifiedContent
        }
      )
    ).toBe(false)

    const cleared = withReloadedOriginalSide(failed, text('index\n', 'other disk\n'))
    expect(cleared.diffResult).toEqual(text('index\n', 'disk\n'))
  })
})
