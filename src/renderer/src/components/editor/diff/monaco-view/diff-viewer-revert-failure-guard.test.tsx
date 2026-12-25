// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { setRendererUiLanguage } from '@/i18n/i18n'
import DiffViewer from './DiffViewer'
import type { HunkIndexWriter } from '../hunk-staging/diff-hunk-staging'

vi.mock('@/lib/editor/monaco/monaco-setup', async () => ({
  monaco: await import('monaco-editor/esm/vs/editor/editor.api.js')
}))

loader.config({ monaco })

const VIEWPORT = { width: 900, height: 700 }

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
const originalGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext'
)

function installCanvasStub(): void {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value: (contextId: string) => {
      if (contextId !== '2d') {
        return null
      }
      return new Proxy(
        { measureText: (text: string) => ({ width: text.length * 7 }) },
        {
          get(target, property) {
            if (property in target) {
              return Reflect.get(target, property)
            }
            return () => undefined
          },
          set() {
            return true
          }
        }
      )
    }
  })
}

function createWriter(): HunkIndexWriter {
  const write = vi.fn(async () => false)
  return Object.assign(write, {
    writing: () => false,
    verifyBaseline: vi.fn(async () => false)
  })
}

function findDiffEditor(): monaco.editor.IDiffEditor {
  const editor = monaco.editor.getDiffEditors()[0]
  if (!editor) {
    throw new Error('expected a mounted diff editor')
  }
  return editor
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
  installCanvasStub()
  vi.stubGlobal('ResizeObserver', NoopResizeObserver)
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('monaco-diff-editor') ? VIEWPORT.width : 0
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('monaco-diff-editor') ? VIEWPORT.height : 0
    }
  })
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture'), diffCollapseUnchangedRegions: false }
  })
  useAppStore.setState({
    updateSettings: async (updates: Partial<GlobalSettings>) => {
      const settings = useAppStore.getState().settings
      if (settings) {
        useAppStore.setState({ settings: { ...settings, ...updates } })
      }
    }
  })
})

afterEach(async () => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  monaco.editor.getDiffEditors().forEach((editor) => editor.dispose())
  monaco.editor.getModels().forEach((model) => model.dispose())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalClientWidth) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth)
  }
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight)
  }
  if (originalGetContext) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext)
  }
  document.body.replaceChildren()
  await setRendererUiLanguage('en')
  vi.clearAllMocks()
})

async function mountDiffViewer(props: {
  originalContent: string
  modifiedContent: string
  editable?: boolean
  disableRevert?: boolean
  originalConversionFailed?: boolean
  hunkStaging?: {
    mode: 'unstaged' | 'staged'
    write: HunkIndexWriter
  } | null
}): Promise<monaco.editor.IDiffEditor> {
  render(
    <DiffViewer
      modelKey={`revert-guard-${props.disableRevert ? 'disabled' : 'conversion'}`}
      originalContent={props.originalContent}
      modifiedContent={props.modifiedContent}
      filePath="/repo/src/example.ts"
      relativePath="src/example.ts"
      language="plaintext"
      sideBySide
      editable={props.editable}
      onSave={() => {}}
      disableRevert={props.disableRevert}
      originalConversionFailed={props.originalConversionFailed}
      hunkStaging={props.hunkStaging}
    />
  )
  await vi.waitFor(() => {
    expect(document.querySelector('.monaco-diff-editor')).not.toBeNull()
    expect(
      document.querySelector('.monaco-diff-editor')?.querySelectorAll('.view-line').length
    ).toBeGreaterThan(0)
  })
  return findDiffEditor()
}

describe('lost status entry disables Monaco block controls', () => {
  it('removes the actual Monaco gutter actions, toolbar and revert buttons and blocks built-in revert when disabled', async () => {
    const infoToast = vi.spyOn(toast, 'info').mockImplementation(() => '')
    const diffEditor = await mountDiffViewer({
      originalContent: 'keep\nold line\n',
      modifiedContent: 'keep\nnew line\n',
      editable: true,
      disableRevert: true
    })
    const modified = diffEditor.getModifiedEditor()
    await vi.waitFor(() => {
      expect(Object.hasOwn(diffEditor, 'revertFocusedRangeMappings')).toBe(true)
    })
    expect(modified.getAction('orca.diff.stageSelectedRanges')).toBeNull()
    expect(modified.getAction('orca.diff.revertSelectedRanges')).toBeNull()
    expect(document.querySelectorAll('.monaco-diff-editor .gutter')).toHaveLength(0)
    expect(document.querySelectorAll('.monaco-diff-editor .revertButton')).toHaveLength(0)

    const modifiedModel = modified.getModel()
    if (!modifiedModel) {
      throw new Error('expected modified model')
    }
    const before = modifiedModel.getValue()
    const revert = Reflect.get(diffEditor, 'revertFocusedRangeMappings')
    expect(typeof revert).toBe('function')
    if (typeof revert === 'function') {
      revert.call(diffEditor)
    }
    expect(modifiedModel.getValue()).toBe(before)
    expect(infoToast).toHaveBeenCalledWith('Index has changed, refreshed.')
  })
})

describe('failed checkout conversion blocks every revert path', () => {
  it('offers no selected-range revert action, blocks Monaco built-in revert, and keeps the converted-failed side intact', async () => {
    const errorToast = vi.spyOn(toast, 'error').mockImplementation(() => '')
    const writer = createWriter()
    const diffEditor = await mountDiffViewer({
      originalContent: 'raw pointer\n',
      modifiedContent: 'working tree content\n',
      editable: true,
      originalConversionFailed: true,
      hunkStaging: { mode: 'unstaged', write: writer }
    })
    const modified = diffEditor.getModifiedEditor()
    await vi.waitFor(() => {
      expect(Object.hasOwn(diffEditor, 'revertRangeMappings')).toBe(true)
      expect(modified.getAction('orca.diff.stageSelectedRanges')).not.toBeNull()
    })
    expect(modified.getAction('orca.diff.revertSelectedRanges')).toBeNull()
    expect(document.querySelectorAll('.monaco-diff-editor .gutter')).toHaveLength(0)
    expect(document.querySelectorAll('.monaco-diff-editor .revertButton')).toHaveLength(0)

    modified.setSelection(new monaco.Range(1, 1, 1, 20))
    expect(modified.getSelection()?.startLineNumber).toBe(1)
    const modifiedModel = modified.getModel()
    if (!modifiedModel) {
      throw new Error('expected modified model')
    }
    const before = modifiedModel.getValue()
    for (const method of ['revert', 'revertRangeMappings', 'revertFocusedRangeMappings']) {
      const guarded = Reflect.get(diffEditor, method)
      expect(typeof guarded).toBe('function')
      if (typeof guarded === 'function') {
        guarded.call(diffEditor, [{ modifiedRange: new monaco.Range(1, 1, 1, 20) }])
      }
    }
    expect(modifiedModel.getValue()).toBe(before)
    expect(errorToast).toHaveBeenCalledWith(
      'Git checkout filter failed for this file, so changes cannot be reverted from the diff.'
    )
    expect(writer).not.toHaveBeenCalled()
  })
})
