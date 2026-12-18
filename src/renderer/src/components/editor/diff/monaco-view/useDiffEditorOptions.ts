import { useEffect, useMemo } from 'react'
import type { editor } from 'monaco-editor'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { monacoTypographyOptions } from '@/lib/editor/appearance/editor-typography'
import { useEditorTypography } from '@/lib/editor/appearance/use-editor-typography'
import { PLUGIN_SYNTAX_EDITOR_OPTIONS } from '@/lib/monaco-languages/plugin-syntax-editor-options'
import { diffEditorScrollbarOptions } from './diff-editor-scrollbar-options'
import { buildDiffEditorWhitespaceOptions } from './diff-editor-whitespace-options'
import {
  buildDiffEditorWordWrapOptions,
  syncDiffEditorOriginalWordWrap
} from './diff-editor-word-wrap-options'
import { applyDiffEditorLineNumberOptions } from './diff-editor-line-number-options'
import { buildDiffEditorHideUnchangedOptions } from './diff-editor-hide-unchanged-options'
import { MONACO_TOP_PADDING } from '../../monaco/monaco-surface-insets'
import { monacoFindOptions } from '../../monaco/monaco-find-options'
import { buildEditorUnicodeHighlightOptions } from '../../monaco/editor-unicode-highlight-options'

/** The DiffEditor's options from the viewer's props and the diff settings. */
export function useDiffEditorOptions({
  language,
  editable,
  originalEditable,
  sideBySide,
  allowInlineFallback,
  diffWordWrap,
  disableRevert
}: {
  language: string
  editable?: boolean
  originalEditable?: boolean
  sideBySide: boolean
  allowInlineFallback?: boolean
  diffWordWrap: Parameters<typeof buildDiffEditorWordWrapOptions>[0]
  disableRevert?: boolean
}): editor.IDiffEditorConstructionOptions {
  const diffShowWhitespace = useAppStoreKey('settings', (settings) => settings?.diffShowWhitespace)
  const diffCollapseUnchangedRegions = useAppStoreKey(
    'settings',
    (settings) => settings?.diffCollapseUnchangedRegions
  )
  const diffTypography = useEditorTypography('diff')
  // Why: @monaco-editor/react calls updateOptions whenever this object's identity changes.
  return useMemo<editor.IDiffEditorConstructionOptions>(
    () => ({
      dropIntoEditor: { enabled: false },
      readOnly: !editable,
      originalEditable: Boolean(originalEditable),
      renderSideBySide: sideBySide,
      useInlineViewWhenSpaceIsLimited: allowInlineFallback,
      renderGutterMenu: !disableRevert,
      renderMarginRevertIcon: !disableRevert,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      ...PLUGIN_SYNTAX_EDITOR_OPTIONS,
      ...monacoTypographyOptions(diffTypography),
      lineNumbers: 'on',
      ...buildDiffEditorWordWrapOptions(diffWordWrap),
      ...buildDiffEditorWhitespaceOptions(diffShowWhitespace),
      ...buildDiffEditorHideUnchangedOptions(diffCollapseUnchangedRegions),
      automaticLayout: true,
      renderOverviewRuler: true,
      scrollbar: diffEditorScrollbarOptions,
      padding: MONACO_TOP_PADDING,
      find: monacoFindOptions,
      unicodeHighlight: buildEditorUnicodeHighlightOptions(language)
    }),
    [
      language,
      editable,
      originalEditable,
      sideBySide,
      allowInlineFallback,
      disableRevert,
      diffTypography,
      diffWordWrap,
      diffShowWhitespace,
      diffCollapseUnchangedRegions
    ]
  )
}

export function useDiffPaneLayoutOptions(
  diff: editor.IStandaloneDiffEditor | null,
  sideBySide: boolean,
  wordWrap: boolean | undefined
): void {
  useEffect(() => {
    if (!diff) {
      return
    }
    const lineNumbers = applyDiffEditorLineNumberOptions(diff, sideBySide)
    let wrap: ReturnType<typeof syncDiffEditorOriginalWordWrap> | undefined
    // Monaco applies its inline wrap override after mount when width is known.
    const frame = requestAnimationFrame(() => {
      wrap = syncDiffEditorOriginalWordWrap(diff, wordWrap)
    })
    const cleanup = (): void => {
      cancelAnimationFrame(frame)
      lineNumbers.dispose()
      wrap?.dispose()
    }
    const disposed = diff.onDidDispose(cleanup)
    return () => {
      disposed.dispose()
      cleanup()
    }
  }, [diff, sideBySide, wordWrap])
}
