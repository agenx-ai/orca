import type { SettingsSearchEntry } from '../search/settings-search'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getIconThemeEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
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
      ...translateSearchKeyword('settings.appearance.iconTheme.keyword.plugin', 'plugin'),
      ...translateSearchKeyword('settings.appearance.iconTheme.keyword.icon', 'icon'),
      ...translateSearchKeyword('settings.appearance.iconTheme.keyword.file', 'file'),
      ...translateSearchKeyword('settings.appearance.iconTheme.keyword.folder', 'folder'),
      ...translateSearchKeyword('settings.appearance.iconTheme.monochrome', 'Monochrome'),
      ...translateSearchKeyword('settings.appearance.iconTheme.material', 'Material Icons')
    ]
  }
])
