// @vitest-environment happy-dom
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CancellationToken, languages, Uri } from 'monaco-editor'
import { stubCanvasMeasureText } from '@/test-support/monaco/canvas-measure-text-stub'
import {
  installMergeConflictCodeLens,
  trackConflictCodeLensEditor
} from './monaco-conflict-codelens'

const CONFLICT = [
  'before',
  '<<<<<<< HEAD',
  'ours',
  '||||||| base',
  'original',
  '=======',
  'theirs 1',
  'theirs 2',
  '>>>>>>> feature',
  'after',
  ''
].join('\n')

const disposables: { dispose: () => void }[] = []

beforeEach(() => {
  stubCanvasMeasureText()
})

afterEach(() => {
  for (const disposable of disposables.splice(0)) {
    disposable.dispose()
  }
  vi.restoreAllMocks()
})

function installCapturedCodeLens() {
  const commands = new Map<string, (...args: unknown[]) => void>()
  const providers: languages.CodeLensProvider[] = []
  const facade = Object.assign(Object.create(null), {
    Range: monaco.Range,
    Uri: monaco.Uri,
    editor: Object.assign(Object.create(null), {
      getModel: (uri: Uri) => monaco.editor.getModel(uri),
      registerCommand: (id: string, handler: (...args: unknown[]) => void) => {
        commands.set(id, handler)
        return { dispose: () => {} }
      }
    }),
    languages: Object.assign(Object.create(null), {
      registerCodeLensProvider: (_selector: string, provider: languages.CodeLensProvider) => {
        providers.push(provider)
        return { dispose: () => {} }
      }
    })
  })
  Reflect.apply(installMergeConflictCodeLens, null, [facade])
  const provider = providers[0]
  if (!provider) {
    throw new Error('Expected a registered conflict code lens provider')
  }
  return { commands, provider }
}

const CANCELLATION_TOKEN: CancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: () => {} })
}

/** The installed provider is synchronous; its signature also permits a Thenable. */
function provideLenses(
  provider: languages.CodeLensProvider,
  model: monaco.editor.ITextModel
): languages.CodeLensList {
  const result = provider.provideCodeLenses(model, CANCELLATION_TOKEN)
  if (!result || typeof result !== 'object' || 'then' in result) {
    throw new Error('Expected a synchronous code lens list')
  }
  return result
}

function openModel(content = CONFLICT) {
  const model = monaco.editor.createModel(content, 'plaintext')
  const editor = monaco.editor.create(document.createElement('div'), { model })
  disposables.push({
    dispose: () => {
      editor.dispose()
      model.dispose()
    }
  })
  return { model, editor }
}

describe('conflict code lenses on real Monaco editors', () => {
  it('shows Accept Current, Incoming, and Both only for writable editors', () => {
    const { provider } = installCapturedCodeLens()
    const readOnly = openModel()
    disposables.push(trackConflictCodeLensEditor(readOnly.editor))
    // An explicitly read-only editor on its own model offers no lenses.
    readOnly.editor.updateOptions({ readOnly: true })
    expect(provideLenses(provider, readOnly.model).lenses).toEqual([])

    const writable = openModel()
    disposables.push(trackConflictCodeLensEditor(writable.editor))
    expect(
      provideLenses(provider, writable.model)
        .lenses.map((lens) => lens.command?.title)
        .filter((title): title is string => title !== undefined)
    ).toEqual(['Accept Current Change', 'Accept Incoming Change', 'Accept Both Changes'])
  })

  it.each([
    ['Accept Current Change', 'current', 'before\nours\nafter\n'],
    ['Accept Incoming Change', 'incoming', 'before\ntheirs 1\ntheirs 2\nafter\n'],
    ['Accept Both Changes', 'both', 'before\nours\ntheirs 1\ntheirs 2\nafter\n']
  ] as const)('applies %s to the real model text', (title, choice, expected) => {
    const { commands, provider } = installCapturedCodeLens()
    const { model, editor } = openModel()
    disposables.push(trackConflictCodeLensEditor(editor))
    const lens = provideLenses(provider, model).lenses.find(
      (candidate) => candidate.command?.title === title
    )
    if (!lens?.command) {
      throw new Error(`Expected ${title} lens`)
    }
    expect(lens.command.arguments?.[3]).toBe(choice)
    const command = commands.get(lens.command.id)
    if (!command) {
      throw new Error('Expected the accept command to be registered')
    }
    command(null, ...(lens.command.arguments ?? []))
    expect(model.getValue()).toBe(expected)

    const staleVersion = lens.command.arguments?.[1]
    model.setValue(CONFLICT)
    command(null, lens.command.arguments?.[0], staleVersion, lens.command.arguments?.[2], choice)
    expect(model.getValue()).toBe(CONFLICT)
  })
})
