import { existsSync } from 'node:fs'
import type { SFTPWrapper } from 'ssh2'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import {
  hooksJsonErrorStatus,
  readHooksJsonWithRaw
} from '../agent-hooks/installation/configuration/hooks-json-read'
import {
  withHooksJsonPathLock,
  writeHooksJsonAsync
} from '../agent-hooks/installation/configuration/hooks-json-write-async'
import type { HookDefinition } from '../agent-hooks/installation/configuration/hook-config-schema'
import { ConcurrentFileEditError } from '../filesystem/concurrent-file-edit-guard'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import type { ManagedAgentHookScriptRefreshOptions } from '../agent-hooks/installation/managed-agent-hook-registry'
import { ANTIGRAVITY_EVENTS, type AntigravityEvent } from './hook-events'
import {
  getAntigravityHookConfigPath,
  getAntigravityManagedCommand,
  getAntigravityManagedScriptPath,
  getAntigravityNativeCommand,
  getAntigravityPosixManagedCommand
} from './hook-command'
import {
  buildInstalledConfig,
  bundleHasStaleManagedCommand,
  createAntigravityManagedCommandMatcher,
  getAntigravityDefaultTimeoutSeconds,
  getBundle,
  hasManagedCommand,
  indexRawAntigravityBundleFields,
  removeInstalledConfig
} from './hooks-json-bundle'
import { installAntigravityHooksRemote } from './remote-hook-install'
import {
  installLocalAntigravityTuiStateSettings,
  removeLocalAntigravityTuiStateSettings
} from './tui-state-settings'
import {
  refreshAntigravityManagedScripts,
  writeLocalAntigravityManagedScripts
} from './antigravity-native-hook-refresh'

const MAX_INSTALL_CAS_ATTEMPTS = 3

const PARSE_ERROR = 'Could not parse Antigravity hooks.json'

function concurrentEditStatus(
  configPath: string,
  error: ConcurrentFileEditError
): AgentHookInstallStatus {
  return { ...hooksJsonErrorStatus('antigravity', configPath, error.message), failureKind: 'race' }
}

export class AntigravityHookService {
  private getWindowsRuntimePath = (): Promise<string> => Promise.resolve(process.execPath)

  setWindowsRuntimePathProvider(provider: () => Promise<string>): void {
    this.getWindowsRuntimePath = provider
  }

  async refreshManagedScripts(options?: ManagedAgentHookScriptRefreshOptions): Promise<void> {
    await refreshAntigravityManagedScripts(
      options?.resolveWindowsRuntimePath === false ? null : this.getWindowsRuntimePath
    )
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getAntigravityHookConfigPath()
    const scriptPath = getAntigravityManagedScriptPath()
    const { config, raw, unparsable } = readHooksJsonWithRaw(configPath)
    if (!config) {
      return hooksJsonErrorStatus('antigravity', configPath, PARSE_ERROR, unparsable)
    }

    const bundle = getBundle(config)
    const isManagedCommand = createAntigravityManagedCommandMatcher()
    const rawIndex = indexRawAntigravityBundleFields(raw)
    const nativeExePath = getInstalledNativeHookExecutablePath()
    const recognizedCommands = new Set<string>()
    for (const event of ANTIGRAVITY_EVENTS) {
      recognizedCommands.add(getAntigravityNativeCommand(event, nativeExePath))
      recognizedCommands.add(getAntigravityManagedCommand(scriptPath, event))
    }
    const staleManagedPresent = bundleHasStaleManagedCommand(
      bundle,
      isManagedCommand,
      recognizedCommands,
      raw
    )
    const missing: string[] = []
    let presentCount = 0
    let nativePresent = false
    for (const event of ANTIGRAVITY_EVENTS) {
      const definitions = Array.isArray(bundle[event.eventName])
        ? (bundle[event.eventName] as HookDefinition[])
        : []
      const nativeCommand = getAntigravityNativeCommand(event, nativeExePath)
      const legacyCommand = getAntigravityManagedCommand(scriptPath, event)
      const matchedNative = hasManagedCommand(
        definitions,
        nativeCommand,
        rawIndex?.get(event.eventName)
      )
      const matchedLegacy =
        !matchedNative &&
        hasManagedCommand(definitions, legacyCommand, rawIndex?.get(event.eventName))
      if (matchedNative) {
        nativePresent = true
      }
      if (matchedNative || matchedLegacy) {
        presentCount += 1
      } else {
        missing.push(event.eventName)
      }
    }

    const managedHooksPresent = presentCount > 0 || staleManagedPresent
    let state: AgentHookInstallState
    let detail: string | null
    if (missing.length === 0 && !staleManagedPresent) {
      state = 'installed'
      detail = null
    } else if (presentCount === 0 && !staleManagedPresent) {
      state = 'not_installed'
      detail = null
    } else {
      state = 'partial'
      detail =
        missing.length > 0
          ? `Managed hook missing for events: ${missing.join(', ')}`
          : 'Stale managed hook entries need cleanup'
    }
    if (state === 'installed' && nativePresent && !existsSync(nativeExePath)) {
      state = 'partial'
      detail = 'Managed native hook executable is missing'
    }
    return { agent: 'antigravity', state, configPath, managedHooksPresent, detail }
  }

