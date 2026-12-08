import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import type { FileComparison, FileComparisonSide } from '@/store/slices/editor/types/open-file'
import { editorBufferIdOfView } from '@/store/slices/editor/buffers/editor-buffer-views'
import { editorBufferIdentityOf } from '@/store/slices/editor/buffers/editor-buffer-identity'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import {
  assertEditorFileOwnerCurrent,
  captureEditorFileOperationForOwner
} from '@/lib/editor/file-operations/editor-file-child-owner'
import { editorTabFileAccess } from '@/lib/files/access/local-file-access'
import {
  getExpectedSshConnectionGeneration,
  OWNER_CHANGED_MESSAGE
} from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { captureWorktreeOperationGenerationSnapshot } from '@/lib/workspace/ownership/worktree-operation-generation'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { useTranslate } from '@/i18n/use-translate'
import { DiffViewer } from '../editor-lazy-views'
import { getDiffContentSignature } from '../diff/sections/diff-content-signature'
import { getEditorFileLoadFailureContent } from '../external-changes/editor-deleted-file-reload'
import { EditorFileLoadErrorView } from '../loading/EditorFileLoadErrorView'
import type { FileContent } from '../loading/editor-panel-content-types'

function comparisonDraft(state: AppState, side: FileComparisonSide): string | undefined {
  const identity = editorBufferIdentityOf({ ...side, mode: 'edit' }, state)
  if (!identity) {
    return undefined
  }
  const inWorkspace = new Map<string, string | undefined>()
  const elsewhere = new Map<string, string>()
  for (const file of state.openFiles) {
    const draft = state.editorDrafts[file.id]
    if (
      (draft === undefined && file.worktreeId !== side.worktreeId) ||
      state.editorBufferDetached[file.id]?.retired ||
      editorBufferIdentityOf(file, state)?.key !== identity.key
    ) {
      continue
    }
    const record = editorBufferIdOfView(state, file.id)
    if (file.worktreeId === side.worktreeId) {
      inWorkspace.set(record, draft)
    } else if (draft !== undefined) {
      elsewhere.set(record, draft)
    }
  }
  // Physical matches can be detached into separate buffers with divergent drafts.
  const records = inWorkspace.size > 0 ? inWorkspace : elsewhere
  return records.size === 1 ? records.values().next().value : undefined
}

// The provider epoch changes on reconnect, and the registration alone survives in-place endpoint edits.
const comparisonSshEndpoint = new WeakMap<FileComparisonSide, string>()

async function configuredSshEndpoint(targetId: string): Promise<string | undefined> {
  const target = (await window.api.ssh.listTargets()).find(({ id }) => id === targetId)
  return target?.generation === undefined
    ? undefined
    : JSON.stringify([
        target.generation,
        target.host,
        target.port,
        target.username,
        target.configHost,
        target.jumpHost,
        target.proxyCommand
      ])
}

async function comparisonReadProvenance(side: FileComparisonSide, retry: boolean) {
  const previous = side.operationProvenance
  const { route, authority } = previous.generation
  const host = parseExecutionHostId(authority?.at ?? route.executionHostId)
  const getState = useAppStore.getState
  if (host?.kind !== 'ssh' || route.runtimeEnvironmentId !== null) {
    return captureEditorFileOperationForOwner(getState(), side, previous)
  }

  const originalEndpoint = comparisonSshEndpoint.get(side)
  if (retry && originalEndpoint !== undefined) {
    if ((await configuredSshEndpoint(host.targetId)) !== originalEndpoint) {
      throw new Error(OWNER_CHANGED_MESSAGE)
    }
    const state = getState()
    const connection = state.sshConnectionStates.get(host.targetId)
    const expectedSshConnectionGeneration = getExpectedSshConnectionGeneration(
      state,
      route,
      authority
    )
    if (connection?.status !== 'connected' || expectedSshConnectionGeneration === undefined) {
      throw new Error(OWNER_CHANGED_MESSAGE)
    }
    const { directSshGeneration } = captureWorktreeOperationGenerationSnapshot(route, authority)
    return captureEditorFileOperationForOwner(state, side, {
      ...previous,
      expectedSshConnectionGeneration,
      generation: { ...previous.generation, directSshGeneration }
    })
  }

  const provenance = captureEditorFileOperationForOwner(getState(), side, previous)
  if (originalEndpoint === undefined) {
    const endpoint = await configuredSshEndpoint(host.targetId).catch(() => undefined)
    assertEditorFileOwnerCurrent(getState(), side, provenance)
    if (endpoint !== undefined) {
      comparisonSshEndpoint.set(side, endpoint)
    }
  }
  return provenance
}

