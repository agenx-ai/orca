import type { editor, IDisposable } from 'monaco-editor'

/** The Monaco diff editor, or a test double carrying the same private revert methods. */
type DiffEditorRevertHost =
  | editor.IStandaloneDiffEditor
  | Partial<Record<(typeof REVERT_METHODS)[number], () => void>>

const REVERT_METHODS = ['revert', 'revertRangeMappings', 'revertFocusedRangeMappings'] as const

/**
 * Prevents Monaco's built-in diff revert commands (inline deleted-line lightbulb or
 * `diffEditor.revert`) from copying an un-converted raw blob into the working tree.
 */
export function blockDiffEditorRevert(
  diffEditor: DiffEditorRevertHost,
  onBlocked: () => void
): IDisposable {
  const saved: { name: string; hadOwn: boolean; descriptor: PropertyDescriptor | undefined }[] = []
  for (const name of REVERT_METHODS) {
    // oxlint-disable-next-line anti-slop/no-reflect-get -- Monaco's revert methods are private and absent from its public typings.
    if (typeof Reflect.get(diffEditor, name) !== 'function') {
      continue
    }
    saved.push({
      name,
      hadOwn: Object.hasOwn(diffEditor, name),
      descriptor: Object.getOwnPropertyDescriptor(diffEditor, name)
    })
    Reflect.set(diffEditor, name, () => {
      onBlocked()
    })
  }
  return {
    dispose: () => {
      for (const { name, hadOwn, descriptor } of saved) {
        if (hadOwn && descriptor) {
          Object.defineProperty(diffEditor, name, descriptor)
        } else {
          Reflect.deleteProperty(diffEditor, name)
        }
      }
    }
  }
}
