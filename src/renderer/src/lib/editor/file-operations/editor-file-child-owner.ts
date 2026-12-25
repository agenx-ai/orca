import type { AppState } from '@/store/types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { HostAuthority } from '../../../../../shared/execution-host/host-authority'
import {
  getRepoExecutionHostId,
  getRepoSshConnectionId,
  parseExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { getFolderFileConnectionOwnerFromState } from '../../workspace/ownership/connection-owner-resolution'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { folderNestedGitOwnerSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import {
  assertEditorFileOperationCurrent,
  getExpectedSshConnectionGeneration,
  getOwnerChangedMessage,
  type EditorFileOperationProvenance
} from './editor-file-operation-provenance'
import {
  assertWorktreeOperationGenerationSnapshotCurrent,
  captureWorktreeOperationGenerationSnapshot
} from '../../workspace/ownership/worktree-operation-generation'
import type { WorktreeOperationRoute } from '../../workspace/ownership/worktree-operation-route'
import { resolveContinuedRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'

export function editorSshBufferGeneration(
  provenance: EditorFileOperationProvenance | undefined
): string | null {
  if (!provenance) {
    return null
  }
  const { authority, route, directSshGeneration, nestedSshGeneration } = provenance.generation
  return parseExecutionHostId(authority?.at ?? route.executionHostId)?.kind === 'ssh'
    ? JSON.stringify([
        directSshGeneration,
        nestedSshGeneration,
        provenance.expectedSshConnectionGeneration
      ])
    : null
}

const framedComparisonProvenance = new WeakSet<EditorFileOperationProvenance>()

function withWindowSshGenerations(
  provenance: EditorFileOperationProvenance,
  current = captureWorktreeOperationGenerationSnapshot(
    provenance.generation.route,
    provenance.generation.authority
  )
): EditorFileOperationProvenance {
  const { directSshGeneration, nestedSshGeneration } = current
  return {
    ...provenance,
    generation: { ...provenance.generation, directSshGeneration, nestedSshGeneration }
  }
}

/** Rebind renderer-local counters without substituting a new pairing or SSH provider epoch. */
export function comparisonProvenanceFromLayout(
  provenance: EditorFileOperationProvenance
): EditorFileOperationProvenance {
  const local = withWindowSshGenerations(provenance)
  framedComparisonProvenance.add(local)
  return local
}

/** A tab retains its owner; a new operation uses that paired host's current session. */
export function captureEditorFileOperationForOwner(
  state: AppState,
  file: { worktreeId: string; filePath?: string },
  provenance: EditorFileOperationProvenance
): EditorFileOperationProvenance {
  const previous = provenance.generation
  const current = captureWorktreeOperationGenerationSnapshot(previous.route, previous.authority)
  const environmentId = previous.route.runtimeEnvironmentId
  const bound = framedComparisonProvenance.has(provenance)
    ? withWindowSshGenerations(provenance, current)
    : provenance
  const captured = {
    ...bound,
    generation: {
      ...bound.generation,
      runtimeConnectionGeneration: current.runtimeConnectionGeneration,
      runtimeSshGeneration: current.runtimeSshGeneration,
      runtimePairingRevision:
        environmentId && previous.runtimePairingRevision !== undefined
          ? resolveContinuedRuntimeEnvironmentRevision(
              environmentId,
              previous.runtimePairingRevision
            )
          : previous.runtimePairingRevision
    }
  }
  if (file.filePath !== undefined) {
    assertEditorFileOwnerCurrent(state, { ...file, filePath: file.filePath }, captured)
  } else {
    assertEditorFileOperationCurrent(state, file.worktreeId, captured)
  }
  return captured
}

export function editorFileChildRoute(repo: Repo | undefined): WorktreeOperationRoute | null {
  if (!repo) {
    return null
  }
  const executionHostId = getRepoExecutionHostId(repo)
  const host = parseExecutionHostId(executionHostId)
  return {
    executionHostId,
    runtimeEnvironmentId: host?.kind === 'runtime' ? host.environmentId : null
  }
}

export function editorFileChildAuthority(repo: Repo | undefined): HostAuthority | undefined {
  const route = editorFileChildRoute(repo)
  if (!route || !repo) {
    return undefined
  }
  const ssh = getRepoSshConnectionId(repo)
  return {
    endpoint: route.runtimeEnvironmentId
      ? { kind: 'environment', environmentId: route.runtimeEnvironmentId }
      : { kind: 'self' },
    at: ssh ? `ssh:${encodeURIComponent(ssh)}` : 'local'
  }
}

/** Validate the captured resource owner without substituting a new child on the same host. */
export function assertEditorFileOwnerCurrent(
  state: AppState,
  file: { worktreeId: string; filePath: string },
  provenance: EditorFileOperationProvenance
): WorktreeOperationRoute {
  if (!provenance.childRepo) {
    return assertEditorFileOperationCurrent(state, file.worktreeId, provenance)
  }
  const scope = parseWorkspaceKey(folderNestedGitOwnerSelector(file.worktreeId))
  const child =
    scope?.type === 'folder'
      ? getFolderFileConnectionOwnerFromState(state, scope.folderWorkspaceId, file.filePath)?.repo
      : undefined
  if (!child || child.id !== provenance.childRepo.id || child.path !== provenance.childRepo.path) {
    throw new Error(getOwnerChangedMessage())
  }
  const route = assertWorktreeOperationGenerationSnapshotCurrent(
    () => state,
    file.worktreeId,
    provenance.generation,
    () => new Error(getOwnerChangedMessage()),
    () => editorFileChildRoute(child),
    () => editorFileChildAuthority(child)
  )
  if (
    getExpectedSshConnectionGeneration(state, route, provenance.generation.authority) !==
    provenance.expectedSshConnectionGeneration
  ) {
    throw new Error(getOwnerChangedMessage())
  }
  return route
}
