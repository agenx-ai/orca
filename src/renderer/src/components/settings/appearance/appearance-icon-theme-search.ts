import type { SettingsSearchEntry } from '../search/settings-search'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getIconThemeEntries = createLocalizedCatalog((): [SettingsSearchEntry] => [
  {
    title: translate(
      'auto.components.settings.AppearanceInterfaceSection.pluginIconTheme.title',
      'Icon theme'
    ),
    description: translate(
      'settings.appearance.iconTheme.description',
      'File and folder icons in the explorer, tabs, and source control.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.claudeSubagentNavigation.search.plugin',
        'plugin'
      ),
      ...translateSearchKeyword('auto.components.settings.RepositoryIconPicker.b2d7fd2116', 'Icon'),
      ...translateSearchKeyword('auto.components.settings.browser.search.8dd4805991', 'file'),
      ...translateSearchKeyword('auto.components.settings.general.search.7887a2c262', 'folder'),
      ...translateSearchKeyword('settings.appearance.iconTheme.monochrome', 'Monochrome'),
      ...translateSearchKeyword('settings.appearance.iconTheme.material', 'Material Icons')
    ]
  }
])