  async install(options?: { shouldContinue?: () => boolean }): Promise<AgentHookInstallStatus> {
    const nativeAvailable = await isNativeHookExecutableAvailable(
      getInstalledNativeHookExecutablePath()
    )
    let runtimePath =
      process.platform === 'win32' && !nativeAvailable
        ? await this.getWindowsRuntimePath()
        : undefined
    // A disable that removed the hooks during the await must not be undone by this write.
    if (options?.shouldContinue && !options.shouldContinue()) {
      return this.getStatus()
    }
    const configPath = getAntigravityHookConfigPath()
    const scriptPath = getAntigravityManagedScriptPath()
    const isManagedCommand = createAntigravityManagedCommandMatcher()
    const defaultTimeout = getAntigravityDefaultTimeoutSeconds()
    const nativeExePath = nativeAvailable
      ? installBundledNativeHookExecutable(getInstalledNativeHookExecutablePath())
      : null
    if (process.platform === 'win32' && !nativeExePath && runtimePath === undefined) {
      runtimePath = await this.getWindowsRuntimePath()
    }
    const commandForEvent = (event: AntigravityEvent): string =>
      nativeExePath
        ? getAntigravityNativeCommand(event, nativeExePath)
        : getAntigravityManagedCommand(scriptPath, event)
    let scriptsWritten = false

    for (let attempt = 0; attempt < MAX_INSTALL_CAS_ATTEMPTS; attempt++) {
      if (options?.shouldContinue && !options.shouldContinue()) {
        return this.getStatus()
      }
      const snapshot = readHooksJsonWithRaw(configPath)
      if (!snapshot.config) {
        return hooksJsonErrorStatus('antigravity', configPath, PARSE_ERROR, snapshot.unparsable)
      }
      if (!scriptsWritten) {
        if (!nativeExePath) {
          writeLocalAntigravityManagedScripts(scriptPath, runtimePath)
        }
        scriptsWritten = true
      }
      buildInstalledConfig(
        snapshot.config,
        commandForEvent,
        isManagedCommand,
        defaultTimeout,
        snapshot.raw
      )
      try {
        await writeHooksJsonAsync(configPath, snapshot.config, {
          expectedRaw: snapshot.raw,
          shouldContinue: options?.shouldContinue
        })
        await installLocalAntigravityTuiStateSettings({
          runtimePath,
          shouldContinue: options?.shouldContinue,
          nativeExePath
        })
        return this.getStatus()
      } catch (error) {
        if (!(error instanceof ConcurrentFileEditError)) {
          throw error
        }
        if (attempt + 1 >= MAX_INSTALL_CAS_ATTEMPTS) {
          return concurrentEditStatus(configPath, error)
        }
      }
    }
    return this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    return await installAntigravityHooksRemote(sftp, remoteHome, getAntigravityPosixManagedCommand)
  }

  async remove(): Promise<AgentHookInstallStatus> {
    const configPath = getAntigravityHookConfigPath()
    const status = await withHooksJsonPathLock(configPath, async () => {
      for (let attempt = 0; attempt < MAX_INSTALL_CAS_ATTEMPTS; attempt++) {
        const snapshot = readHooksJsonWithRaw(configPath)
        if (!snapshot.config) {
          return hooksJsonErrorStatus('antigravity', configPath, PARSE_ERROR, snapshot.unparsable)
        }
        if (snapshot.raw === null || !removeInstalledConfig(snapshot.config, snapshot.raw)) {
          return this.getStatus()
        }
        try {
          await writeHooksJsonAsync(configPath, snapshot.config, { expectedRaw: snapshot.raw })
          return this.getStatus()
        } catch (error) {
          if (error instanceof ConcurrentFileEditError) {
            if (attempt + 1 < MAX_INSTALL_CAS_ATTEMPTS) {
              continue
            }
            return concurrentEditStatus(configPath, error)
          }
          throw error
        }
      }
      return this.getStatus()
    })
    await removeLocalAntigravityTuiStateSettings()
    return status
  }
}

export const antigravityHookService = new AntigravityHookService()
