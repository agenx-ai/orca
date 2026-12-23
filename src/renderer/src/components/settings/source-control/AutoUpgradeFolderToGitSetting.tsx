import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting,
  useSettingsHostLabel
} from '../host-scope/use-host-setting'
import { getAutoUpgradeFolderToGitSearchEntry } from './git-search'
import { useTranslate } from '@/i18n/use-translate'

export const AUTO_UPGRADE_FOLDER_TO_GIT_SECTION_ID = 'git-auto-upgrade-folder-to-git'

/** Each host runs its own background folder upgrade poller, so the switch reads and writes that host. */
export function AutoUpgradeFolderToGitSetting({
  hostScope,
  settings,
  updateSettings
}: {
  hostScope: SettingsHostScope
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const title = t(
    'auto.components.settings.GitPane.autoUpgradeFolderToGitTitle',
    'Auto-upgrade folder projects to Git'
  )
  const description = t(
    'auto.components.settings.GitPane.autoUpgradeFolderToGitDescription',
    'Automatically convert a folder project to a Git repository when a .git directory is detected at its root. Turn off to keep folder multi-repo mode.'
  )
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const { setting, readOnly, update } = useHostSetting({
    owner: hostScope.target,
    available: hostScope.available,
    settingKey: 'autoUpgradeFolderToGit',
    localSettings: settings,
    updateLocalSettings: updateSettings,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t)
  })
  const rowDescription =
    setting.state === 'error' || !hostScope.available
      ? t('components.settings.hostScope.loadFailed', 'Could not load settings for this host.')
      : setting.state === 'unsupported' || readOnly
        ? getHostSettingUnsupportedNote(hostLabel, t)
        : description
  const searchEntry = getAutoUpgradeFolderToGitSearchEntry()

  return (
    <SearchableSetting
      id={AUTO_UPGRADE_FOLDER_TO_GIT_SECTION_ID}
      title={title}
      description={description}
      keywords={searchEntry.keywords}
      className="max-w-none"
    >
      <SettingsSwitchRow
        label={title}
        description={rowDescription}
        ariaLabel={title}
        setting="autoUpgradeFolderToGit"
        checked={setting.state === 'ready' && setting.value}
        disabled={!hostScope.available || setting.state !== 'ready' || readOnly}
        onChange={(checked) => void update(checked)}
      />
    </SearchableSetting>
  )
}
