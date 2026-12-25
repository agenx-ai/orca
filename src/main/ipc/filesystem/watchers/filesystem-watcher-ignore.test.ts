import { describe, expect, it } from 'vitest'
import {
  buildParcelWatcherIgnoreOptions,
  isWatcherSubscriptionPermissionError
} from './filesystem-watcher-ignore'

function matches(glob: string, filePath: string): boolean {
  return new RegExp(glob).test(filePath)
}

describe('watcher ignore options', () => {
  it('keeps the .git marker visible while pruning its contents and generated directories', () => {
    const options = buildParcelWatcherIgnoreOptions(['.git', 'node_modules'], {
      allowGitMarkers: true
    })
    const globs = options.ignoreGlobs ?? []
    expect(globs).toHaveLength(2)
    expect(globs.some((glob) => matches(glob, '.git/HEAD'))).toBe(true)
    expect(globs.some((glob) => matches(glob, 'packages/app/.git/objects/ab'))).toBe(true)
    expect(globs.some((glob) => matches(glob, '.git'))).toBe(false)
    expect(globs.some((glob) => matches(glob, 'node_modules'))).toBe(true)
    expect(globs.some((glob) => matches(glob, 'packages/web/node_modules/pkg/index.js'))).toBe(true)
  })

  it('prunes the .git marker itself when marker events are disabled', () => {
    const options = buildParcelWatcherIgnoreOptions(['.git', 'node_modules'], {
      allowGitMarkers: false
    })
    const globs = options.ignoreGlobs ?? []
    expect(globs).toHaveLength(1)
    expect(matches(globs[0], '.git')).toBe(true)
    expect(matches(globs[0], 'packages/app/.git')).toBe(true)
    expect(matches(globs[0], '.git/HEAD')).toBe(true)
    expect(matches(globs[0], 'node_modules')).toBe(true)
  })

  it('returns no options when there is nothing to ignore', () => {
    expect(buildParcelWatcherIgnoreOptions([])).toEqual({})
  })

  it('recognizes permission failures from the watcher process only', () => {
    expect(isWatcherSubscriptionPermissionError(new Error('EACCES: permission denied'))).toBe(true)
    expect(isWatcherSubscriptionPermissionError(new Error('EPERM: operation not permitted'))).toBe(
      true
    )
    expect(isWatcherSubscriptionPermissionError(new Error('ENOENT: no such file'))).toBe(false)
    expect(isWatcherSubscriptionPermissionError('EACCES')).toBe(false)
  })
})
