import { useAppStore } from '@/store/index'
import type { FileComparisonSide, OpenFile } from '@/store/slices/editor/types/open-file'
import { getEditorFileLoadFailureContent } from '../external-changes/editor-deleted-file-reload'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import {
  assertEditorFileOwnerCurrent,
  captureEditorFileOperationForOwner
} from '@/lib/editor/file-operations/editor-file-child-owner'
import { editorTabFileAccess } from '@/lib/files/access/local-file-access'
import {
  getExpectedSshConnectionGeneration,
  getOwnerChangedMessage
} from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { captureWorktreeOperationGenerationSnapshot } from '@/lib/workspace/ownership/worktree-operation-generation'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'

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

async function comparisonReadProvenance(side: FileComparisonSide, file: OpenFile, retry: boolean) {
  const previous = file.operationProvenance ?? side.operationProvenance
  const { route, authority } = previous.generation
  const host = parseExecutionHostId(authority?.at ?? route.executionHostId)
  const getState = useAppStore.getState
  if (host?.kind !== 'ssh' || route.runtimeEnvironmentId !== null) {
    return captureEditorFileOperationForOwner(getState(), file, previous)
  }

  const originalEndpoint = comparisonSshEndpoint.get(side)
  if (retry && originalEndpoint !== undefined) {
    if ((await configuredSshEndpoint(host.targetId)) !== originalEndpoint) {
      throw new Error(getOwnerChangedMessage())
    }
    const state = getState()
    const connection = state.sshConnectionStates.get(host.targetId)
    const expectedSshConnectionGeneration = getExpectedSshConnectionGeneration(
      state,
      route,
      authority
    )
    if (connection?.status !== 'connected' || expectedSshConnectionGeneration === undefined) {
      throw new Error(getOwnerChangedMessage())
    }
    const { directSshGeneration } = captureWorktreeOperationGenerationSnapshot(route, authority)
    return captureEditorFileOperationForOwner(state, file, {
      ...previous,
      expectedSshConnectionGeneration,
      generation: { ...previous.generation, directSshGeneration }
    })
  }

  const provenance = captureEditorFileOperationForOwner(getState(), file, previous)
  if (originalEndpoint === undefined) {
    const endpoint = await configuredSshEndpoint(host.targetId).catch(() => undefined)
    assertEditorFileOwnerCurrent(getState(), file, provenance)
    if (endpoint !== undefined) {
      comparisonSshEndpoint.set(side, endpoint)
    }
  }
  return provenance
}

export async function readComparisonSide(side: FileComparisonSide, file: OpenFile, retry: boolean) {
  let connectionId: string | undefined
  try {
    const operationProvenance = await comparisonReadProvenance(side, file, retry)
    const state = useAppStore.getState()
    const context = getEditorFileReadContext(state, { ...file, operationProvenance }, null)
    connectionId = context.connectionId
    const result = await readRuntimeFileContent({
      target: context.target,
      connectionId,
      expectedExternalSshTargetId: connectionId ? context.expectedSshTargetId : undefined,
      filePath: file.filePath,
      relativePath: file.relativePath,
      worktreeId: context.worktreeId,
      access: editorTabFileAccess(state, file),
      wakeWslDistro: true
    })
    assertEditorFileOwnerCurrent(useAppStore.getState(), file, operationProvenance)
    return { content: result, operationProvenance }
  } catch (error) {
    return {
      content: getEditorFileLoadFailureContent(
        useAppStore.getState(),
        side.worktreeId,
        connectionId,
        error
      )
    }
  }
}
