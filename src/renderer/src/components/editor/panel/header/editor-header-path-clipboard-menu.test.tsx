// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'
import EditorPanel from '../../EditorPanel'
import { EditorPanelHeaderPath } from './EditorPanelHeaderPath'
import type * as ContentStateModule from '../../loading/useEditorPanelContentState'
import type * as ReloadFromDiskModule from '../../external-changes/reload-from-disk/useEditorPanelReloadFromDisk'

vi.mock('../../loading/useEditorPanelContentState', async (importOriginal) => ({
  ...(await importOriginal<typeof ContentStateModule>()),
  useEditorPanelContentState: () => ({
    fileContents: {},
    diffContents: {},
    reloadContent: vi.fn()
  })
}))
vi.mock(
  '../../external-changes/reload-from-disk/useEditorPanelReloadFromDisk',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ReloadFromDiskModule>()),
    useEditorPanelReloadFromDisk: () => ({ reloadFromDisk: vi.fn() })
  })
)
vi.mock('../../EditorContent', () => ({
  EditorContent: () => null
}))

const initialAppState = useAppStore.getInitialState()

function seedStore(files: OpenFile[]): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    openFiles: files,
    activeFileId: files[0]?.id ?? null,
    activeTabType: 'editor'
  })
}

function OtherMenu(): React.JSX.Element | null {
  const [open, setOpen] = useState(true)
  useEffect(() => {
    const close = (): void => setOpen(false)
    window.addEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, close)
    return () => window.removeEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, close)
  }, [])
  return open ? <div>Other menu open</div> : null
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(initialAppState, true)
  await setRendererUiLanguage('en')
})

describe('fallback header path clipboard and context menu behavior', () => {
  it('writes the real file path to the clipboard when the fallback path button has no breadcrumb segments', async () => {
    const writeClipboardText = vi.fn(async () => {})
    vi.stubGlobal('api', {
      ui: { writeClipboardText },
      platform: { get: () => ({ platform: 'linux' }) }
    })
    const file = makeOpenFile({
      id: 'fallback-copy-file',
      worktreeId: 'missing-worktree',
      filePath: '/repo/src/app.ts',
      relativePath: 'src/app.ts',
      language: 'typescript',
      mode: 'edit'
    })
    seedStore([file])
    const { container } = render(
      <TooltipProvider>
        <EditorPanel activeFileId={file.id} />
      </TooltipProvider>
    )

    const button = container.querySelector<HTMLButtonElement>('button.editor-header-path')
    if (!button) {
      throw new Error('expected fallback path button')
    }
    expect(button.disabled).toBe(false)
    expect(container.querySelector('nav.editor-header-breadcrumbs')).toBeNull()
    fireEvent.click(button)

    await waitFor(() => {
      expect(writeClipboardText).toHaveBeenCalledWith('/repo/src/app.ts')
      // The toast shows only after the clipboard write settles.
      const toast = container.querySelector('.editor-header-copy-toast')
      expect(toast?.classList.contains('is-visible')).toBe(true)
      expect(toast?.textContent).toBe('File path copied')
    })
  })

  it('shows a static path without breadcrumb dropdown for a virtual tab and closes another open menu when its path menu opens', async () => {
    const file = makeOpenFile({
      id: 'git-graph-tab',
      worktreeId: 'wt-virtual',
      filePath: 'git-graph',
      relativePath: 'git-graph',
      language: 'plaintext',
      mode: 'git-graph'
    })
    seedStore([file])
    render(
      <div>
        <OtherMenu />
        <EditorPanelHeaderPath
          activeFile={file}
          copiedPathVisible={false}
          canShowMarkdownPreview={false}
          onCopyPath={() => {}}
          onOpenMarkdownPreview={() => {}}
        />
      </div>
    )

    expect(screen.getByText('Other menu open')).toBeTruthy()
    const button = document.querySelector<HTMLButtonElement>(
      'button.editor-header-path.editor-header-path--static'
    )
    if (!button) {
      throw new Error('expected static path button')
    }
    expect(button.disabled).toBe(true)
    expect(document.querySelector('nav.editor-header-breadcrumbs')).toBeNull()
    expect(document.querySelectorAll('[data-editor-breadcrumb-segment]')).toHaveLength(0)

    const row = document.querySelector('.editor-header-path-row')
    if (!row) {
      throw new Error('expected header path row')
    }
    await act(async () => {
      fireEvent.contextMenu(row, { clientX: 12, clientY: 16 })
    })

    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy()
    })
    expect(screen.queryByText('Other menu open')).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Copy Path/i })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Copy Relative Path/i })).toBeNull()
  })
})
