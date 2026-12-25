import { existsSync } from 'node:fs'
import { posix as pathPosix } from 'node:path'
import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { resolveBundledNativeHookExecutable } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  readTextFileRemote,
  writeTextFileRemoteAtomic
} from '../agent-hooks/installation/remote/hook-text-files-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import {
  applyManagedKimiHooks,
  inspectManagedKimiHooks,
  removeManagedKimiHooks
} from './kimi-hook-config-toml'
import {
  buildKimiHookStatus,
  checkedKimiConfig,
  getKimiConfigPath,
  readConfigToml,
  UNMERGEABLE_CONFIG_DETAIL,
  writeConfigToml
} from './kimi-hook-config-file'
import {
  getKimiLegacyScriptPaths,
  getKimiManagedScript,
  getKimiManagedScriptPath,
  getKimiNativeCommand,
  getKimiNativeExecutablePath,
  getManagedCommand,
  isManagedKimiCommand,
  isManagedKimiLegacyCommand,
  isManagedKimiNativeCommand,
  POSIX_SCRIPT_FILE_NAME
} from './kimi-hook-script'

export { getManagedCommand }

export class KimiHookService {
  async refreshManagedScripts(): Promise<void> {
    const configPath = getKimiConfigPath()
    const scriptPath = getKimiManagedScriptPath()
    const readManaged = () => {
      const config = checkedKimiConfig(configPath, readConfigToml(configPath), 'local')
      if (!('text' in config)) {
        return null
      }
      const legacyManaged = inspectManagedKimiHooks(config.text, isManagedKimiLegacyCommand).present
      return {
        config,
        anyManaged: inspectManagedKimiHooks(config.text, isManagedKimiCommand).present,
        legacyManaged
      }
    }
    const before = readManaged()
    const legacyScriptsPresent = await anyHookPathExists(getKimiLegacyScriptPaths())
    const nativeExecutablePath = getKimiNativeExecutablePath()
    if (!before) {
      await refreshManagedScriptIfPresent(scriptPath, getKimiManagedScript())
      return
    }
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, getKimiManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || before.anyManaged
    })
    // Publishing awaits, so only a read made after it may be written back.
    const managed = readManaged()
    if (!available || !managed) {
      await refreshManagedScriptIfPresent(scriptPath, getKimiManagedScript())
      return
    }
    const { config, anyManaged, legacyManaged } = managed
    if (!anyManaged) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getKimiManagedScript())
      }
      return
    }
    if (legacyManaged) {
      const next = applyManagedKimiHooks(
        config.text,
        getKimiNativeCommand(nativeExecutablePath),
        isManagedKimiCommand
      )
      if (next && next.text !== config.text) {
        writeConfigToml(configPath, next.text)
      }
    }
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getKimiConfigPath()
    const config = checkedKimiConfig(configPath, readConfigToml(configPath), 'local')
    if (!('text' in config)) {
      return config
    }
    const status = buildKimiHookStatus(config.events, configPath)
    if (status.state !== 'installed') {
      return status
    }
    if (
      inspectManagedKimiHooks(config.text, isManagedKimiNativeCommand).present &&
      !existsSync(getKimiNativeExecutablePath())
    ) {
      return {
        ...status,
        state: 'partial',
        detail: 'Managed native hook executable is missing'
      }
    }
    return status
  }

  install(): AgentHookInstallStatus {
    const configPath = getKimiConfigPath()
    const config = checkedKimiConfig(configPath, readConfigToml(configPath), 'local')
    if (!('text' in config)) {
      return config
    }
    const scriptPath = getKimiManagedScriptPath()
    const nativeExecutablePath = getKimiNativeExecutablePath()
    const nativeAvailable =
      resolveBundledNativeHookExecutable() !== null || existsSync(nativeExecutablePath)
    let next = applyManagedKimiHooks(
      config.text,
      nativeAvailable ? getKimiNativeCommand(nativeExecutablePath) : getManagedCommand(scriptPath),
      isManagedKimiCommand
    )
    const installedNative =
      next?.installed && nativeAvailable
        ? installBundledNativeHookExecutable(nativeExecutablePath)
        : null
    if (next?.installed && nativeAvailable && !installedNative) {
      // Binary copy failed: fall back to the legacy script so config.toml never points at a missing executable.
      next = applyManagedKimiHooks(config.text, getManagedCommand(scriptPath), isManagedKimiCommand)
    }
    if (next?.installed && !installedNative) {
      // Write the script first so config.toml never points at a missing script.
      writeManagedScript(scriptPath, getKimiManagedScript())
    }
    // A refused merge still writes the repaired text that drops a stale duplicate block.
    if (next) {
      writeConfigToml(configPath, next.text)
    }
    if (!next?.installed) {
      console.warn(
        `[agent-hooks] Kimi managed hook install failed for ${configPath}: ${UNMERGEABLE_CONFIG_DETAIL}`
      )
      return {
        agent: 'kimi',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: UNMERGEABLE_CONFIG_DETAIL
      }
    }
    return this.getStatus()
  }

  // Remote hooks assume POSIX sh.
  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = pathPosix.join(remoteHome, '.kimi-code', 'config.toml')
    const remoteScriptPath = pathPosix.join(
      remoteHome,
      '.orca',
      'agent-hooks',
      POSIX_SCRIPT_FILE_NAME
    )
    try {
      // Kimi creates config lazily; a missing remote file starts empty.
      const config = checkedKimiConfig(
        remoteConfigPath,
        (await readTextFileRemote(sftp, remoteConfigPath)) ?? '',
        'remote'
      )
      if (!('text' in config)) {
        return config
      }
      const next = applyManagedKimiHooks(
        config.text,
        wrapPosixHookCommand(remoteScriptPath),
        isManagedKimiCommand
      )
      if (!next?.installed) {
        if (next) {
          await writeTextFileRemoteAtomic(sftp, remoteConfigPath, next.text)
        }
        throw new Error(UNMERGEABLE_CONFIG_DETAIL)
      }
      // Write the script first so config.toml never points at a missing script.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getKimiManagedScript('posix'))
      await writeTextFileRemoteAtomic(sftp, remoteConfigPath, next.text)
      return {
        agent: 'kimi',
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return {
        agent: 'kimi',
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getKimiConfigPath()
    const config = checkedKimiConfig(configPath, readConfigToml(configPath), 'local')
    if (!('text' in config)) {
      return config
    }
    const { text: nextText, changed } = removeManagedKimiHooks(config.text, isManagedKimiCommand)
    if (changed) {
      writeConfigToml(configPath, nextText)
    }
    return this.getStatus()
  }
}

export const kimiHookService = new KimiHookService()
