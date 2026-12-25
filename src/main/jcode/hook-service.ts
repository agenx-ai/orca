import { existsSync, readFileSync } from 'node:fs'
import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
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
import {
  readTextFileRemote,
  writeTextFileRemoteAtomic
} from '../agent-hooks/installation/remote/hook-text-files-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import {
  applyJcodeManagedHooks,
  parseJcodeHooksTable,
  removeJcodeManagedHooks,
  upgradeJcodeManagedHooks
} from './hook-config'
import { getJcodeManagedScript } from './hook-script'
import {
  getJcodeConfigPath,
  getJcodeLegacyScriptPaths,
  getJcodeManagedCommand,
  getJcodeManagedScriptFileName,
  getJcodeManagedScriptPath,
  getJcodeNativeManagedCommand,
  getJcodePosixManagedScriptFileName,
  getJcodeRemoteConfigPath,
  getJcodeRemoteManagedCommand,
  JCODE_HOOK_EVENTS
} from './hook-settings'
import { buildJcodeHookStatus, readJcodeHooksTable, scanJcodeHooksTable } from './hook-status'

function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export class JcodeHookService {
  getStatus(): AgentHookInstallStatus {
    return buildJcodeHookStatus()
  }

  install(): AgentHookInstallStatus {
    const configPath = getJcodeConfigPath()
    const scriptPath = getJcodeManagedScriptPath()
    const table = readJcodeHooksTable(configPath)
    if (typeof table === 'string') {
      return {
        agent: 'jcode',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        failureKind: table,
        detail: 'Could not parse jcode config.toml [hooks] table'
      }
    }
    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    const command = nativeExePath
      ? getJcodeNativeManagedCommand(nativeExePath)
      : getJcodeManagedCommand(scriptPath)
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getJcodeManagedScript())
    }
    const content = readConfigContent(configPath)
    const edited = applyJcodeManagedHooks(
      content,
      JCODE_HOOK_EVENTS,
      command,
      getJcodeManagedScriptFileName()
    )
    writeConfigContent(configPath, edited.content)
    return this.getStatus()
  }

  // jcode invokes the configured file, so upgrades must refresh existing scripts.
  async refreshManagedScripts(): Promise<void> {
    const configPath = getJcodeConfigPath()
    const scriptPath = getJcodeManagedScriptPath()
    const isManaged = createManagedCommandMatcher(getJcodeManagedScriptFileName())
    const legacyScriptsPresent = await anyHookPathExists(getJcodeLegacyScriptPaths())
    const nativeExecutablePath = getNativeExecutablePath()
    const readManaged = () => {
      const content = readConfigContentOrNull(configPath)
      const table = content === null ? 'read' : parseJcodeHooksTable(content)
      const scan =
        typeof table === 'string'
          ? { any: false, legacy: false }
          : scanJcodeHooksTable(table, isManaged)
      return { content, scan }
    }
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, getJcodeManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || readManaged().scan.any
    })
    // Publishing awaits, so only a read made after it may be written back.
    const { content, scan } = readManaged()
    if (!available || content === null) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getJcodeManagedScript())
      }
      return
    }
    if (!scan.any) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getJcodeManagedScript())
      }
      return
    }
    if (scan.legacy) {
      writeConfigContent(
        configPath,
        upgradeJcodeManagedHooks(
          content,
          getJcodeNativeManagedCommand(nativeExecutablePath),
          isManaged
        )
      )
    }
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    // Remote hook execution assumes POSIX; Windows remotes are unsupported.
    const remoteConfigPath = getJcodeRemoteConfigPath(remoteHome)
    const remoteScriptFileName = getJcodePosixManagedScriptFileName()
    const remoteScriptPath = `${remoteHome.replace(/\/+$/, '')}/.orca/agent-hooks/${remoteScriptFileName}`
    try {
      const body = await readTextFileRemote(sftp, remoteConfigPath)
      const content = body === null ? '' : body
      const parsed = parseJcodeHooksTable(content)
      if (typeof parsed === 'string') {
        return {
          agent: 'jcode',
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: 'Could not parse remote jcode config.toml [hooks] table'
        }
      }
      // Publish the script before config so interrupted installs cannot reference a missing file.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getJcodeManagedScript('posix'))
      const edited = applyJcodeManagedHooks(
        content,
        JCODE_HOOK_EVENTS,
        getJcodeRemoteManagedCommand(remoteScriptPath),
        remoteScriptFileName
      )
      await writeTextFileRemoteAtomic(sftp, remoteConfigPath, edited.content)
      return {
        agent: 'jcode',
        state: edited.userOwnedEvents.length > 0 ? 'partial' : 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail:
          edited.userOwnedEvents.length > 0
            ? `User-owned hooks kept for events: ${edited.userOwnedEvents.join(', ')}`
            : null
      }
    } catch (error) {
      return {
        agent: 'jcode',
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: error instanceof Error ? error.message : String(error)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getJcodeConfigPath()
    const content = readConfigContent(configPath)
    const removed = removeJcodeManagedHooks(content, getJcodeManagedScriptFileName())
    if (removed.changed) {
      writeConfigContent(configPath, removed.content)
    }
    return this.getStatus()
  }
}

export const jcodeHookService = new JcodeHookService()

/** Null when the file exists but cannot be read. */
function readConfigContentOrNull(configPath: string): string | null {
  try {
    return existsSync(configPath) ? readFileSync(configPath, 'utf-8') : ''
  } catch {
    return null
  }
}

function readConfigContent(configPath: string): string {
  return readConfigContentOrNull(configPath) ?? ''
}

// Temp file + rename: a failed write (disk full, crash) must not truncate the user's config.toml.
function writeConfigContent(configPath: string, content: string): void {
  writeHooksJson(configPath, {}, { serialized: content })
}
