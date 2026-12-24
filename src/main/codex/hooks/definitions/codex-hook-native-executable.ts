import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  getInstalledNativeHookExecutablePath,
  getNativeHookExecutableName,
  resolveBundledNativeHookExecutable,
  resolveBundledNativeHookExecutableAsync
} from '../../../agent-hooks/installation/commands/native-hook-executable'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../../../agent-hooks/installation/scripts/native-hook-publish'
import { hookPathExists } from '../../../agent-hooks/installation/scripts/hook-path-presence'
import {
  refreshManagedScriptIfPresent,
  restoreManagedScript
} from '../../../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { writeManagedScript } from '../../../agent-hooks/installation/scripts/managed-hook-script-write'

const WSL_UNC_PATH = /^[\\/]{2}/

const NATIVE_HOOK_COMMAND_EXE =
  /(?:^|[\\/])agent-hooks[\\/]+orca-agent-hook(?:\.exe)?(?=$|[}\s"'])/i

export function isCodexNativeHookCommand(command: string): boolean {
  return NATIVE_HOOK_COMMAND_EXE.test(command)
}

export function isCodexNativeHookExecutableAvailable(): boolean {
  return (
    resolveBundledNativeHookExecutable() !== null ||
    existsSync(getInstalledNativeHookExecutablePath())
  )
}

export function isCodexNativeHookExecutableAvailableAsync(): Promise<boolean> {
  return isNativeHookExecutableAvailable(getInstalledNativeHookExecutablePath())
}

function homeNativeHookExecutablePath(home: string): string | null {
  if (!home || WSL_UNC_PATH.test(home)) {
    return null
  }
  return join(home, '.orca', 'agent-hooks', getNativeHookExecutableName())
}

/** Publishes the shared binary globally and into each host Codex home for ORCA_AGENT_HOOK_ROOT. */
export function installCodexNativeHookExecutable(homes: readonly string[] = []): string | null {
  const globalPath = getInstalledNativeHookExecutablePath()
  const installed = installBundledNativeHookExecutable(globalPath)
  if (!installed) {
    return null
  }
  for (const home of homes) {
    const destination = homeNativeHookExecutablePath(home)
    if (!destination || resolve(destination) === resolve(globalPath)) {
      continue
    }
    try {
      const bytes = readFileSync(resolveBundledNativeHookExecutable() ?? globalPath)
      writeManagedScript(destination, bytes, { moveLockedTargetAside: true })
    } catch {
      if (!existsSync(destination)) {
        return null
      }
    }
  }
  return installed
}

export async function publishCodexNativeHookExecutable(
  homes: readonly string[] = [],
  options: { createMissing: boolean }
): Promise<string | null> {
  const globalPath = getInstalledNativeHookExecutablePath()
  if (!(await publishBundledNativeHookExecutable(globalPath, options))) {
    return null
  }
  for (const home of homes) {
    const destination = homeNativeHookExecutablePath(home)
    // Leftover legacy scripts must not bring back a Codex home the user removed.
    if (
      !destination ||
      resolve(destination) === resolve(globalPath) ||
      !(await hookPathExists(home))
    ) {
      continue
    }
    try {
      const source = await resolveBundledNativeHookExecutableAsync()
      if (source) {
        await publishBundledNativeHookExecutable(destination, options)
      } else {
        const bytes = await readFile(globalPath)
        await (options.createMissing
          ? restoreManagedScript(destination, bytes, { moveLockedTargetAside: true })
          : refreshManagedScriptIfPresent(destination, bytes, { moveLockedTargetAside: true }))
      }
    } catch {
      // Best effort; the global binary still serves this home.
    }
  }
  return globalPath
}
