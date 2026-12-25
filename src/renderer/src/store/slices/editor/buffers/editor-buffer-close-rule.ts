import type { OpenFile } from '../types/open-file'
import type { EditorBufferViewIndex } from './editor-buffer-views'
import { closingDirtyEditorViews } from './editor-comparison-views'

/** Prompt only on dirty record’s last open view; per-view batch processing prompts once. */
export function needsSavePromptOnClose(
  state: { openFiles: readonly OpenFile[] } & EditorBufferViewIndex,
  viewId: string
): boolean {
  return closingDirtyEditorViews(state, viewId).length > 0
}
