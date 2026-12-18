// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { EditorDiffNavigationControls } from '../../panel/header/EditorDiffNavigationControls'
import DiffViewer from './DiffViewer'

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

function visibleDiffText(): string {
  return (document.querySelector('.monaco-diff-editor')?.textContent ?? '').replace(/\u00a0/g, ' ')
}

function makeLongUnchangedDiff(): { original: string; modified: string; hiddenMarker: string } {
  const lines = Array.from({ length: 30 }, (_, index) => `unchanged line ${index + 1}`)
  const original = [...lines.slice(0, 14), 'original changed line', ...lines.slice(15)].join('\n')
  const modified = [...lines.slice(0, 14), 'modified changed line', ...lines.slice(15)].join('\n')
  return { original, modified, hiddenMarker: 'unchanged line 4' }
}

function installClipboardStub(): void {
  vi.spyOn(navigator.clipboard, 'write').mockImplementation(async (items) => {
    for (const item of items) {
      for (const type of item.types) {
        try {
          await item.getType(type)
        } catch {
          // The WebKit workaround cancels its previous pending write on the next click.
        }
      }
    }
  })
}

beforeEach(() => {
  installCanvasStub()
  installClipboardStub()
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

async function mountViewer() {
  const { original, modified, hiddenMarker } = makeLongUnchangedDiff()
  render(
    <div>
      <EditorDiffNavigationControls sideBySide={false} onToggleSideBySide={() => {}} />
      <DiffViewer
        modelKey="collapse-unchanged-model"
        originalContent={original}
        modifiedContent={modified}
        filePath="/repo/src/example.ts"
        relativePath="src/example.ts"
        language="plaintext"
        sideBySide={false}
      />
    </div>
  )
  const collapseButton = await screen.findByRole('button', { name: /Collapse unchanged regions/i })
  await vi.waitFor(() => {
    expect(document.querySelector('.monaco-diff-editor')).not.toBeNull()
    expect(
      document.querySelector('.monaco-diff-editor')?.querySelectorAll('.view-line').length
    ).toBeGreaterThan(0)
  })
  return { collapseButton, hiddenMarker }
}

it('toolbar toggle hides unchanged regions with a fold placeholder and restores visible lines when toggled back', async () => {
  const { collapseButton, hiddenMarker } = await mountViewer()

  await vi.waitFor(() => {
    expect(visibleDiffText()).toContain(hiddenMarker)
  })
  expect(document.querySelector('.diff-hidden-lines')).toBeNull()
  expect(collapseButton.getAttribute('aria-pressed')).toBe('false')

  fireEvent.click(collapseButton)

  await vi.waitFor(() => {
    expect(collapseButton.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.diff-hidden-lines-widget, .diff-hidden-lines')).not.toBeNull()
    expect(visibleDiffText()).not.toContain(hiddenMarker)
  })

  fireEvent.click(collapseButton)

  await vi.waitFor(() => {
    expect(collapseButton.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('.diff-hidden-lines-widget, .diff-hidden-lines')).toBeNull()
    expect(visibleDiffText()).toContain(hiddenMarker)
  })
})
