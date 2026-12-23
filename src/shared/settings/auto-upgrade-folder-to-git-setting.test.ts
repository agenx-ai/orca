import { describe, expect, it } from 'vitest'
import { createGlobalSettingsFixture } from './global-settings-test-fixture'
import {
  HOST_OWNED_SETTING_KEYS,
  hostAcceptsSettingWrite,
  projectHostOwnedSettings,
  resolveHostOwnedSetting,
  settingScope
} from './host-owned-settings'
import { sanitizeRendererSettingsUpdate } from '../../main/ipc/settings/renderer-settings-update'

describe('autoUpgradeFolderToGit host-owned setting contract', () => {
  it('defaults to false and projects as a writable host-owned setting for new hosts only', () => {
    const defaults = createGlobalSettingsFixture()
    expect(defaults.autoUpgradeFolderToGit).toBe(false)
    expect(settingScope('autoUpgradeFolderToGit')).toBe('host')
    expect(HOST_OWNED_SETTING_KEYS).toContain('autoUpgradeFolderToGit')
    expect(resolveHostOwnedSetting({}, 'autoUpgradeFolderToGit')).toBe(false)
    expect(
      resolveHostOwnedSetting({ autoUpgradeFolderToGit: true }, 'autoUpgradeFolderToGit')
    ).toBe(true)

    const projected = projectHostOwnedSettings({})
    expect(projected.autoUpgradeFolderToGit).toBe(false)
    expect(projected.hostSettingWrites).toContain('autoUpgradeFolderToGit')
    expect(hostAcceptsSettingWrite(projected, 'autoUpgradeFolderToGit')).toBe(true)

    // Pre-hostSettingWrites legacy hosts must not appear writable for autoUpgradeFolderToGit.
    expect(hostAcceptsSettingWrite({}, 'autoUpgradeFolderToGit')).toBe(false)
    expect(
      hostAcceptsSettingWrite({ autoUpgradeFolderToGit: false }, 'autoUpgradeFolderToGit')
    ).toBe(false)
  })

  it('drops non-boolean renderer updates while preserving explicit booleans', () => {
    expect(
      sanitizeRendererSettingsUpdate({
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: simulating malformed IPC payload.
        autoUpgradeFolderToGit: 'true' as unknown as boolean
      })
    ).toEqual({})
    expect(sanitizeRendererSettingsUpdate({ autoUpgradeFolderToGit: true })).toEqual({
      autoUpgradeFolderToGit: true
    })
    expect(sanitizeRendererSettingsUpdate({ autoUpgradeFolderToGit: false })).toEqual({
      autoUpgradeFolderToGit: false
    })
  })
})
