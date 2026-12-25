import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  resolveBundledNativeHookExecutable,
  resolveBundledNativeHookExecutableAsync
} from '../commands/native-hook-executable'
import {
  currentWorkerEntryLayout,
  resolveDevCheckoutRoot
} from '../../../worker-threads/worker-thread-entry-path'
import { hookPathExists } from './hook-path-presence'
import { refreshManagedScriptIfPresent, restoreManagedScript } from './managed-hook-script-refresh'
import { writeManagedScript } from './managed-hook-script-write'

function holdsBytes(path: string, bytes: Buffer): boolean {
  try {
    return readFileSync(path).equals(bytes)
  } catch {
    return false
  }
}

async function holdsBytesAsync(path: string, bytes: Buffer): Promise<boolean> {
  try {
    return (await readFile(path)).equals(bytes)
  } catch {
    return false
  }
}

/** True when a refresh can use the native executable: bundled here, or already installed. */
export async function isNativeHookExecutableAvailable(destination: string): Promise<boolean> {
  return (
    (await resolveBundledNativeHookExecutableAsync()) !== null ||
    (await hookPathExists(destination))
  )
}

/**
 * Copies the bundled bytes unchanged to preserve Authenticode. `createMissing` is only for
 * callers whose own install proves ownership; a locked or missing copy keeps their fallback.
 * Resolves true only when the destination is usable: an older binary may not know every agent.
 */
export async function publishBundledNativeHookExecutable(
  destination: string,
  options: { createMissing: boolean }
): Promise<boolean> {
  const source = await resolveBundledNativeHookExecutableAsync()
  if (!source) {
    return hookPathExists(destination)
  }
  let bytes: Buffer | null = null
  try {
    bytes = await readFile(source)
    if (!options.createMissing) {
      return await refreshManagedScriptIfPresent(destination, bytes, {
        moveLockedTargetAside: true
      })
    }
    await restoreManagedScript(destination, bytes, { moveLockedTargetAside: true })
    return true
  } catch {
    // Locked executable and aside files can block replacement.
    return bytes !== null && (await holdsBytesAsync(destination, bytes))
  }
}

/** Sync install path; returns the destination when it is usable. */
export function installBundledNativeHookExecutable(destination: string): string | null {
  const source = resolveBundledNativeHookExecutable()
  if (!source) {
    return existsSync(destination) ? destination : null
  }
  let bytes: Buffer | null = null
  try {
    bytes = readFileSync(source)
    writeManagedScript(destination, bytes, { moveLockedTargetAside: true })
    return destination
  } catch {
    // Locked executable and aside files can block replacement.
    return bytes !== null && holdsBytes(destination, bytes) ? destination : null
  }
}

const REMOTE_TARGET = /^[A-Za-z0-9_.-]+$/

/** Bundled POSIX executable for an SFTP remote target, when the client ships that target's template. */
export async function resolveRemoteBundledNativeHookExecutable(
  remoteTarget: string
): Promise<string | null> {
  if (!REMOTE_TARGET.test(remoteTarget)) {
    return null
  }
  const binName = 'orca-agent-hook'
  const candidates: string[] = []
  const resourcesPath =
    'resourcesPath' in process && typeof process.resourcesPath === 'string'
      ? process.resourcesPath
      : undefined
  if (resourcesPath) {
    candidates.push(join(resourcesPath, 'orcad-template', 'targets', remoteTarget, 'bin', binName))
  }
  const checkoutRoot = resolveDevCheckoutRoot(currentWorkerEntryLayout(__dirname))
  if (checkoutRoot) {
    candidates.push(
      join(checkoutRoot, 'out', 'orcad-template', 'targets', remoteTarget, 'bin', binName)
    )
  }
  for (const candidate of candidates.map((path) => resolve(path))) {
    if (await hookPathExists(candidate)) {
      return candidate
    }
  }
  return null
}
