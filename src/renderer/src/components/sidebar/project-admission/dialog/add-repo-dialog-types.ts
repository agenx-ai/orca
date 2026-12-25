import type { ProjectGroup } from '../../../../../../shared/project/groups/project-group-types'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { WslHostWindowsDriveRefusal } from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-windows-drive-refusal'

export type AddRepoDialogStep = 'add' | 'clone' | 'remote' | 'server-path' | 'create' | 'nested'

export type AddRepoProjectGroupChoice = { id: string; label: string }

export type AddProjectMenuAction = 'browse' | 'clone' | 'create'

export type AddRepoDirectoryEntry = {
  id: number
  kind: 'directory'
  path: string
  hostId: ExecutionHostId
  runtimeEnvironmentId: string | null
}

let nextEntryRequestId = 1

export function allocateAddRepoEntryRequestId(): number {
  return nextEntryRequestId++
}

export type AddRepoDialogEntryRequest =
  | AddRepoDirectoryEntry
  | {
      id: number
      kind: 'clone' | 'create' | 'browse-runtime'
      hostId: ExecutionHostId | null
      /** Clone only: prefills the URL. */
      cloneUrl?: string
    }
  | {
      id: number
      kind: 'picked-local-paths'
      paths: readonly string[]
      hostId: ExecutionHostId
    }
  | {
      id: number
      kind: 'picked-wsl-host-path'
      hostId: ExecutionHostId
      path: string
    }
  | {
      id: number
      kind: 'wsl-windows-drive-refusal'
      hostId: ExecutionHostId
      refusal: WslHostWindowsDriveRefusal
    }

export function projectGroupChoices(groups: readonly ProjectGroup[]): AddRepoProjectGroupChoice[] {
  const byId = new Map(groups.map((group) => [group.id, group]))
  const nameCounts = new Map<string, number>()
  const labelCounts = new Map<string, number>()
  for (const { name } of groups) {
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  }
  const labels = groups.map((group) => {
    const sameName = (nameCounts.get(group.name) ?? 0) > 1
    const parent = group.parentGroupId ? byId.get(group.parentGroupId) : undefined
    const context = group.parentPath ?? parent?.parentPath ?? parent?.name
    const label = sameName && context ? `${group.name} (${context})` : group.name
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
    return { id: group.id, label, sameName, context }
  })
  return labels.map(({ id, label, sameName, context }) => ({
    id,
    label:
      sameName && (!context || (labelCounts.get(label) ?? 0) > 1)
        ? `${label} · ${id.slice(-8)}`
        : label
  }))
}

export function defaultProjectGroupNameForPath(path: string): string {
  return (
    path
      .replace(/[\\/]+$/g, '')
      .split(/[\\/]/)
      .findLast(Boolean) ?? path
  )
}

export function createNestedRepoScanId(): string {
  return `nested-repo-scan-${Date.now()}-${Math.random().toString(36).slice(2)}`
}