async function readComparisonSide(side: FileComparisonSide, retry: boolean): Promise<FileContent> {
  let connectionId: string | undefined
  try {
    const operationProvenance = await comparisonReadProvenance(side, retry)
    const state = useAppStore.getState()
    const context = getEditorFileReadContext(state, { ...side, operationProvenance }, null)
    connectionId = context.connectionId
    const result = await readRuntimeFileContent({
      target: context.target,
      connectionId,
      expectedExternalSshTargetId: connectionId ? context.expectedSshTargetId : undefined,
      filePath: side.filePath,
      relativePath: side.relativePath,
      worktreeId: context.worktreeId,
      access: editorTabFileAccess(state, side),
      wakeWslDistro: true
    })
    assertEditorFileOwnerCurrent(useAppStore.getState(), side, operationProvenance)
    return result
  } catch (error) {
    return getEditorFileLoadFailureContent(
      useAppStore.getState(),
      side.worktreeId,
      connectionId,
      error
    )
  }
}

function useComparisonSide(side: FileComparisonSide, isVisible: boolean) {
  const draft = useAppStore((state) => comparisonDraft(state, side))
  const hasDraft = draft !== undefined
  const [attempt, setAttempt] = useState(0)
  const request = useMemo(() => ({ side, attempt, hasDraft }), [side, attempt, hasDraft])
  const [read, setRead] = useState<{ request: typeof request; content: FileContent }>()
  useEffect(() => {
    if (!isVisible || request.hasDraft || read?.request === request) {
      return
    }
    let disposed = false
    void readComparisonSide(request.side, request.attempt > 0).then((content) => {
      if (!disposed) {
        setRead({ request, content })
      }
    })
    return () => {
      disposed = true
    }
  }, [isVisible, request, read])
  return {
    content: hasDraft
      ? { content: draft, isBinary: false }
      : read?.request === request
        ? read.content
        : undefined,
    retry: () => setAttempt((value) => value + 1)
  }
}

export function EditorFileComparisonSurface({
  comparison,
  fileId,
  viewStateId,
  modelKey,
  isVisible
}: {
  comparison: FileComparison
  fileId: string
  viewStateId: string
  modelKey: string
  isVisible: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const left = useComparisonSide(comparison.left, isVisible)
  const right = useComparisonSide(comparison.right, isVisible)
  const getError = (content: FileContent | undefined): string | undefined =>
    content?.loadError ??
    (content?.isBinary
      ? t(
          'auto.components.editor.EditorContent.8a0898ae4c',
          'Text diff is unavailable for this file.'
        )
      : undefined)
  const leftError = getError(left.content)
  const rightError = getError(right.content)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid grid-cols-2 divide-x divide-border border-b border-border text-xs text-muted-foreground">
        <div title={comparison.left.filePath} className="truncate px-3 py-1.5">
          {t('editor.fileComparison.left', 'Left: {{path}}', {
            path: comparison.left.relativePath
          })}
        </div>
        <div title={comparison.right.filePath} className="truncate px-3 py-1.5">
          {t('editor.fileComparison.right', 'Right: {{path}}', {
            path: comparison.right.relativePath
          })}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {leftError || rightError ? (
          <div className="grid h-full grid-cols-2 divide-x divide-border">
            {(
              [
                ['left', left, leftError],
                ['right', right, rightError]
              ] as const
            ).map(([name, side, error]) => (
              <div className="scrollbar-editor min-w-0 overflow-auto" key={name}>
                {error && (
                  <EditorFileLoadErrorView
                    message={error}
                    code={side.content?.loadErrorCode}
                    worktreeId={comparison[name].worktreeId}
                    onRetry={side.retry}
                    onHostStarted={side.retry}
                  />
                )}
              </div>
            ))}
          </div>
        ) : left.content && right.content ? (
          <DiffViewer
            modelKey={modelKey}
            modelOwnerKey={fileId}
            viewStateId={viewStateId}
            originalModelKey={`${modelKey}:left:${getDiffContentSignature(left.content.content)}`}
            modifiedModelKey={`${modelKey}:right:${getDiffContentSignature(right.content.content)}`}
            originalContent={left.content.content}
            modifiedContent={right.content.content}
            originalFile={comparison.left}
            language={comparison.right.language}
            filePath={comparison.right.filePath}
            relativePath={comparison.right.relativePath}
            sideBySide
            allowInlineFallback={false}
            disableRevert
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            {t('auto.components.editor.EditorContent.c88c73a0d3', 'Loading diff...')}
          </div>
        )}
      </div>
    </div>
  )
}
