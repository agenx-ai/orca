import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readFileSearchHistory,
  readPersistedFileSearchFields,
  writeFileSearchHistory,
  writePersistedFileSearchFields
} from './file-search-persistence'

const fields = {
  query: 'needle',
  caseSensitive: true,
  wholeWord: false,
  useRegex: false,
  includePattern: '',
  excludePattern: '',
  replaceText: '',
  preserveCase: false,
  replaceOpen: false
}

describe('file search persistence', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value)
      }
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps each profile’s inputs and history apart for the same workspace id', () => {
    writePersistedFileSearchFields({ profileId: 'p1', worktreeId: 'w' }, fields)
    writeFileSearchHistory({ profileId: 'p1', worktreeId: 'w' }, ['needle'])
    expect(readPersistedFileSearchFields({ profileId: 'p1', worktreeId: 'w' }).query).toBe('needle')
    expect(readPersistedFileSearchFields({ profileId: 'p2', worktreeId: 'w' })).toEqual({})
    expect(readFileSearchHistory({ profileId: 'p2', worktreeId: 'w' })).toEqual([])
  })

  it('neither saves nor restores before the profile is known', () => {
    writePersistedFileSearchFields({ profileId: null, worktreeId: 'w' }, fields)
    expect(readPersistedFileSearchFields({ profileId: null, worktreeId: 'w' })).toEqual({})
    expect(readPersistedFileSearchFields({ profileId: 'p1', worktreeId: 'w' })).toEqual({})
  })
})
