// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import DiffViewer from './DiffViewer'

vi.mock('@/lib/editor/monaco/monaco-setup', async () => ({
  monaco: await import('monaco-editor/esm/vs/editor/editor.api.js')
}))

loader.config({ monaco })

const VIEWPORT = { width: 1000, height: 600 }
const resizeObservers: NoopResizeObserver[] = []

class NoopResizeObserver {
  constructor(readonly callback: ResizeObserverCallback) {
    resizeObservers.push(this)
  }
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
const widthReads = new WeakMap<HTMLElement, number>()
const heightReads = new WeakMap<HTMLElement, number>()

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

/** Simulate the first measurement while the editor wrapper has no layout yet, then a visible fixed viewport. */
function nextRead(reads: WeakMap<HTMLElement, number>, element: HTMLElement, size: number): number {
  if (!element.classList.contains('monaco-diff-editor')) {
    return 0
  }
  const previous = reads.get(element) ?? 0
  reads.set(element, previous + 1)
  return previous === 0 ? 0 : size
}

beforeEach(() => {
  installCanvasStub()
  vi.stubGlobal('ResizeObserver', NoopResizeObserver)
  resizeObservers.length = 0
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return nextRead(widthReads, this, VIEWPORT.width)
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return nextRead(heightReads, this, VIEWPORT.height)
    }
  })
  useAppStore.setState({ settings: { ...getDefaultSettings('/fixture') } })
})

afterEach(() => {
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
})

it('lays out both sides by the fixed container on first mount without a resize event', async () => {
  render(
    <DiffViewer
      modelKey="initial-layout-model"
      originalContent={'line 1\noriginal changed\nline 3\n'}
      modifiedContent={'line 1\nmodified changed\nline 3\n'}
      filePath="/repo/src/example.ts"
      relativePath="src/example.ts"
      language="plaintext"
      sideBySide
      allowInlineFallback={false}
    />
  )

  await vi.waitFor(() => {
    expect(document.querySelector('.monaco-diff-editor')).not.toBeNull()
    const editor = monaco.editor.getDiffEditors()[0]
    expect(editor?.getModifiedEditor().getModel()?.getValue()).toContain('modified changed')
    expect(editor?.getModifiedEditor().getLayoutInfo().width).toBeGreaterThan(300)
  })

  const container = document.querySelector('.monaco-diff-editor')
  if (!(container instanceof HTMLElement)) {
    throw new Error('diff editor container missing')
  }
  const originalDom = container.querySelector<HTMLElement>('.editor.original')
  const modifiedDom = container.querySelector<HTMLElement>('.editor.modified')
  if (!originalDom || !modifiedDom) {
    throw new Error('diff editor panes missing')
  }
  const editor = monaco.editor.getDiffEditors()[0]
  const originalWidth = editor.getOriginalEditor().getLayoutInfo().width
  const modifiedWidth = editor.getModifiedEditor().getLayoutInfo().width

  expect(resizeObservers.length).toBeGreaterThan(0)
  expect(originalDom.style.width).not.toBe('5px')
  expect(modifiedDom.style.width).not.toBe('5px')
  expect(Number.parseFloat(originalDom.style.width)).toBeGreaterThan(300)
  expect(Number.parseFloat(modifiedDom.style.width)).toBeGreaterThan(300)
  expect(originalWidth).toBeGreaterThan(300)
  expect(modifiedWidth).toBeGreaterThan(300)
  expect(originalWidth + modifiedWidth).toBeLessThanOrEqual(VIEWPORT.width)
  expect(originalWidth + modifiedWidth).toBeGreaterThan(VIEWPORT.width * 0.8)
  expect(screen.queryByText('Loading...')).toBeNull()
})
