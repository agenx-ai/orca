import type { editor, IDisposable } from 'monaco-editor'
import { MenuId, MenuRegistry } from 'monaco-editor/esm/vs/platform/actions/common/actions.js'
import { CommandsRegistry } from 'monaco-editor/esm/vs/platform/commands/common/commands.js'
import {
  ContextKeyExpr,
  IContextKeyService
} from 'monaco-editor/esm/vs/platform/contextkey/common/contextkey.js'
import { StandaloneServices } from 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js'
import { translate } from '@/i18n/i18n'

/** The modified-model URIs of diff editors that offer Stage in their hunk toolbar. */
const STAGEABLE_URIS_KEY = 'orcaHunkStageUris'

type ContextKey = { set(value: string[]): void }
type ContextKeyService = { createKey(key: string, value: string[]): ContextKey }

const stagers = new Map<editor.IDiffEditor, (content: string) => void>()
let urisKey: ContextKey | null = null
let registered = false

function isContextKeyService(value: unknown): value is ContextKeyService {
  return (
    typeof value === 'object' &&
    value !== null &&
    'createKey' in value &&
    typeof value.createKey === 'function'
  )
}

const modifiedUri = (diffEditor: editor.IDiffEditor): string | undefined =>
  diffEditor.getModel()?.modified.uri.toString()

function publishUris(): void {
  urisKey?.set([...stagers.keys()].flatMap((diffEditor) => modifiedUri(diffEditor) ?? []))
}

/** The toolbar's argument: VS Code's DiffEditorSelectionHunkToolbarContext. */
function runStage(context: unknown): void {
  if (
    typeof context !== 'object' ||
    context === null ||
    !('originalWithModifiedChanges' in context) ||
    typeof context.originalWithModifiedChanges !== 'string' ||
    !('modifiedUri' in context)
  ) {
    return
  }
  const uri = String(context.modifiedUri)
  for (const [diffEditor, stage] of stagers) {
    if (modifiedUri(diffEditor) === uri) {
      stage(context.originalWithModifiedChanges)
      return
    }
  }
}

/**
 * VS Code's diffEditor/gutter/hunk and diffEditor/gutter/selection Stage items, shown beside
 * Monaco's own Revert Block only in the diff editors registered here.
 */
function registerMenus(): void {
  if (registered) {
    return
  }
  registered = true
  const service = StandaloneServices.get(IContextKeyService)
  if (isContextKeyService(service)) {
    urisKey = service.createKey(STAGEABLE_URIS_KEY, [])
  }
  const when = ContextKeyExpr.deserialize(`diffEditorModifiedUri in ${STAGEABLE_URIS_KEY}`)
  const items: [unknown, string, string][] = [
    [
      MenuId.DiffEditorHunkToolbar,
      'orca.diff.stageHunk',
      translate('editor.hunkStaging.stageBlock', 'Stage Block')
    ],
    [
      MenuId.DiffEditorSelectionToolbar,
      'orca.diff.stageSelection',
      translate('editor.hunkStaging.stageSelection', 'Stage Selection')
    ]
  ]
  for (const [menu, id, title] of items) {
    CommandsRegistry.registerCommand(id, (_accessor, context) => runStage(context))
    MenuRegistry.appendMenuItem(menu, {
      command: { id, title, icon: { id: 'add' } },
      when,
      group: 'primary',
      order: 10
    })
  }
}

/** Offers Stage in this diff editor's hunk toolbar; `stage` receives the new index text. */
export function registerHunkStageGutter(
  diffEditor: editor.IStandaloneDiffEditor,
  stage: (content: string) => void
): IDisposable {
  registerMenus()
  stagers.set(diffEditor, stage)
  publishUris()
  const modelChanged = diffEditor.onDidChangeModel(publishUris)
  return {
    dispose: () => {
      modelChanged.dispose()
      stagers.delete(diffEditor)
      publishUris()
    }
  }
}
