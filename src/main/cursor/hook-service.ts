import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import {
  buildManagedCommandDefinition,
  type HookDefinition
} from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  hookDefinitionHasManagedCommand,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'
import {
  hooksJsonErrorStatus,
  readHooksJson,
  readHooksJsonWithRaw
} from '../agent-hooks/installation/configuration/hooks-json-read'
import {
  withoutManagedHooks,
  writeHooksJson
} from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import {
  refreshManagedScriptIfPresent,
  restoreManagedScript,
  scriptStillExists
} from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import {
  readHooksJsonRemote,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { CURSOR_EVENTS, type CursorEvent } from './hook-events'
import {
  getCursorNativeCommand,
  getManagedCommand,
  getManagedScript,
  getPosixShellManagedCommand,
  getWindowsPromptWrapperScript,
  getWindowsPromptWrapperScriptPath,
  isCursorManagedCommand,
  stripManagedCursorHookEntries
} from './hook-script'
import {
  getCursorConfigPath,
  getCursorLegacyScriptPaths,
  getCursorManagedScriptPath,
  getCursorNativeExecutablePath,
  MANAGED_CURSOR_EVENTS,
  previousCursorManagedAsync,
  scanManagedCursorHooks,
  scanManagedEntries,
  upgradeManagedCursorConfig
} from './cursor-hook-config'
import { CURSOR_PARSE_ERROR_DETAIL, getCursorHookStatus } from './cursor-hook-status'

export class CursorHookService {
  private async refreshLegacyScripts(scriptPath: string): Promise<void> {
    if (process.platform === 'win32' && (await scriptStillExists(scriptPath))) {
      await restoreManagedScript(
        getWindowsPromptWrapperScriptPath(scriptPath),
        getWindowsPromptWrapperScript()
      )
    }
    await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
    // Cursor desktop runs these entries without the CLI that gates install(); update only what Orca already owns.
    const scan = await scanManagedEntries(getCursorConfigPath(), scriptPath)
    if (scan.outdated) {
      this.install(scan.events, { onlyOwnedEvents: true })
    }
  }

  async refreshManagedScripts(): Promise<void> {
    const configPath = getCursorConfigPath()
    const scriptPath = getCursorManagedScriptPath()
    const nativeExecutablePath = getCursorNativeExecutablePath()
    const readManaged = () => {
      const config = readHooksJson(configPath)
      const scan = config
        ? scanManagedCursorHooks(config, isCursorManagedCommand)
        : { any: false, legacy: false }
      return { config, scan }
    }
    const legacyScriptsPresent = await anyHookPathExists(getCursorLegacyScriptPaths(scriptPath))
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await this.refreshLegacyScripts(scriptPath)
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || readManaged().scan.any
    })
    // Publishing awaits, so only a read made after it may be written back.
    const { config, scan } = readManaged()
    if (!available || !config) {
      await this.refreshLegacyScripts(scriptPath)
      return
    }
    if (!scan.any) {
      if (legacyScriptsPresent) {
        await this.refreshLegacyScripts(scriptPath)
      }
      return
    }
    const upgraded = upgradeManagedCursorConfig(
      config,
      nativeExecutablePath,
      isCursorManagedCommand
    )
    if (upgraded.changed) {
      writeHooksJson(configPath, upgraded.config)
    }
  }

  getStatus(): AgentHookInstallStatus {
    return getCursorHookStatus()
  }

  install(
    events: readonly CursorEvent[] = CURSOR_EVENTS,
    options: { onlyOwnedEvents?: boolean } = {}
  ): AgentHookInstallStatus {
    const configPath = getCursorConfigPath()
    const scriptPath = getCursorManagedScriptPath()
    const { config, unparsable } = readHooksJsonWithRaw(configPath)
    if (!config) {
      return hooksJsonErrorStatus('cursor', configPath, CURSOR_PARSE_ERROR_DETAIL, unparsable)
    }

    const nativeExePath = installBundledNativeHookExecutable(getCursorNativeExecutablePath())
    const nextHooks = { ...config.hooks }
    const strippedRetired = stripManagedCursorHookEntries(nextHooks, MANAGED_CURSOR_EVENTS)
    let wroteEvent = false

    for (const eventName of events) {
      const command = nativeExePath
        ? getCursorNativeCommand(nativeExePath, eventName)
        : getManagedCommand(scriptPath, eventName)
      const current = Array.isArray(nextHooks[eventName]) ? nextHooks[eventName] : []
      // The refresh scan read the file earlier; skip events the user has since cleared of Orca entries.
      if (
        options.onlyOwnedEvents &&
        !current.some((definition) =>
          hookDefinitionHasManagedCommand(definition, isCursorManagedCommand)
        )
      ) {
        continue
      }
      const asyncFlag = previousCursorManagedAsync(current, isCursorManagedCommand)
      const cleaned = removeManagedCommands(current, isCursorManagedCommand)
      // Cursor requires command directly on the definition.
      const definition: HookDefinition = buildManagedCommandDefinition(command)
      if (asyncFlag !== undefined) {
        definition.async = asyncFlag
      }
      nextHooks[eventName] = [...cleaned, definition]
      wroteEvent = true
    }

    if (options.onlyOwnedEvents && !wroteEvent && !strippedRetired) {
      return this.getStatus()
    }

    // Cursor requires version 1; preserve user-pinned versions.
    const nextConfig: Record<string, unknown> = { ...config, hooks: nextHooks }
    if (nextConfig.version === undefined) {
      nextConfig.version = 1
    }
    const shouldWriteScripts = !options.onlyOwnedEvents || wroteEvent
    if (!nativeExePath && shouldWriteScripts) {
      const scripts: [string, string][] = [[scriptPath, getManagedScript()]]
      if (process.platform === 'win32') {
        scripts.push([
          getWindowsPromptWrapperScriptPath(scriptPath),
          getWindowsPromptWrapperScript()
        ])
      }
      for (const [path, content] of scripts) {
        writeManagedScript(path, content)
      }
    }
    writeHooksJson(configPath, nextConfig)
    return this.getStatus()
  }

  // Remote installs must match local hook behavior while using POSIX paths.
  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = `${remoteHome.replace(/\/$/, '')}/.cursor/hooks.json`
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/cursor-hook.sh`
    try {
      const config = await readHooksJsonRemote(sftp, remoteConfigPath)
      if (!config) {
        return hooksJsonErrorStatus(
          'cursor',
          remoteConfigPath,
          'Could not parse remote Cursor hooks.json'
        )
      }

      const nextHooks = { ...config.hooks }
      stripManagedCursorHookEntries(nextHooks, MANAGED_CURSOR_EVENTS)

      for (const eventName of CURSOR_EVENTS) {
        const command = getPosixShellManagedCommand(remoteScriptPath, eventName)
        const current = Array.isArray(nextHooks[eventName]) ? nextHooks[eventName] : []
        // Remove both schema shapes so repeated installs converge on one entry.
        const cleaned = removeManagedCommands(current, isCursorManagedCommand)
        const definition: HookDefinition = buildManagedCommandDefinition(command)
        nextHooks[eventName] = [...cleaned, definition]
      }

      const nextConfig: Record<string, unknown> = { ...config, hooks: nextHooks }
      if (nextConfig.version === undefined) {
        nextConfig.version = 1
      }

      // Write the POSIX script before config so partial installs cannot reference a missing script.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getManagedScript('posix'))
      await writeHooksJsonRemote(sftp, remoteConfigPath, nextConfig)

      return {
        agent: 'cursor',
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return hooksJsonErrorStatus(
        'cursor',
        remoteConfigPath,
        err instanceof Error ? err.message : String(err)
      )
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getCursorConfigPath()
    const { config, raw, unparsable } = readHooksJsonWithRaw(configPath)
    if (!config) {
      return hooksJsonErrorStatus('cursor', configPath, CURSOR_PARSE_ERROR_DETAIL, unparsable)
    }

    const next = withoutManagedHooks(config, raw, isCursorManagedCommand)
    if (next) {
      writeHooksJson(configPath, next)
    }
    return this.getStatus()
  }
}

export const cursorHookService = new CursorHookService()
