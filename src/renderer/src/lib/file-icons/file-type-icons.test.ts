// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  MONOCHROME_ICON_THEME,
  normalizePluginThemeSettings,
  pluginThemeSettingsAfterRemoval
} from '../../../../shared/plugins/appearance/plugin-theme-settings'
import {
  activateBuiltInIconTheme,
  activateMonochromeIconTheme,
  PLUGIN_ICON_ATTRIBUTE,
  type ActivePluginIconTheme,
  useActivePluginIconTheme
} from '../../store/plugins/appearance/plugin-icon-themes'
import {
  BUILT_IN_MATERIAL_ICON_SVGS,
  BUILT_IN_MATERIAL_ICON_THEME,
  BUILT_IN_MATERIAL_ICON_THEME_LICENSE,
  getBuiltInMaterialIconThemeCss
} from './built-in-material-icon-theme'
import {
  getFileTypeIcon,
  getPluginFileTypeIconIndex,
  getPluginFolderIconIndex
} from './file-type-icons'

describe('built-in Material icon theme', () => {
  afterEach(() => {
    activateMonochromeIconTheme()
  })

  it('references valid SVG indexes for every slot and mapping', () => {
    const svgCount = BUILT_IN_MATERIAL_ICON_SVGS.length
    expect(svgCount).toBeGreaterThan(100)
    for (const svg of BUILT_IN_MATERIAL_ICON_SVGS) {
      expect(svg.startsWith('<svg')).toBe(true)
      expect(svg.endsWith('</svg>')).toBe(true)
    }

    const maps = [
      BUILT_IN_MATERIAL_ICON_THEME.icons,
      BUILT_IN_MATERIAL_ICON_THEME.fileNames,
      BUILT_IN_MATERIAL_ICON_THEME.fileExtensions,
      BUILT_IN_MATERIAL_ICON_THEME.folderNames,
      BUILT_IN_MATERIAL_ICON_THEME.folderNamesExpanded
    ]
    for (const map of maps) {
      for (const index of Object.values(map)) {
        expect(index).toBeTypeOf('number')
        expect(index).toBeGreaterThanOrEqual(0)
        expect(index).toBeLessThan(svgCount)
      }
    }
  })

  it('maps distinct languages, compound extensions, and special filenames to distinct icons', () => {
    const theme = BUILT_IN_MATERIAL_ICON_THEME
    const defaultFile = getPluginFileTypeIconIndex(theme, 'unknown.weirdext')
    expect(defaultFile).toBe(theme.icons.file)

    const languageIcons = {
      go: getPluginFileTypeIconIndex(theme, 'cmd/server/main.go'),
      c: getPluginFileTypeIconIndex(theme, 'src/parser.c'),
      ts: getPluginFileTypeIconIndex(theme, 'src/index.ts'),
      tsx: getPluginFileTypeIconIndex(theme, 'src/App.tsx'),
      dts: getPluginFileTypeIconIndex(theme, 'types/global.d.ts'),
      py: getPluginFileTypeIconIndex(theme, 'scripts/build.py'),
      json: getPluginFileTypeIconIndex(theme, 'data/schema.json'),
      md: getPluginFileTypeIconIndex(theme, 'notes/guide.md'),
      rs: getPluginFileTypeIconIndex(theme, 'src/lib.rs')
    }
    for (const index of Object.values(languageIcons)) {
      expect(index).not.toBeNull()
      expect(index).not.toBe(defaultFile)
    }
    expect(new Set(Object.values(languageIcons)).size).toBe(Object.keys(languageIcons).length)

    // Special filename and prefix matches override generic extensions.
    expect(getPluginFileTypeIconIndex(theme, 'package.json')).not.toBe(languageIcons.json)
    expect(getPluginFileTypeIconIndex(theme, 'config/tsconfig.tc.web.json')).toBe(
      getPluginFileTypeIconIndex(theme, 'tsconfig.json')
    )
    expect(getPluginFileTypeIconIndex(theme, 'go.mod')).not.toBe(languageIcons.go)
    expect(getPluginFileTypeIconIndex(theme, 'Dockerfile.prod')).toBe(
      getPluginFileTypeIconIndex(theme, 'Dockerfile')
    )
    expect(getPluginFileTypeIconIndex(theme, '.env.local')).toBe(
      getPluginFileTypeIconIndex(theme, '.env')
    )
    expect(getPluginFileTypeIconIndex(theme, 'Makefile.linux')).toBe(
      getPluginFileTypeIconIndex(theme, 'Makefile')
    )
    expect(getPluginFileTypeIconIndex(theme, 'src/foo.test.ts')).not.toBe(languageIcons.ts)
    expect(getPluginFileTypeIconIndex(theme, 'README.md')).not.toBe(languageIcons.md)

    // Light-mode visibility: .hcl uses dark slate (#455a64) and .editorconfig uses crisp settings gear.
    const hclIndex = getPluginFileTypeIconIndex(theme, 'infra/main.hcl')
    const editorConfigIndex = getPluginFileTypeIconIndex(theme, '.editorconfig')
    expect(hclIndex).not.toBeNull()
    expect(editorConfigIndex).not.toBeNull()
    expect(BUILT_IN_MATERIAL_ICON_SVGS[hclIndex!]).toContain('#455a64')
    expect(BUILT_IN_MATERIAL_ICON_SVGS[editorConfigIndex!]).toContain('#42a5f5')
  })

  it('keeps exact-name then longest-extension precedence for plugin icon themes', () => {
    const pluginTheme: ActivePluginIconTheme = {
      icons: { file: 0 },
      fileNames: { '.env': 1, dockerfile: 2, 'tsconfig.json': 3 },
      fileExtensions: { local: 4, prod: 5, json: 6 },
      folderNames: {},
      folderNamesExpanded: {}
    }

    expect(getPluginFileTypeIconIndex(pluginTheme, '.env')).toBe(1)
    expect(getPluginFileTypeIconIndex(pluginTheme, '.env.local')).toBe(4)
    expect(getPluginFileTypeIconIndex(pluginTheme, 'Dockerfile.prod')).toBe(5)
    expect(getPluginFileTypeIconIndex(pluginTheme, 'tsconfig.web.json')).toBe(6)
    expect(getPluginFileTypeIconIndex(pluginTheme, '.env.unknown')).toBe(0)
  })

  it('bundles the MIT copyright and license text in renderer theme CSS', () => {
    expect(BUILT_IN_MATERIAL_ICON_THEME_LICENSE).toContain('The MIT License (MIT)')
    expect(BUILT_IN_MATERIAL_ICON_THEME_LICENSE).toContain('Copyright (c) 2025 Material Extensions')
    const css = getBuiltInMaterialIconThemeCss(PLUGIN_ICON_ATTRIBUTE)
    expect(css).toContain('Copyright (c) 2025 Material Extensions')
    expect(css).toContain('Permission is hereby granted, free of charge')
  })

  it('distinguishes closed and open folder states for generic and named folders', () => {
    const theme = BUILT_IN_MATERIAL_ICON_THEME
    const genericClosed = getPluginFolderIconIndex(theme, 'misc-dir', false)
    const genericOpen = getPluginFolderIconIndex(theme, 'misc-dir', true)
    expect(genericClosed).toBe(theme.icons.folder)
    expect(genericOpen).toBe(theme.icons['folder-open'])
    expect(genericClosed).not.toBe(genericOpen)

    const srcClosed = getPluginFolderIconIndex(theme, 'project/src', false)
    const srcOpen = getPluginFolderIconIndex(theme, 'project/src/', true)
    expect(srcClosed).not.toBe(genericClosed)
    expect(srcOpen).not.toBe(genericOpen)
    expect(srcClosed).not.toBe(srcOpen)
  })

  it('activates built-in colored icons and switches cleanly back to monochrome', () => {
    const active = activateBuiltInIconTheme()
    expect(useActivePluginIconTheme.getState().theme).toBe(active)
    const style = document.getElementById('orca-plugin-icon-theme')
    expect(style?.textContent).toContain(`[${PLUGIN_ICON_ATTRIBUTE}="0"]`)
    expect(style?.textContent).toBe(getBuiltInMaterialIconThemeCss(PLUGIN_ICON_ATTRIBUTE))
    expect(
      getPluginFileTypeIconIndex(useActivePluginIconTheme.getState().theme, 'main.go')
    ).not.toBeNull()

    activateMonochromeIconTheme()
    expect(useActivePluginIconTheme.getState().theme).toBeNull()
    expect(document.getElementById('orca-plugin-icon-theme')).toBeNull()
    expect(
      getPluginFileTypeIconIndex(useActivePluginIconTheme.getState().theme, 'main.go')
    ).toBeNull()
    expect(
      getPluginFolderIconIndex(useActivePluginIconTheme.getState().theme, 'src', true)
    ).toBeNull()
    expect(getFileTypeIcon('main.go')).toBeDefined()
  })

  it('persists monochrome selection through settings normalization and plugin removal', () => {
    expect(normalizePluginThemeSettings({ pluginIconTheme: MONOCHROME_ICON_THEME })).toEqual({
      pluginIconTheme: 'monochrome'
    })
    expect(normalizePluginThemeSettings({ pluginIconTheme: null })).toEqual({
      pluginIconTheme: null
    })
    expect(normalizePluginThemeSettings({ pluginIconTheme: 'plugin:acme.pack/icons' })).toEqual({
      pluginIconTheme: 'plugin:acme.pack/icons'
    })
    expect(normalizePluginThemeSettings({ pluginIconTheme: 'unknown-value' })).toEqual({
      pluginIconTheme: null
    })

    const removalUpdate = pluginThemeSettingsAfterRemoval(
      {
        theme: 'dark',
        terminalThemeDark: '',
        terminalThemeLight: '',
        pluginAppTheme: null,
        pluginAppThemeLight: null,
        pluginAppThemeDark: null,
        editorThemeLight: null,
        editorThemeDark: null,
        pluginIconTheme: MONOCHROME_ICON_THEME,
        themeBeforePlugin: null,
        terminalPluginPalettes: []
      },
      'acme.pack'
    )
    expect(removalUpdate.pluginIconTheme).toBeUndefined()
  })
})
