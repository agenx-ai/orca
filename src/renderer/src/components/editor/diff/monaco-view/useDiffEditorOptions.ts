import { useMemo } from 'react'
import type { editor } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import { monacoTypographyOptions } from '@/lib/editor/appearance/editor-typography'
import { useEditorTypography } from '@/lib/editor/appearance/use-editor-typography'
import { PLUGIN_SYNTAX_EDITOR_OPTIONS } from '@/lib/monaco-languages/plugin-syntax-editor-options'
import { diffEditorScrollbarOptions } from './diff-editor-scrollbar-options'
import { buildDiffEditorWhitespaceOptions } from './diff-editor-whitespace-options'
import { buildDiffEditorWordWrapOptions } from './diff-editor-word-wrap-options'
import { buildDiffEditorHideUnchangedOptions } from './diff-editor-hide-unchanged-options'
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
  const diffShowWhitespace = useAppStore((s) => s.settings?.diffShowWhitespace)
  const diffCollapseUnchangedRegions = useAppStore((s) => s.settings?.diffCollapseUnchangedRegions)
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
      padding: { top: 0 },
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
