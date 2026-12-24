import { readFile } from 'node:fs/promises'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { parseHooksJsonText } from '../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJsonAsync } from '../agent-hooks/installation/configuration/hooks-json-write-async'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { shouldRepairOrphanedWindowsHookCommand } from '../agent-hooks/installation/commands/windows-guarded-cmd-hook-command'
import { WINDOWS_ANTIGRAVITY_JSON_POST_SCRIPT } from './windows-hook-json-post'
import { WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME } from '../agent-hooks/installation/commands/windows-native-hook-executable'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { publishBundledWindowsNativeHookExecutable } from '../agent-hooks/installation/scripts/windows-native-hook-publish'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import {
  refreshManagedScriptIfPresent,
  restoreManagedScript,
  scriptStillExists
} from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { ANTIGRAVITY_EVENTS, type AntigravityEvent } from './hook-events'
import {
  getAntigravityHookConfigPath,
  getAntigravityLegacyHookFilePaths,
  getAntigravityManagedCommand,
  getAntigravityManagedScriptPath,
  getAntigravityNativeCommand,
  getAntigravityWindowsWrapperScriptPath
} from './hook-command'
import { getManagedScript, getWindowsWrapperScript } from './hook-script'
import {
  bundleHasStaleManagedCommand,
  createAntigravityManagedCommandMatcher,
  getAntigravityDefaultTimeoutSeconds,
  getBundle
} from './hooks-json-bundle'
import { refreshAntigravityHookEntries } from './hook-entry-refresh'
import {
  getAntigravityTuiStateScript,
  getAntigravityTuiStateScriptPath,
  getAntigravityTuiStateSettingsPath,
  hasManagedAntigravityTuiStateSlot,
  refreshLocalAntigravityTuiStateSettings
} from './tui-state-settings'

export function writeLocalAntigravityManagedScripts(
  scriptPath: string,
  runtimePath: string | undefined
): void {
  if (process.platform === 'win32') {
    writeManagedScript(
      getSharedManagedScriptPath('antigravity-hook-post.cjs'),
      WINDOWS_ANTIGRAVITY_JSON_POST_SCRIPT
    )
    // Off the main thread's sync path; until it lands the core uses the Node reader.
    void publishBundledWindowsNativeHookExecutable(
      getSharedManagedScriptPath(WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME),
      { createMissing: true }
    )
  }
  writeManagedScript(scriptPath, getManagedScript('local', runtimePath))
  if (process.platform === 'win32') {
    // Event wrappers avoid nested quoting in cmd.exe hook commands.
    for (const event of ANTIGRAVITY_EVENTS) {
      writeManagedScript(
        getAntigravityWindowsWrapperScriptPath(event),
        getWindowsWrapperScript(event.eventName)
      )
    }
  }
}

