// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { useAppStore } from '@/store/index'
import { createGlobalSettingsFixture } from '../../../shared/settings/global-settings-test-fixture'
import { AppearanceInterfaceSection } from '@/components/settings/appearance/AppearanceInterfaceSection'
import { buildSettingsNavigationMetadata } from '@/components/settings/navigation/useSettingsNavigationMetadata'
import {
  buildSettingsSearchResults,
  rankSettingsSearchResults
} from '@/components/settings/navigation/settings-search-results'
import {
  getSettingsScrollTarget,
  scrollSubsectionIntoView
} from '@/components/settings/navigation/settings-navigation-foundations'
import { getSettingsTitleTargetId } from '@/components/settings/section-layout/settings-target-highlight'

vi.mock('@/store/plugins/appearance/plugin-icon-themes', () => ({
  usePluginIconThemes: () => []
}))
vi.mock('@/components/settings/appearance/themes/AppearanceThemeControl', () => ({
  AppearanceThemeControl: () => null,
  AppearanceThemeSlotSelect: () => null,
  CodeEditorThemeSelect: () => null
}))
vi.mock('@/components/settings/appearance/UIZoomControl', () => ({
  UIZoomControl: () => null
}))
vi.mock('@/components/settings/appearance/fonts/AppFontFamilyControl', () => ({
  AppFontFamilyControl: () => null
}))
vi.mock('@/components/settings/appearance/ReduceVisualEffectsSetting', () => ({
  ReduceVisualEffectsSetting: () => null
}))
vi.mock('@/components/settings/appearance/AppearanceLanguageSetting', () => ({
  AppearanceLanguageSetting: () => null
}))
vi.mock('@/components/settings/appearance/AppearanceShortcutHintList', () => ({
  ShortcutHintList: () => null
}))

const noop = (): void => {}

beforeEach(async () => {
  await setRendererUiLanguage('zh')
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(async () => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  await setRendererUiLanguage('en')
  vi.restoreAllMocks()
})

describe('Simplified Chinese settings search jumps to the icon theme control', () => {
  it('finds the icon theme entry from Simplified Chinese search and resolves its appearance control', async () => {
    const sections = buildSettingsNavigationMetadata({
      isMac: false,
      isWindows: false,
      isWebClient: false,
      repos: []
    })
    const results = buildSettingsSearchResults(sections, () => undefined)
    const query = '图标主题'
    const iconThemeResult = rankSettingsSearchResults(query, results).find(
      (result) => result.section.id === 'appearance' && result.entry.title === '图标主题'
    )
    expect(iconThemeResult).toBeDefined()
    expect(iconThemeResult?.targetId).toBe(getSettingsTitleTargetId('图标主题'))

    useAppStore.setState({ settingsSearchQuery: query })
    const settings = createGlobalSettingsFixture({ pluginIconTheme: null })
    render(
      <TranslationScopeProvider>
        <AppearanceInterfaceSection
          settings={settings}
          updateSettings={noop}
          applyTheme={noop}
          fontSuggestions={[]}
          isDesktopMac={false}
          supportsSystemTray={false}
        />
      </TranslationScopeProvider>
    )

    const target = iconThemeResult
      ? getSettingsScrollTarget(iconThemeResult.targetId, document.body)
      : null
    expect(target).not.toBeNull()
    expect(target?.querySelector('[role="combobox"]')?.getAttribute('aria-label')).toBe('图标主题')
    expect(screen.getByRole('combobox', { name: '图标主题' })).toBeTruthy()

    if (target && iconThemeResult) {
      const scrollIntoView = vi.fn()
      Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: scrollIntoView })
      scrollSubsectionIntoView(iconThemeResult.targetId, null)
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    }
  })
})
