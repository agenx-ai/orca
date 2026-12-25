// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { DiffContent } from '../loading/editor-panel-content-types'
import { ChangesModeView } from './ChangesModeView'

const diffViewerProps = vi.hoisted((): { current: Record<string, unknown> | null } => ({
  current: null
}))

vi.mock('../diff/monaco-view/DiffViewer', () => ({
  default: (props: Record<string, unknown>) => {
    diffViewerProps.current = props
    return <div data-testid="changes-diff-viewer" />
  }
}))
vi.mock('../../wsl-host-stopped/use-stopped-wsl-host', () => ({
  useWslHostReadOutage: () => null
}))

const file: OpenFile = {
  id: 'wt::edit::a.txt',
  filePath: '/repo/a.txt',
  relativePath: 'a.txt',
  worktreeId: 'wt',
  language: 'plaintext',
  mode: 'edit',
  isDirty: false,
  runtimeEnvironmentId: null
}

afterEach(() => {
  cleanup()
  diffViewerProps.current = null
})

describe('ChangesModeView loadError handling', () => {
  it('renders the load error view instead of DiffViewer when diff loading failed', () => {
    const reloadContent = vi.fn()
    const errorDiff: DiffContent = {
      kind: 'text',
      originalContent: '',
      modifiedContent: 'Error loading diff: git failed',
      originalIsBinary: false,
      modifiedIsBinary: false,
      loadError: 'Error loading diff: git failed'
    }
    render(
      <ChangesModeView
        activeFile={file}
        dc={errorDiff}
        modifiedContent="real file content\n"
        activeConflictEntry={null}
        resolvedLanguage="plaintext"
        sideBySide
        viewStateScopeId="scope"
        diffViewStateKey="key"
        onContentChange={() => {}}
        onSave={async () => true}
        reloadContent={reloadContent}
      />
    )
    expect(screen.queryByTestId('changes-diff-viewer')).toBeNull()
    expect(diffViewerProps.current).toBeNull()
    expect(screen.getByText('Error loading diff: git failed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(reloadContent).toHaveBeenCalledWith(file, { wakeWslDistro: true })
  })

  it('passes real originalConversionFailed through to DiffViewer without loadError spoofing', async () => {
    const okDiff: DiffContent = {
      kind: 'text',
      originalContent: 'raw pointer\n',
      modifiedContent: 'work\n',
      originalIsBinary: false,
      modifiedIsBinary: false,
      originalConversionFailed: true
    }
    render(
      <ChangesModeView
        activeFile={file}
        dc={okDiff}
        modifiedContent="work\n"
        activeConflictEntry={null}
        resolvedLanguage="plaintext"
        sideBySide
        viewStateScopeId="scope"
        diffViewStateKey="key"
        onContentChange={() => {}}
        onSave={async () => true}
      />
    )
    await screen.findByTestId('changes-diff-viewer')
    expect(diffViewerProps.current?.originalConversionFailed).toBe(true)
  })
})
