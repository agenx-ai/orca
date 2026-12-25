import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { getOrcaProfileDataFile } from '../../orca-profiles/profile-storage-paths'
import { initializeNewOrcaProfileState } from '../../orca-profiles/storage/new-profile-state'
import { Store } from '../loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore,
  createStore,
  readPersistedState,
  testState,
  writeDataFile
} from '../persistence-test-harness'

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

  it('seeds side-by-side diff, inline blame and SCM avatars when creating a profile from scratch', async () => {
    installFakeAppEnvironment({ getPath: () => testState.dir })
    const profileId = 'persistence-test'
    await initializeNewOrcaProfileState(profileId, undefined, testState.dir)
    const dataFile = getOrcaProfileDataFile(profileId, testState.dir)
    const defaults = {
      diffDefaultView: 'side-by-side',
      editorInlineBlame: true,
      sourceControlShowAvatars: true,
      diffDefaultViewDefaultedToSideBySide: true,
      editorInlineBlameDefaultedOn: true
    }

    expect(readPersistedState(dataFile, profileId).settings).toMatchObject(defaults)
    expect(createSqliteTestStore(Store, { dataFile }).getSettings()).toMatchObject(defaults)
  })

  it('persists legacy diff and blame migrations on first load and keeps user choices on reload', async () => {
    writeDataFile({
      settings: {
        diffDefaultView: 'inline',
        editorInlineBlame: false,
        sourceControlShowAvatars: false
      }
    })
    const profile = createStore()
    const migrated = {
      diffDefaultView: 'side-by-side',
      editorInlineBlame: true,
      sourceControlShowAvatars: false,
      diffDefaultViewDefaultedToSideBySide: true,
      editorInlineBlameDefaultedOn: true
    }
    expect(profile.getSettings()).toMatchObject(migrated)
    await profile.flushPendingOrThrowAsync()
    expect(readPersistedState().settings).toMatchObject(migrated)

    profile.updateSettings({
      diffDefaultView: 'inline',
      editorInlineBlame: false,
      diffDefaultViewDefaultedToSideBySide: false,
      editorInlineBlameDefaultedOn: false
    })
    await profile.flushPendingOrThrowAsync()
    await closeTestStores()

    const savedChoices = { ...migrated, diffDefaultView: 'inline', editorInlineBlame: false }
    expect(readPersistedState().settings).toMatchObject(savedChoices)
    expect(createStore().getSettings()).toMatchObject(savedChoices)
  })
})
