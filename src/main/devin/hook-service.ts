import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { upgradeManagedHookEvents } from '../agent-hooks/installation/commands/managed-hook-command-upgrade'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { readTextFileRemote } from '../agent-hooks/installation/remote/hook-text-files-remote'
import { writeHooksJsonRemote } from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import {
  applyDevinManagedHooks,
  getDevinConfigPath,
  getDevinLegacyScriptPaths,
  getDevinManagedCommand,
  getDevinManagedScriptFileName,
  getDevinManagedScriptPath,
  getDevinNativeCommand,
  getDevinPosixManagedScriptFileName,
  getDevinRemoteConfigPath,
  getDevinRemoteManagedCommand,
  removeDevinManagedHooks
} from './hook-settings'
import {
  parseDevinHooksConfigText,
  readDevinHooksSource,
  serializeDevinHooksConfig
} from './hook-config-json'
import { getDevinManagedScript } from './hook-script'
import { buildDevinHookStatus, scanManagedDevinHooks } from './hook-status'

function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export class DevinHookService {
  async refreshManagedScripts(): Promise<void> {
    const configPath = getDevinConfigPath()
    const scriptPath = getDevinManagedScriptPath()
    const isManagedCommand = createManagedCommandMatcher(getDevinManagedScriptFileName())
    const readManaged = () => {
      const source = readDevinHooksSource(configPath)
      if (!source) {
        return null
      }
      const scan = scanManagedDevinHooks(source.config, isManagedCommand)
      return { source, scan }
    }
    const before = readManaged()
    if (!before) {
      await refreshManagedScriptIfPresent(scriptPath, getDevinManagedScript())
      return
    }
    const legacyScriptsPresent = await anyHookPathExists(getDevinLegacyScriptPaths())
    const nativeExecutablePath = getNativeExecutablePath()
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, getDevinManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || before.scan.any
    })
    // Publishing awaits, so only a read made after it may be written back.
    const managed = readManaged()
    if (!available || !managed) {
      await refreshManagedScriptIfPresent(scriptPath, getDevinManagedScript())
      return
    }
    const { source, scan } = managed
    if (!scan.any) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getDevinManagedScript())
      }
      return
    }
    if (scan.legacy) {
      const nextConfig = {
        ...source.config,
        hooks: upgradeManagedHookEvents(
          source.config.hooks ?? {},
          () => getDevinNativeCommand(nativeExecutablePath),
          isManagedCommand
        )
      }
      writeHooksJson(configPath, nextConfig, {
        serialized: serializeDevinHooksConfig(source.text, nextConfig)
      })
    }
  }

  getStatus(): AgentHookInstallStatus {
    return buildDevinHookStatus()
  }

  install(): AgentHookInstallStatus {
    const configPath = getDevinConfigPath()
    const scriptPath = getDevinManagedScriptPath()
    const source = readDevinHooksSource(configPath)
    if (!source) {
      return {
        agent: 'devin',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Devin config.json'
      }
    }

    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    const command = nativeExePath
      ? getDevinNativeCommand(nativeExePath)
      : getDevinManagedCommand(scriptPath)
    const nextConfig = applyDevinManagedHooks(
      source.config,
      command,
      getDevinManagedScriptFileName()
    )
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getDevinManagedScript())
    }
    writeHooksJson(configPath, nextConfig, {
      serialized: serializeDevinHooksConfig(source.text, nextConfig)
    })
    return this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    // Remote hook scripts use POSIX syntax regardless of the local platform.
    const remoteConfigPath = getDevinRemoteConfigPath(remoteHome)
    const remoteScriptFileName = getDevinPosixManagedScriptFileName()
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/${remoteScriptFileName}`
    try {
      const body = await readTextFileRemote(sftp, remoteConfigPath)
      const config =
        body === null ? {} : parseDevinHooksConfigText(body, 'remote Devin config.json')
      if (!config) {
        return {
          agent: 'devin',
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: 'Could not parse remote Devin config.json'
        }
      }

      const command = getDevinRemoteManagedCommand(remoteScriptPath)
      const nextConfig = applyDevinManagedHooks(config, command, remoteScriptFileName)

      // Publish the script before its config so partial installs cannot reference a missing script.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getDevinManagedScript('posix'))
      await writeHooksJsonRemote(sftp, remoteConfigPath, nextConfig, {
        serialized: serializeDevinHooksConfig(body, nextConfig)
      })

      return {
        agent: 'devin',
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return {
        agent: 'devin',
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getDevinConfigPath()
    const source = readDevinHooksSource(configPath)
    if (!source) {
      return {
        agent: 'devin',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not parse Devin config.json'
      }
    }
    const { config: nextConfig, changed } = removeDevinManagedHooks(
      source.config,
      getDevinManagedScriptFileName()
    )
    if (changed) {
      writeHooksJson(configPath, nextConfig, {
        serialized: serializeDevinHooksConfig(source.text, nextConfig)
      })
    }
    return this.getStatus()
  }
}

export const devinHookService = new DevinHookService()