async function refreshAntigravityLegacyScripts(
  raw: string | null,
  getWindowsRuntimePath: () => Promise<string>
): Promise<void> {
  const corePresent =
    process.platform !== 'win32' ||
    (await scriptStillExists(getAntigravityManagedScriptPath())) ||
    (await scriptStillExists(getAntigravityTuiStateScriptPath()))
  if (corePresent) {
    const runtimePath = process.platform === 'win32' ? await getWindowsRuntimePath() : undefined
    if (process.platform === 'win32') {
      await restoreManagedScript(
        getSharedManagedScriptPath('antigravity-hook-post.cjs'),
        WINDOWS_ANTIGRAVITY_JSON_POST_SCRIPT
      )
      // Installs from before #41298 lack the native reader the refreshed core prefers.
      await publishBundledWindowsNativeHookExecutable(
        getSharedManagedScriptPath(WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME),
        { createMissing: true }
      )
      for (const event of ANTIGRAVITY_EVENTS) {
        await refreshManagedScriptIfPresent(
          getAntigravityWindowsWrapperScriptPath(event),
          getWindowsWrapperScript(event.eventName)
        )
      }
    }
    await refreshManagedScriptIfPresent(
      getAntigravityManagedScriptPath(),
      getManagedScript('local', runtimePath)
    )
    await refreshManagedScriptIfPresent(
      getAntigravityTuiStateScriptPath(),
      getAntigravityTuiStateScript('local', runtimePath)
    )
  }
  if (raw === null) {
    return
  }
  const availableEvents = new Set<AntigravityEvent>()
  if (corePresent) {
    for (const event of ANTIGRAVITY_EVENTS) {
      if (
        process.platform !== 'win32' ||
        (await scriptStillExists(getAntigravityWindowsWrapperScriptPath(event)))
      ) {
        availableEvents.add(event)
      }
    }
  }
  const configPath = getAntigravityHookConfigPath()
  const serialized = refreshAntigravityHookEntries(
    raw,
    (event, existingCommand) => {
      if (isNativeHookCommand(existingCommand)) {
        return undefined
      }
      if (availableEvents.has(event)) {
        return getAntigravityManagedCommand(getAntigravityManagedScriptPath(), event)
      }
      // Upgrade orphaned unguarded or ReadToEnd-hanging Orca Windows entries in place even after
      // ~/.orca/agent-hooks removal, without touching user-owned paths.
      if (process.platform === 'win32' && shouldRepairOrphanedWindowsHookCommand(existingCommand)) {
        return getAntigravityManagedCommand(getAntigravityManagedScriptPath(), event)
      }
      return undefined
    },
    getAntigravityDefaultTimeoutSeconds()
  )
  if (serialized !== raw) {
    await writeHooksJsonAsync(configPath, {}, { serialized, expectedRaw: raw })
  }
}

export async function refreshAntigravityManagedScripts(
  getWindowsRuntimePath: () => Promise<string>
): Promise<void> {
  const configPath = getAntigravityHookConfigPath()
  const raw = await readFile(configPath, 'utf8').catch(() => null)
  const config = raw === null ? null : parseHooksJsonText(raw)
  const nativeExePath = getInstalledNativeHookExecutablePath()
  if (!(await isNativeHookExecutableAvailable(nativeExePath))) {
    await refreshAntigravityLegacyScripts(raw, getWindowsRuntimePath)
    return
  }
  const tuiSettingsPath = getAntigravityTuiStateSettingsPath()
  const tuiRaw = await readFile(tuiSettingsPath, 'utf8').catch(() => null)
  const tuiConfig = tuiRaw === null ? null : parseHooksJsonText(tuiRaw)
  const hooksManaged =
    raw !== null &&
    config !== null &&
    bundleHasStaleManagedCommand(
      getBundle(config),
      createAntigravityManagedCommandMatcher(),
      new Set(),
      raw
    )
  const tuiManaged = tuiConfig !== null && hasManagedAntigravityTuiStateSlot(tuiConfig)
  const legacyScriptsPresent = await anyHookPathExists(getAntigravityLegacyHookFilePaths())
  const managedStatePresent = legacyScriptsPresent || hooksManaged || tuiManaged
  const available = await publishBundledNativeHookExecutable(nativeExePath, {
    createMissing: managedStatePresent
  })
  if (!available) {
    await refreshAntigravityLegacyScripts(raw, getWindowsRuntimePath)
    return
  }
  if (!hooksManaged && !tuiManaged) {
    // No managed entries reference the old scripts: keep refreshing them as before.
    if (legacyScriptsPresent) {
      await refreshAntigravityLegacyScripts(raw, getWindowsRuntimePath)
    }
    return
  }
  if (raw !== null && config !== null) {
    const serialized = refreshAntigravityHookEntries(
      raw,
      (event) => getAntigravityNativeCommand(event, nativeExePath),
      getAntigravityDefaultTimeoutSeconds()
    )
    if (serialized !== raw) {
      await writeHooksJsonAsync(configPath, {}, { serialized, expectedRaw: raw })
    }
  }
  await refreshLocalAntigravityTuiStateSettings({ nativeExePath })
}
