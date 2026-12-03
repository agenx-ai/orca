import type { editor, IDisposable } from 'monaco-editor'

type RevertMethodName = (typeof REVERT_METHODS)[number]
type RevertModelSnapshot = {
  model: unknown
  versionId: number | null
}
type RevertEditorSide = {
  getModel: () => { getVersionId?: () => number; isDisposed?: () => boolean } | null
}

/** The Monaco diff editor, or a test double carrying the same private revert methods. */
type DiffEditorRevertHost =
  | editor.IStandaloneDiffEditor
  | (Partial<Record<RevertMethodName, (...args: unknown[]) => unknown>> & {
      getOriginalEditor?: () => RevertEditorSide
      getModifiedEditor?: () => RevertEditorSide
    })

const REVERT_METHODS = ['revert', 'revertRangeMappings', 'revertFocusedRangeMappings'] as const

type SavedMethod = {
  name: RevertMethodName
  original: (...args: unknown[]) => unknown
  hadOwn: boolean
  descriptor: PropertyDescriptor | undefined
}

function captureSideModel(side: RevertEditorSide | undefined): RevertModelSnapshot | null {
  const model = side?.getModel()
  if (!model) {
    return null
  }
  return {
    model,
    versionId: typeof model.getVersionId === 'function' ? model.getVersionId() : null
  }
}

function matchesSideModel(
  side: RevertEditorSide | undefined,
  snapshot: RevertModelSnapshot | null
): boolean {
  if (!snapshot) {
    return true
  }
  const model = side?.getModel()
  if (!model || model !== snapshot.model) {
    return false
  }
  if (typeof model.isDisposed === 'function' && model.isDisposed()) {
    return false
  }
  return (
    snapshot.versionId === null ||
    (typeof model.getVersionId === 'function' && model.getVersionId() === snapshot.versionId)
  )
}

function wrapDiffEditorRevertMethods(
  diffEditor: DiffEditorRevertHost,
  createHandler: (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown
): IDisposable {
  const saved: SavedMethod[] = []
  for (const name of REVERT_METHODS) {
    // oxlint-disable-next-line anti-slop/no-reflect-get -- Monaco's revert methods are private and absent from its public typings.
    const current = Reflect.get(diffEditor, name)
    if (typeof current !== 'function') {
      continue
    }
    const method: (...args: unknown[]) => unknown = current
    const original = (...args: unknown[]): unknown => method.call(diffEditor, ...args)
    saved.push({
      name,
      original,
      hadOwn: Object.hasOwn(diffEditor, name),
      descriptor: Object.getOwnPropertyDescriptor(diffEditor, name)
    })
    Reflect.set(diffEditor, name, createHandler(original))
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

/**
 * Prevents Monaco's built-in diff revert commands (inline deleted-line lightbulb or
 * `diffEditor.revert`) from copying an un-converted raw blob or stale baseline into the working tree.
 */
export function blockDiffEditorRevert(
  diffEditor: DiffEditorRevertHost,
  onBlocked: () => void
): IDisposable {
  return wrapDiffEditorRevertMethods(diffEditor, () => () => {
    onBlocked()
  })
}

/**
 * Gates Monaco's built-in diff revert commands behind an async baseline verification, running the
 * original revert only when verification succeeds and neither side's model changed meanwhile.
 */
export function guardDiffEditorRevert(
  diffEditor: DiffEditorRevertHost,
  verify: () => Promise<boolean>,
  onAfterRevert?: () => void
): IDisposable {
  let pending = false
  let disposed = false
  const handle = wrapDiffEditorRevertMethods(
    diffEditor,
    (original) =>
      (...args: unknown[]): void => {
        if (pending || disposed) {
          return
        }
        const originalSide = diffEditor.getOriginalEditor?.()
        const modifiedSide = diffEditor.getModifiedEditor?.()
        const originalSnapshot = captureSideModel(originalSide)
        const modifiedSnapshot = captureSideModel(modifiedSide)
        pending = true
        void verify()
          .then((ok) => {
            if (
              !ok ||
              disposed ||
              !matchesSideModel(originalSide, originalSnapshot) ||
              !matchesSideModel(modifiedSide, modifiedSnapshot)
            ) {
              return
            }
            original(...args)
            onAfterRevert?.()
          })
          .finally(() => {
            pending = false
          })
      }
  )
  return {
    dispose: () => {
      disposed = true
      handle.dispose()
    }
  }
}
