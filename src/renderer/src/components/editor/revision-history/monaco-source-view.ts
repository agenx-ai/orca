import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { FileContent } from '../loading/editor-panel-content-types'
import type { MarkdownRenderMode } from '../markdown/render-mode/markdown-render-mode'
import type { EditorToggleValue } from '../view-mode/EditorViewToggle'

/**
 * Whether the edit surface shows the file in Monaco: loaded text in source view, not a rich,
 * preview, table, notebook, plugin, image, or binary view.
 */
export function isMonacoSourceView(
  file: Pick<OpenFile, 'mode' | 'conflict'>,
  content: FileContent | undefined,
  view: {
    toggle: EditorToggleValue
    isMarkdown: boolean
    markdownRenderMode: MarkdownRenderMode | undefined
  }
): boolean {
  if (
    file.mode !== 'edit' ||
    !content ||
    content.isBinary === true ||
    content.csvPreview !== undefined ||
    content.loadError ||
    file.conflict?.kind === 'conflict-placeholder' ||
    view.toggle.startsWith('plugin-editor:')
  ) {
    return false
  }
  return view.isMarkdown
    ? (view.markdownRenderMode ?? 'source') === 'source'
    : view.toggle === 'edit' || view.toggle === 'source'
}
