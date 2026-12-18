import type { PluginIconThemeRegistration } from '../../../../shared/plugins/artifacts/plugin-icon-theme-artifact'
import materialIconThemeData from './material-icon-theme-data.json'

export type BuiltInIconThemeData = Pick<
  PluginIconThemeRegistration,
  'icons' | 'fileNames' | 'fileExtensions' | 'folderNames' | 'folderNamesExpanded'
> & {
  readonly builtInPrefixFallback: true
}

export const BUILT_IN_MATERIAL_ICON_THEME_LICENSE: string = materialIconThemeData.license

export const BUILT_IN_MATERIAL_ICON_THEME: BuiltInIconThemeData = {
  icons: materialIconThemeData.icons,
  fileNames: materialIconThemeData.fileNames,
  fileExtensions: materialIconThemeData.fileExtensions,
  folderNames: materialIconThemeData.folderNames,
  folderNamesExpanded: materialIconThemeData.folderNamesExpanded,
  builtInPrefixFallback: true
}

export const BUILT_IN_MATERIAL_ICON_SVGS: readonly string[] = materialIconThemeData.svgs

let cachedCssAttribute: string | null = null
let cachedCssText: string | null = null

export function getBuiltInMaterialIconThemeCss(attributeName: string): string {
  if (cachedCssText !== null && cachedCssAttribute === attributeName) {
    return cachedCssText
  }
  const rules = BUILT_IN_MATERIAL_ICON_SVGS.map((svg, index) => {
    const url = `data:image/svg+xml,${encodeURIComponent(svg)}`
    return `[${attributeName}="${index}"]{display:inline-block;background:url("${url}") center / contain no-repeat}`
  })
  cachedCssAttribute = attributeName
  // Why in the stylesheet: keeps the MIT copyright/license notice in renderer and web-client bundles.
  cachedCssText = `/*\n${BUILT_IN_MATERIAL_ICON_THEME_LICENSE}\n*/\n${rules.join('\n')}`
  return cachedCssText
}
