import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeTestStores, createStore, testState, writeDataFile } from '../persistence-test-harness'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

describe('inline blame and side-by-side diff default migrations', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-diff-blame-defaults-'))
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('migrates inline blame once and keeps a later opt-out across reloads', async () => {
    writeDataFile({ settings: { editorInlineBlame: false } })
    const profile = createStore()
    expect(profile.getSettings().editorInlineBlame).toBe(true)
    profile.updateSettings({ editorInlineBlame: false, editorInlineBlameDefaultedOn: false })
    profile.flushOrThrow()
    await closeTestStores()
    expect(createStore().getSettings().editorInlineBlame).toBe(false)
  })

  it('migrates the default diff view once and keeps a later inline choice across reloads', async () => {
    writeDataFile({ settings: { diffDefaultView: 'inline' } })
    const profile = createStore()
    expect(profile.getSettings().diffDefaultView).toBe('side-by-side')
    profile.updateSettings({
      diffDefaultView: 'inline',
      diffDefaultViewDefaultedToSideBySide: false
    })
    profile.flushOrThrow()
    await closeTestStores()
    expect(createStore().getSettings().diffDefaultView).toBe('inline')
  })
})
