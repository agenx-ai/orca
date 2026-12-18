// @vitest-environment happy-dom
import { useState, type JSX } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { DiffContent, ReloadContentOptions } from '../loading/editor-panel-content-types'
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

const transientError: DiffContent = {
  kind: 'text',
  originalContent: '',
  modifiedContent: 'Error loading diff: transient read failure',
  originalIsBinary: false,
  modifiedIsBinary: false,
  loadError: 'Error loading diff: transient read failure'
}

const recoveredDiff: DiffContent = {
  kind: 'text',
  originalContent: 'head line\n',
  modifiedContent: 'working line\n',
  originalIsBinary: false,
  modifiedIsBinary: false
}

const workingContent = 'working line\n'

function RetryHarness({
  onReload,
  onContentChange,
  onSave
}: {
  onReload: (file: OpenFile, options?: ReloadContentOptions) => void
  onContentChange: (content: string) => void
  onSave: (content: string) => Promise<boolean>
}): JSX.Element {
  const [diff, setDiff] = useState<DiffContent>(transientError)
  return (
    <ChangesModeView
      activeFile={file}
      dc={diff}
      modifiedContent={workingContent}
      activeConflictEntry={null}
      resolvedLanguage="plaintext"
      sideBySide
      viewStateScopeId="scope"
      diffViewStateKey="key"
      onContentChange={onContentChange}
      onSave={onSave}
      reloadContent={(reloadedFile, options) => {
        onReload(reloadedFile, options)
        setDiff(recoveredDiff)
      }}
    />
  )
}

afterEach(() => {
  cleanup()
  diffViewerProps.current = null
})

describe('load error retry recovery', () => {
  it('restores the diff content and editing actions after clicking Retry on a transient read error', async () => {
    const onReload = vi.fn()
    const onContentChange = vi.fn()
    const onSave = vi.fn(async (_content: string) => true)
    render(<RetryHarness onReload={onReload} onContentChange={onContentChange} onSave={onSave} />)

    expect(screen.queryByTestId('changes-diff-viewer')).toBeNull()
    expect(screen.getByText('Error loading diff: transient read failure')).toBeTruthy()
    expect(screen.getByText('Unable to load file')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(onReload).toHaveBeenCalledTimes(1)
    expect(onReload).toHaveBeenCalledWith(file, { wakeWslDistro: true })
    const viewer = await screen.findByTestId('changes-diff-viewer')
    expect(viewer).toBeTruthy()
    expect(screen.queryByText('Unable to load file')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(diffViewerProps.current).not.toBeNull()
    expect(diffViewerProps.current?.originalContent).toBe('head line\n')
    expect(diffViewerProps.current?.modifiedContent).toBe('working line\n')
    expect(diffViewerProps.current?.editable).toBe(true)
    const renderedOnContentChange = diffViewerProps.current?.onContentChange
    const renderedOnSave = diffViewerProps.current?.onSave
    expect(renderedOnContentChange).toBeTypeOf('function')
    expect(renderedOnSave).toBeTypeOf('function')
    if (typeof renderedOnContentChange !== 'function' || typeof renderedOnSave !== 'function') {
      throw new Error('expected restored diff actions')
    }
    renderedOnContentChange('edited in diff\n')
    expect(onContentChange).toHaveBeenCalledWith('edited in diff\n')
    await expect(renderedOnSave('edited in diff\n')).resolves.toBe(true)
    expect(onSave).toHaveBeenCalledWith('edited in diff\n')
  })
})
