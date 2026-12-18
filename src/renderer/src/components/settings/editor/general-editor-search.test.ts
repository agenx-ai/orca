import { afterEach, describe, expect, it } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { GENERAL_SETTING_ANCHORS } from '../general/general-setting-anchors'
import { matchesSettingsSearch } from '../search/settings-search'
import { getIconThemeEntries } from '../appearance/appearance-icon-theme-search'
import {
  buildSettingsSearchResults,
  rankSettingsSearchResults
} from '../navigation/settings-search-results'
import { getSettingsTitleTargetId } from '../section-layout/settings-target-highlight'
import { getAppearancePaneSearchEntries } from '../appearance/appearance-search'
import { buildSettingsNavigationMetadata } from '../navigation/useSettingsNavigationMetadata'
import { getThemeSlotSearchEntries } from '../appearance/appearance-theme-slot-search'
import {
  getGeneralEditorSearchEntries,
  getGeneralEditorSettingKeywords
} from './general-editor-search'

afterEach(async () => {
  await setRendererUiLanguage('en')
})

describe('Editor and appearance search gates and row keywords across locales', () => {
  it('matches German localized keywords on editor and appearance gates and row helpers', async () => {
    await setRendererUiLanguage('de')

    expect(matchesSettingsSearch('Schriftfamilie', getGeneralEditorSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('horizontales Scrollen', getGeneralEditorSearchEntries())).toBe(
      true
    )
    expect(matchesSettingsSearch('Rohtext', getGeneralEditorSearchEntries())).toBe(true)
    expect(getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.fontFamily)).toContain(
      'Schriftfamilie'
    )
    expect(getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.fontFamily)).toContain('cjk')
    expect(getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.editorWrap)).toContain(
      'horizontales Scrollen'
    )
    expect(matchesSettingsSearch('Symboldesign', getAppearancePaneSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('Ordner', getIconThemeEntries())).toBe(true)
    expect(matchesSettingsSearch('folder', getIconThemeEntries())).toBe(true)
    expect(getIconThemeEntries()[0].keywords).toContain('Symbol')
  })

  it('matches Japanese and Korean localized keywords and preserves technical aliases', async () => {
    await setRendererUiLanguage('ja')

    expect(matchesSettingsSearch('水平スクロール', getGeneralEditorSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('フォントファミリー', getGeneralEditorSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('プラグイン', getAppearancePaneSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('アイコンテーマ', getAppearancePaneSearchEntries())).toBe(true)
    expect(getThemeSlotSearchEntries().dark.keywords).toContain('プラグイン')
    expect(getGeneralEditorSettingKeywords(GENERAL_SETTING_ANCHORS.diffWhitespace)).toContain(
      'tabs'
    )

    await setRendererUiLanguage('ko')

    expect(matchesSettingsSearch('가로 스크롤', getGeneralEditorSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('글꼴 패밀리', getGeneralEditorSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('아이콘 테마', getAppearancePaneSearchEntries())).toBe(true)
    expect(matchesSettingsSearch('spellcheck', getGeneralEditorSearchEntries())).toBe(true)
  })

  it('indexes built-in and localized icon themes without plugins', async () => {
    const getAppearanceEntries = () =>
      buildSettingsNavigationMetadata({
        isMac: true,
        isWindows: false,
        isWebClient: false,
        repos: []
      }).find((section) => section.id === 'appearance')?.searchEntries ?? []

    await setRendererUiLanguage('de')
    expect(matchesSettingsSearch('Symboldesign', getAppearanceEntries())).toBe(true)
    expect(matchesSettingsSearch('Material Icons', getAppearanceEntries())).toBe(true)

    await setRendererUiLanguage('ja')
    expect(matchesSettingsSearch('アイコンテーマ', getAppearanceEntries())).toBe(true)
    expect(matchesSettingsSearch('Monochrome', getAppearanceEntries())).toBe(true)
  })
})

describe('simplified Chinese icon theme settings search', () => {
  it('matches Simplified Chinese icon theme keywords and targets the appearance icon theme control', async () => {
    await setRendererUiLanguage('zh')
    const entries = getIconThemeEntries()
    for (const query of ['图标', '图标主题', '插件', '文件', '文件夹', '单色', 'Material 图标']) {
      expect(matchesSettingsSearch(query, entries)).toBe(true)
    }
    expect(entries[0].title).toBe('图标主题')
    expect(entries[0].description).toBe('资源管理器、页签和源代码管理中的文件和文件夹图标')

    const sections = buildSettingsNavigationMetadata({
      isMac: false,
      isWindows: false,
      isWebClient: false,
      repos: []
    })
    const appearance = sections.find((section) => section.id === 'appearance')
    expect(appearance).toBeDefined()
    const results = buildSettingsSearchResults(sections, () => undefined)
    const matches = rankSettingsSearchResults('图标主题', results)
    const iconTheme = matches.find((result) => result.entry.title === '图标主题')
    expect(iconTheme).toBeDefined()
    expect(iconTheme?.section.id).toBe('appearance')
    expect(iconTheme?.targetId).toBe(getSettingsTitleTargetId('图标主题'))
    expect(iconTheme?.isPane).toBe(false)
  })
})
