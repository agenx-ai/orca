import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { listClaudeProfileHomesAsync } from '../../claude-accounts/profiles/claude-profile-homes'
import {
  parseHooksJsonText,
  readHooksJson,
  readHooksJsonWithRaw
} from '../../agent-hooks/installation/configuration/hooks-json-read'
import type { HooksConfig } from '../../agent-hooks/installation/configuration/hook-config-schema'
import { writeHooksJson } from '../../agent-hooks/installation/configuration/hooks-json-write'
import { refreshManagedScriptIfPresent } from '../../agent-hooks/installation/scripts/managed-hook-script-refresh'
import {
  anyHookPathExists,
  hookPathExists
} from '../../agent-hooks/installation/scripts/hook-path-presence'
import {
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../../agent-hooks/installation/scripts/native-hook-publish'
import { getInstalledNativeHookExecutablePath } from '../../agent-hooks/installation/commands/native-hook-executable'
import {
  createManagedCommandMatcher,
  hookDefinitionHasManagedCommand
} from '../../agent-hooks/installation/commands/managed-hook-command-matching'
import { refreshClaudeAgentView } from '../agent-view/agent-view-install'
import { refreshWindowsClaudeHookFiles } from './windows-hook-files'
import { getManagedStatusLineScript } from './statusline-script'
import { getClaudeHookPluginDir, publishClaudeHookPlugin } from './claude-hook-plugin'
import {
  getConfigPath,
  getManagedScriptFileName,
  getManagedScriptPath,
  getStatusLineScriptFileName,
  getStatusLineScriptPath,
  getStatusLineSlotState,
  hasSameManagedHookInvocation
} from './hook-settings'
import { getManagedEventHook, getNativeManagedEventHookForms } from './claude-managed-event-hook'
import { claudeManagedHookForms } from './claude-async-permission-request'
import {
  resolveClaudeManagedHookPlan,
  usesWindowsClaudeHookEntry,
  type ClaudeHookServiceOptions
} from './claude-hook-status'
import {
  configHasManagedHooks,
  getClaudeLegacyHookFilePaths,
  getClaudeLegacyStatusLineFilePaths,
  listClaudeHookConfigPaths,
  upgradeManagedHooksToNative,
  upgradeManagedStatusLineToNative
} from './claude-native-hook-upgrade'

async function refreshLegacyManagedScripts(
  options: ClaudeHookServiceOptions,
  managedScript: () => string
): Promise<void> {
  const scriptPath = getManagedScriptPath(options.settings)
  const payload = managedScript()
  await (usesWindowsClaudeHookEntry(options)
    ? refreshWindowsClaudeHookFiles(scriptPath, payload)
    : refreshManagedScriptIfPresent(scriptPath, payload))
  // Refresh existing statusline scripts without creating new installs.
  await refreshManagedScriptIfPresent(
    getStatusLineScriptPath(options.settings),
    getManagedStatusLineScript('local')
  )
}

export async function refreshClaudeManagedScripts(
  options: ClaudeHookServiceOptions,
  managedScript: () => string
): Promise<void> {
  if (options.agent === 'claude') {
    const profiles = hasAppEnvironment()
      ? await listClaudeProfileHomesAsync(getAppEnvironment().getPath('userData'))
      : []
    for (const configDir of [undefined, ...profiles]) {
      await refreshClaudeAgentView(getConfigPath(options.settings, configDir)).catch(
        (error: unknown) => {
          console.warn('[agent-hooks] Claude agent view refresh failed', error)
        }
      )
    }
  }
  const settings = options.settings
  const scriptPath = getManagedScriptPath(settings)
  const scriptFileName = getManagedScriptFileName(settings)
  const statusLineFileName = getStatusLineScriptFileName(settings)
  const configPaths = await listClaudeHookConfigPaths(options)
  const readConfigStates = () =>
    configPaths.map((configPath) => ({ configPath, snapshot: readHooksJsonWithRaw(configPath) }))
  const isManagedConfig = ({ config }: { config: HooksConfig | null }): boolean =>
    config !== null &&
    (configHasManagedHooks(config, scriptFileName) ||
      getStatusLineSlotState(config, statusLineFileName) === 'managed')
  const observedStates = readConfigStates()
  const legacyScriptsPresent = await anyHookPathExists([
    ...getClaudeLegacyHookFilePaths(options),
    ...getClaudeLegacyStatusLineFilePaths(options)
  ])
  const managedStatePresent =
    legacyScriptsPresent || observedStates.some(({ snapshot }) => isManagedConfig(snapshot))
  const destination = getInstalledNativeHookExecutablePath()
  const bundledAvailable = await isNativeHookExecutableAvailable(destination)
  if (!bundledAvailable) {
    await refreshLegacyManagedScripts(options, managedScript)
    return
  }
  const available = await publishBundledNativeHookExecutable(destination, {
    createMissing: managedStatePresent
  })
  if (!available) {
    await refreshLegacyManagedScripts(options, managedScript)
    return
  }
  // Publishing awaits; everything from this read to the writes below stays synchronous.
  const configStates = readConfigStates()
  if (!configStates.some(({ snapshot }) => isManagedConfig(snapshot))) {
    // Nothing in any config points at Orca hooks: keep refreshing existing legacy scripts.
    if (legacyScriptsPresent) {
      await refreshLegacyManagedScripts(options, managedScript)
    }
    return
  }
  for (const { configPath, snapshot } of configStates) {
    if (snapshot.raw === null || snapshot.config === null) {
      continue
    }
    let next = upgradeManagedHooksToNative(
      snapshot.config,
      (eventName, managedHooks) =>
        getManagedEventHook(eventName, scriptPath, settings, destination, {
          execForm:
            options.agent === 'claude' && managedHooks.some((hook) => Array.isArray(hook.args))
        }),
      (eventName, managedHooks) => {
        const nativeForms = claudeManagedHookForms(
          eventName,
          getNativeManagedEventHookForms(eventName, scriptPath, settings, destination)
        )
        return (
          managedHooks.length > 0 &&
          managedHooks.every((hook) =>
            nativeForms.some((expected) => hasSameManagedHookInvocation(hook, expected))
          )
        )
      },
      scriptFileName,
      process.platform !== 'win32'
    )
    if (options.agent === 'claude') {
      const statusLineUpgrade = upgradeManagedStatusLineToNative(next.config, settings, destination)
      next = {
        config: statusLineUpgrade.config,
        changed: next.changed || statusLineUpgrade.changed
      }
    }
    if (next.changed) {
      writeHooksJson(configPath, next.config)
    }
  }
  if (options.agent === 'claude' && hasAppEnvironment()) {
    const pluginDir = getClaudeHookPluginDir(getAppEnvironment().getPath('userData'))
    if (await hookPathExists(pluginDir)) {
      // The Claude version is unknown here, so keep the events the last install chose.
      const pluginJson = await readFile(join(pluginDir, 'hooks', 'hooks.json'), 'utf8').catch(
        () => ''
      )
      const pluginEvents = Object.keys(parseHooksJsonText(pluginJson)?.hooks ?? {})
      const eventNames =
        pluginEvents.length > 0
          ? pluginEvents
          : resolveClaudeManagedHookPlan(options, {}).install.map(({ eventName }) => eventName)
      const merged = readHooksJson(getConfigPath(settings))?.hooks ?? {}
      const isManagedCommand = createManagedCommandMatcher(scriptFileName)
      publishClaudeHookPlugin(options.agent, () =>
        Object.fromEntries(
          eventNames.map((eventName) => {
            const existing = Array.isArray(merged[eventName])
              ? merged[eventName].filter((definition) =>
                  hookDefinitionHasManagedCommand(definition, isManagedCommand)
                )
              : []
            if (existing.length > 0) {
              return [eventName, existing.slice(-1)]
            }
            return [
              eventName,
              [{ hooks: [getManagedEventHook(eventName, scriptPath, settings, destination)] }]
            ]
          })
        )
      )
    }
  }
}
