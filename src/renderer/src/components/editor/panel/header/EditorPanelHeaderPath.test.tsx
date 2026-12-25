// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditorPanelHeaderPath } from './EditorPanelHeaderPath'

function makeFile(overrides: Partial<OpenFile> = {}): OpenFile {
  return {
    id: 'file-1',
    filePath: '/repo/src/app.ts',
    relativePath: 'src/app.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    mode: 'edit',
    isDirty: false,
    ...overrides
  }
}

describe('EditorPanelHeaderPath fallback button', () => {
  const roots: Root[] = []

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop()
      await act(async () => {
        root?.unmount()
      })
    }
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('renders a clickable editor-header-path button in fallback mode when copyText is non-null', async () => {
    const onCopyPath = vi.fn()
    const file = makeFile({
      mode: 'conflict-review',
      filePath: '/repo',
      relativePath: ''
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(
        <EditorPanelHeaderPath
          activeFile={file}
          copiedPathVisible={false}
          canShowMarkdownPreview={false}
          onCopyPath={onCopyPath}
          onOpenMarkdownPreview={vi.fn()}
        />
      )
    })

    const button = container.querySelector<HTMLButtonElement>('button.editor-header-path')
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(false)
    expect(button?.classList.contains('editor-header-path--static')).toBe(false)

    await act(async () => {
      button?.click()
    })
    expect(onCopyPath).toHaveBeenCalledTimes(1)
  })

  it('renders a disabled static button when copyText is null', async () => {
    const onCopyPath = vi.fn()
    const file = makeFile({
      mode: 'git-graph',
      filePath: 'git-graph',
      relativePath: 'git-graph'
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => {
      root.render(
        <EditorPanelHeaderPath
          activeFile={file}
          copiedPathVisible={false}
          canShowMarkdownPreview={false}
          onCopyPath={onCopyPath}
          onOpenMarkdownPreview={vi.fn()}
        />
      )
    })

    const button = container.querySelector<HTMLButtonElement>(
      'button.editor-header-path.editor-header-path--static'
    )
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(true)

    await act(async () => {
      button?.click()
    })
    expect(onCopyPath).not.toHaveBeenCalled()
  })
})
