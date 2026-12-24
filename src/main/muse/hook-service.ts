import { existsSync, unlinkSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { SFTPWrapper } from 'ssh2'

// Muse allowlists hook environment variables; persist Orca coordinates to preserve attribution.
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import {
  anyHookPathExists,
  hookPathExists
} from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  readTextFileRemote,
  writeTextFileRemoteAtomic
} from '../agent-hooks/installation/remote/hook-text-files-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import {
  buildMuseManagedHooksFile,
  getMuseConfigPath,
  getMuseLegacyScriptPaths,
  getMuseManagedCommand,
  getMuseManagedCommandMatcher,
  getMuseManagedHooksPath,
  getMuseManagedScriptPath,
  getMuseNativeCommand,
  getMuseNativeManagedCommandMatcher,
  getMuseRemoteConfigPath,
  getMuseRemoteManagedCommand,
  getMuseRemoteManagedHooksPath,
  readManagedMuseHookEvents,
  refreshMuseManagedHooksFile
} from './hook-settings'
import {
  hasOrcaEnvVars,
  parseMuseSettingsText,
  readMuseSettingsSource,
  serializeMuseSettings
} from './hook-config-json'
import { getMuseManagedScript } from './hook-script'
import { buildMuseHookStatus, readManagedHooksFile } from './hook-status'

function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

async function managedHooksFileIsNative(): Promise<boolean> {
  const text = await readFile(getMuseManagedHooksPath(), 'utf-8').catch(() => null)
  const parsed = text === null ? null : parseMuseSettingsText(text, 'Orca managed Muse hooks')
  return (
    parsed !== null &&
    readManagedMuseHookEvents(parsed, getMuseNativeManagedCommandMatcher()).size > 0
  )
}

export class MuseHookService {
  private async refreshLegacyManagedScripts(): Promise<void> {
    const present = await refreshManagedScriptIfPresent(
      getMuseManagedScriptPath(),
      getMuseManagedScript()
    )
    if (present && process.platform === 'win32' && !(await managedHooksFileIsNative())) {
      await refreshMuseManagedHooksFile()
    }
  }

  async refreshManagedScripts(): Promise<void> {
    const configPath = getMuseConfigPath()
    const managedHooksPath = getMuseManagedHooksPath()
    const source = readMuseSettingsSource(configPath)
    if (!source) {
      await this.refreshLegacyManagedScripts()
      return
    }
    const pointer =
      typeof source.config.managed_hooks_path === 'string'
        ? source.config.managed_hooks_path
        : undefined
    const managedExists = await hookPathExists(managedHooksPath)
    const managedText = await readFile(managedHooksPath, 'utf-8').catch(() => null)
    const parsed =
      managedText === null ? null : parseMuseSettingsText(managedText, 'Orca managed Muse hooks')
    const anyManaged =
      parsed !== null && readManagedMuseHookEvents(parsed, getMuseManagedCommandMatcher()).size > 0
    const legacyScriptsPresent = await anyHookPathExists(getMuseLegacyScriptPaths())
    const nativeExecutablePath = getNativeExecutablePath()
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await this.refreshLegacyManagedScripts()
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing:
        legacyScriptsPresent || (pointer === managedHooksPath && managedExists && anyManaged)
    })
    if (!available) {
      await this.refreshLegacyManagedScripts()
      return
    }
    if (pointer !== managedHooksPath || !managedExists || !anyManaged) {
      if (legacyScriptsPresent) {
        await this.refreshLegacyManagedScripts()
      }
      return
    }
    await refreshMuseManagedHooksFile(getMuseNativeCommand(nativeExecutablePath))
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getMuseConfigPath()
    const managedHooksPath = getMuseManagedHooksPath()
    const source = readMuseSettingsSource(configPath)
    if (!source) {
      return {
        agent: 'muse',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not read Muse settings.json'
      }
    }
    const pointer =
      typeof source.config.managed_hooks_path === 'string'
        ? source.config.managed_hooks_path
        : undefined
    return buildMuseHookStatus(
      source.config,
      pointer,
      managedHooksPath,
      readManagedHooksFile(managedHooksPath),
      configPath
    )
  }

  install(): AgentHookInstallStatus {
    const configPath = getMuseConfigPath()
    const managedHooksPath = getMuseManagedHooksPath()
    const source = readMuseSettingsSource(configPath)
    if (!source) {
      return {
        agent: 'muse',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not read Muse settings.json'
      }
    }
    const existingPointer =
      typeof source.config.managed_hooks_path === 'string'
        ? source.config.managed_hooks_path
        : undefined
    if (existingPointer !== undefined && existingPointer !== managedHooksPath) {
      return {
        agent: 'muse',
        state: 'not_installed',
        configPath,
        managedHooksPresent: false,
        detail: `managed_hooks_path points at ${existingPointer}; leaving the user's managed hooks untouched`
      }
    }
    const scriptPath = getMuseManagedScriptPath()
    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    const command = nativeExePath
      ? getMuseNativeCommand(nativeExePath)
      : getMuseManagedCommand(scriptPath)
    // Publish script/hooks before settings can point at them.
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getMuseManagedScript())
    }
    writeHooksJson(
      managedHooksPath,
      { hooks: {} },
      {
        serialized: buildMuseManagedHooksFile(command)
      }
    )
    writeHooksJson(configPath, source.config, {
      serialized: serializeMuseSettings(source.text, managedHooksPath)
    })
    return this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = getMuseRemoteConfigPath(remoteHome)
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/muse-hook.sh`
    const remoteManagedHooksPath = getMuseRemoteManagedHooksPath(remoteHome)
    try {
      const body = await readTextFileRemote(sftp, remoteConfigPath)
      const config = body === null ? {} : parseMuseSettingsText(body, 'remote Muse settings.json')
      if (!config) {
        return {
          agent: 'muse',
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: 'Could not parse remote Muse settings.json'
        }
      }
      const existingPointer =
        typeof config.managed_hooks_path === 'string' ? config.managed_hooks_path : undefined
      if (existingPointer !== undefined && existingPointer !== remoteManagedHooksPath) {
        return {
          agent: 'muse',
          state: 'not_installed',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: `managed_hooks_path points at ${existingPointer}; leaving the user's managed hooks untouched`
        }
      }
      const command = getMuseRemoteManagedCommand(remoteScriptPath)
      // Publish script/hooks before settings can point at them.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getMuseManagedScript('posix'))
      await writeTextFileRemoteAtomic(
        sftp,
        remoteManagedHooksPath,
        buildMuseManagedHooksFile(command)
      )
      await writeTextFileRemoteAtomic(
        sftp,
        remoteConfigPath,
        serializeMuseSettings(body, remoteManagedHooksPath)
      )
      return {
        agent: 'muse',
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return {
        agent: 'muse',
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getMuseConfigPath()
    const managedHooksPath = getMuseManagedHooksPath()
    const source = readMuseSettingsSource(configPath)
    if (!source) {
      return {
        agent: 'muse',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not read Muse settings.json'
      }
    }
    // Builds before the env-var cleanup dropped only the pointer; finish those too.
    const pointer = source.config.managed_hooks_path
    if (pointer === managedHooksPath || (pointer === undefined && hasOrcaEnvVars(source.config))) {
      writeHooksJson(configPath, source.config, {
        serialized: serializeMuseSettings(source.text, undefined)
      })
    }
    try {
      if (existsSync(managedHooksPath)) {
        unlinkSync(managedHooksPath)
      }
    } catch {}
    return this.getStatus()
  }
}

export const museHookService = new MuseHookService()
