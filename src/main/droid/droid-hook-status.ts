import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import {
  hooksJsonErrorStatus,
  isPlainObject,
  readHooksJsonWithRaw
} from '../agent-hooks/installation/configuration/hooks-json-read'
import { isCrashBlankedFileContent } from '../../shared/file-content/blank-file-content'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { isNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import { readManagedHookEventsFromJson } from '../agent-hooks/installation/configuration/managed-hooks-json-events'
import {
  DROID_EVENTS,
  hasManagedDroidHooks,
  readDroidHooksFile,
  nextDroidHookEvents,
  type DroidHookEvents,
  type DroidHooksFile
} from './droid-hook-config-files'
import { droidFactoryDir } from './droid-factory-dir'
import { getDroidManagedScriptFileName, getDroidNativeExecutablePath } from './droid-hook-script'

export function droidHookError(configPath: string, detail: string): AgentHookInstallStatus {
  return { agent: 'droid', state: 'error', configPath, managedHooksPresent: false, detail }
}

export type DroidConfigFiles = {
  hooksFile: DroidHooksFile
  settingsPath: string
  settings: Record<string, unknown>
  /** settings.json bytes as read; null when absent. A NUL-filled file rebuilt from its .bak must be
   * written even when the hooks are unchanged. */
  settingsRaw: string | null
}

export function readDroidConfigFiles(): DroidConfigFiles | AgentHookInstallStatus {
  const settingsPath = join(droidFactoryDir(), 'settings.json')
  const { raw: settingsRaw, config: settings, unparsable } = readHooksJsonWithRaw(settingsPath)
  const hooksFile = readDroidHooksFile(droidFactoryDir())
  if (!settings) {
    const detail = 'Could not parse Factory settings.json'
    const managedHooksPresent =
      !isCrashBlankedFileContent(hooksFile.raw) &&
      hasManagedDroidHooks(hooksFile.events, getDroidManagedScriptFileName())
    return {
      ...hooksJsonErrorStatus('droid', settingsPath, detail, unparsable),
      managedHooksPresent,
      ...(managedHooksPresent ? { additionalConfigPaths: [hooksFile.path] } : {})
    }
  }
  return { hooksFile, settingsPath, settings, settingsRaw }
}

export type DroidConfigUpdate = {
  /** Null maps mean the file must be left untouched on disk. */
  hooks: DroidHookEvents | null
  settingsHooks: DroidHookEvents | null
  /** The config as it reads after the update is written. */
  next: DroidConfigFiles
}

export function nextDroidConfigFiles(
  files: DroidConfigFiles,
  scriptFileName: string,
  command: string | null
): DroidConfigUpdate {
  const { hooksFile, settings } = files
  const hooks = hooksFile.editable
    ? nextDroidHookEvents(hooksFile.events, scriptFileName, command, 'hooks')
    : null
  const settingsHooks = nextDroidHookEvents(settings.hooks, scriptFileName, command, 'settings')
  return {
    hooks,
    settingsHooks,
    next: {
      ...files,
      hooksFile: { ...hooksFile, events: hooks ?? hooksFile.events },
      settings: { ...settings, hooks: settingsHooks ?? settings.hooks }
    }
  }
}

export function writeDroidConfigFiles(
  files: DroidConfigFiles,
  command: string | null
): DroidConfigFiles {
  const { hooks, settingsHooks, next } = nextDroidConfigFiles(
    files,
    getDroidManagedScriptFileName(),
    command
  )
  // A crash-blanked file was rebuilt from its .bak, so it differs from the disk even when nothing changed.
  if (hooks || (files.hooksFile.editable && isCrashBlankedFileContent(files.hooksFile.raw))) {
    writeHooksJson(files.hooksFile.path, next.hooksFile.events)
  }
  if (settingsHooks || isCrashBlankedFileContent(files.settingsRaw)) {
    writeHooksJson(files.settingsPath, next.settings)
  }
  return next
}

// Names the hooks file when it hides an event Orca cannot add itself to.
function describeUneditableHooksFile(hooksFile: DroidHooksFile, missing: string[]): string | null {
  return !hooksFile.editable &&
    missing.some((eventName) => Object.hasOwn(hooksFile.events, eventName))
    ? `${hooksFile.path} has comments; Orca cannot edit it`
    : null
}

export function buildDroidHookStatus(
  { hooksFile, settingsPath, settings }: DroidConfigFiles,
  scriptFileName: string,
  nativeExecutablePath: string | null
): AgentHookInstallStatus {
  // Droid's merge: each hooks-file key replaces the same settings.json key.
  const effective: DroidHookEvents = {
    ...(isPlainObject(settings.hooks) ? settings.hooks : {}),
    ...hooksFile.events
  }
  const eventNames = DROID_EVENTS.map((event) => event.eventName)
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const present = readManagedHookEventsFromJson({ hooks: effective }, eventNames, isManagedCommand)
  const nativePresent =
    readManagedHookEventsFromJson(
      { hooks: effective },
      eventNames,
      (hookCommand) =>
        typeof hookCommand === 'string' &&
        isManagedCommand(hookCommand) &&
        isNativeHookCommand(hookCommand)
    ).size > 0
  const missing = eventNames.filter((eventName) => !present.has(eventName))
  const presentCount = DROID_EVENTS.length - missing.length
  const hooksFileHasManagedHooks = hasManagedDroidHooks(hooksFile.events, scriptFileName)
  const settingsHasManagedHooks = hasManagedDroidHooks(settings.hooks, scriptFileName)
  // Droid reads hooks.hooksDisabled; the top-level key is a fallback for older Factory settings.
  const hooksDisabled = (effective.hooksDisabled ?? settings.hooksDisabled) === true
  let state: AgentHookInstallState
  let detail: string | null
  // Report hooksDisabled even for partial installs so reinstalling cannot appear to fix it.
  if (missing.length === 0 || presentCount === 0) {
    state = hooksDisabled ? 'partial' : missing.length === 0 ? 'installed' : 'not_installed'
    detail = hooksDisabled ? 'Droid hooks are disabled in Factory settings' : null
  } else {
    state = 'partial'
    detail = hooksDisabled
      ? `Droid hooks are disabled in Factory settings; managed hook missing for events: ${missing.join(', ')}`
      : `Managed hook missing for events: ${missing.join(', ')}`
  }
  const hooksFileProblem = describeUneditableHooksFile(hooksFile, missing)
  if (hooksFileProblem) {
    detail = detail ? `${detail}; ${hooksFileProblem}` : hooksFileProblem
  }
  if (
    state === 'installed' &&
    nativeExecutablePath &&
    nativePresent &&
    !existsSync(nativeExecutablePath)
  ) {
    state = 'partial'
    detail = 'Managed native hook executable is missing'
  }
  return {
    agent: 'droid',
    state,
    configPath: settingsPath,
    ...(hooksFileHasManagedHooks ? { additionalConfigPaths: [hooksFile.path] } : {}),
    managedHooksPresent: settingsHasManagedHooks || hooksFileHasManagedHooks,
    detail
  }
}

export function buildLocalDroidHookStatus(files: DroidConfigFiles): AgentHookInstallStatus {
  return buildDroidHookStatus(
    files,
    getDroidManagedScriptFileName(),
    getDroidNativeExecutablePath()
  )
}
