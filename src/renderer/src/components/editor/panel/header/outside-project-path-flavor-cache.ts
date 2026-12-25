import type { FilesystemPathFlavor } from '../../../../../../shared/file-access/filesystem-path-flavor'
import { browseRuntimeServerDirectory } from '@/runtime/files/reads/runtime-server-directory-browser'

const flavorByEnvironmentId = new Map<string, FilesystemPathFlavor>()
const probeByEnvironmentId = new Map<string, Promise<FilesystemPathFlavor>>()

/** A successfully probed host keeps its flavor for the session; failures stay out of the cache. */
export function cachedOutsideProjectPathFlavor(environmentId: string): FilesystemPathFlavor | null {
  return flavorByEnvironmentId.get(environmentId) ?? null
}

export function probeOutsideProjectPathFlavor(
  environmentId: string
): Promise<FilesystemPathFlavor> {
  const pending = probeByEnvironmentId.get(environmentId)
  if (pending) {
    return pending
  }
  const probe = browseRuntimeServerDirectory(environmentId, '~')
    .then((listing) => {
      flavorByEnvironmentId.set(environmentId, listing.pathFlavor)
      return listing.pathFlavor
    })
    .finally(() => probeByEnvironmentId.delete(environmentId))
  probeByEnvironmentId.set(environmentId, probe)
  return probe
}

export function clearOutsideProjectPathFlavorCache(): void {
  flavorByEnvironmentId.clear()
  probeByEnvironmentId.clear()
}

/** Probes only a dropdown-eligible outside file on a server whose flavor is still unknown. */
export function environmentToProbeForOutsideProjectPathFlavor(args: {
  eligibleForBreadcrumbs: boolean
  outsideProjectPathSupported: boolean
  targetKind: 'local' | 'environment' | null
  environmentId: string | null
  statusPathFlavor: FilesystemPathFlavor | null
}): string | null {
  if (
    !args.eligibleForBreadcrumbs ||
    !args.outsideProjectPathSupported ||
    args.targetKind !== 'environment' ||
    args.environmentId === null ||
    args.statusPathFlavor !== null ||
    cachedOutsideProjectPathFlavor(args.environmentId) !== null
  ) {
    return null
  }
  return args.environmentId
}
