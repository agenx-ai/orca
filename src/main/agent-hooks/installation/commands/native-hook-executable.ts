import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, win32 } from 'node:path'
import { installSiblingDir } from '../../../../shared/runtime/install-sibling-require'
import {
  currentWorkerEntryLayout,
  resolveDevCheckoutRoot,
  resolveEntryScriptDir
} from '../../../worker-threads/worker-thread-entry-path'
import { hookPathExists } from '../scripts/hook-path-presence'

export const POSIX_NATIVE_HOOK_EXECUTABLE_NAME = 'orca-agent-hook'
export const WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME = 'orca-agent-hook.exe'

export function getNativeHookExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME
    : POSIX_NATIVE_HOOK_EXECUTABLE_NAME
}

/** Strips the platform script extension and a trailing `-hook`; statusline and tui-state keep their suffixes. */
export function getNativeHookAgent(scriptPath: string): string {
  // win32: these are Windows paths even when the code runs (or is tested) on another host.
  return win32
    .basename(scriptPath)
    .replace(/\.(?:cmd|ps1|sh)$/i, '')
    .replace(/-hook$/i, '')
}

export function getInstalledNativeHookExecutablePath(
  agentHooksDir?: string,
  platform: NodeJS.Platform = process.platform
): string {
  const dir = agentHooksDir ?? join(homedir(), '.orca', 'agent-hooks')
  return join(dir, getNativeHookExecutableName(platform))
}

function bundledNativeHookExecutableCandidates(): string[] {
  const binName = getNativeHookExecutableName()
  const candidates: string[] = []
  const envBin = process.env.ORCA_AGENT_HOOK_BIN?.trim()
  if (
    envBin &&
    (isAbsolute(envBin) || (process.platform === 'win32' && win32.isAbsolute(envBin)))
  ) {
    candidates.push(envBin)
  }
  // CLI builds lack the Electron Process type.
  const resourcesPath =
    'resourcesPath' in process && typeof process.resourcesPath === 'string'
      ? process.resourcesPath
      : undefined
  if (resourcesPath) {
    candidates.push(join(resourcesPath, 'bin', binName))
  }
  const layout = currentWorkerEntryLayout(__dirname)
  const scriptDir = resolveEntryScriptDir() ?? installSiblingDir(dirname(__filename))
  if (scriptDir) {
    candidates.push(join(scriptDir, 'bin', binName), join(scriptDir, binName))
  }
  const execDir = dirname(process.execPath)
  candidates.push(join(execDir, 'bin', binName), join(execDir, binName))
  const moduleOutMainDir =
    basename(layout.moduleDir) === 'chunks' ? dirname(layout.moduleDir) : layout.moduleDir
  candidates.push(
    resolve(moduleOutMainDir, '../../bin', binName),
    resolve(moduleOutMainDir, '../../../bin', binName)
  )
  const checkoutRoot = resolveDevCheckoutRoot(layout)
  if (checkoutRoot) {
    candidates.push(
      join(
        checkoutRoot,
        'native/windows-agent-hook/.build',
        `${process.platform}-${process.arch}`,
        binName
      ),
      join(checkoutRoot, 'native/windows-agent-hook/.build', binName),
      join(checkoutRoot, 'native/windows-agent-hook/target/release', binName)
    )
  }
  return candidates
}

/**
 * Resolves the bundled executable for the current host. CLI hosts may have no bundled binary;
 * dev paths may resolve without a file, so callers still check existence after publishing.
 */
export function resolveBundledNativeHookExecutable(): string | null {
  return bundledNativeHookExecutableCandidates().find((candidate) => existsSync(candidate)) ?? null
}

/** Same lookup for the startup refresh, which must not block the event loop. */
export async function resolveBundledNativeHookExecutableAsync(): Promise<string | null> {
  for (const candidate of bundledNativeHookExecutableCandidates()) {
    if (await hookPathExists(candidate)) {
      return candidate
    }
  }
  return null
}
