import { basename } from 'node:path'
import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { errorMessage } from '../../shared/errors/error-message'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { upgradeManagedHookEvents } from '../agent-hooks/installation/commands/managed-hook-command-upgrade'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { readTextFileRemote } from '../agent-hooks/installation/remote/hook-text-files-remote'
import { writeHooksJsonRemote } from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  applyZCodeManagedHooks,
  getZCodeLegacyScriptPaths,
  getZCodeManagedCommand,
  getZCodeManagedScriptFileName,
  getZCodeManagedScriptPath,
  getZCodeNativeCommand,
  getZCodePosixManagedScriptFileName,
  getZCodeRemoteAppCliSettingsPath,
  getZCodeRemoteConfigPath,
  getZCodeRemoteManagedCommand,
  readLegacyZCodeHookEvents,
  readManagedZCodeHookEvents,
  readZCodeEventMap,
  removeZCodeManagedHooks
} from './hook-settings'
import {
  serializeZCodeConfig,
  toZCodeConfigSource,
  type ZCodeConfigSource
} from './hook-config-json'
import { getZCodeManagedScript } from './hook-script'
import {
  buildZCodeHookStatus,
  combineHookFileStatuses,
  readHookFileStatus,
  readLocalHookFiles,
  withExistingSettingsFile,
  zcodeHookError,
  type ZCodeHookFile
} from './hook-status'

function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export class ZCodeHookService {
  async refreshManagedScripts(): Promise<void> {
    const scriptPath = getZCodeManagedScriptPath()
    const scriptFileName = getZCodeManagedScriptFileName()
    const nativeExecutablePath = getNativeExecutablePath()
    const readManaged = () => {
      const files = readLocalHookFiles()
      const readableFiles = files.filter(
        (file): file is ZCodeHookFile & { source: ZCodeConfigSource } => file.source !== null
      )
      return {
        readableFiles,
        anyManaged: readableFiles.some(
          (file) => readManagedZCodeHookEvents(file.source.config, scriptFileName).size > 0
        )
      }
    }
    const legacyScriptsPresent = await anyHookPathExists(getZCodeLegacyScriptPaths())
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, getZCodeManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || readManaged().anyManaged
    })
    if (!available) {
      await refreshManagedScriptIfPresent(scriptPath, getZCodeManagedScript())
      return
    }
    // Publishing awaits, so only a read made after it may be written back.
    const { readableFiles, anyManaged } = readManaged()
    if (!anyManaged) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getZCodeManagedScript())
      }
      return
    }
    for (const { path, source } of readableFiles) {
      if (readLegacyZCodeHookEvents(source.config).size === 0) {
        continue
      }
      const nextConfig = {
        ...source.config,
        hooks: {
          ...source.config.hooks,
          events: upgradeManagedHookEvents(
            readZCodeEventMap(source.config),
            () => getZCodeNativeCommand(nativeExecutablePath),
            createManagedCommandMatcher(scriptFileName)
          )
        }
      }
      writeHooksJson(path, nextConfig, {
        serialized: serializeZCodeConfig(source.text, nextConfig)
      })
    }
  }

  getStatus(): AgentHookInstallStatus {
    const scriptFileName = getZCodeManagedScriptFileName()
    return combineHookFileStatuses(
      readLocalHookFiles().map((file) => readHookFileStatus(file, scriptFileName))
    )
  }

  install(): AgentHookInstallStatus {
    const scriptPath = getZCodeManagedScriptPath()
    const scriptFileName = getZCodeManagedScriptFileName()
    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    const command = nativeExePath
      ? getZCodeNativeCommand(nativeExePath)
      : getZCodeManagedCommand(scriptPath)
    const files = readLocalHookFiles()
    // Write script before publishing config references so no event points at a missing file.
    if (!nativeExePath && files.some((file) => file.source)) {
      writeManagedScript(scriptPath, getZCodeManagedScript())
    }
    for (const { path, source } of files) {
      if (!source) {
        continue
      }
      const nextConfig = applyZCodeManagedHooks(source.config, command, scriptFileName)
      writeHooksJson(path, nextConfig, {
        serialized: serializeZCodeConfig(source.text, nextConfig)
      })
    }
    return this.getStatus()
  }

  // SSH hook installation uses the remote POSIX contract.
  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = getZCodeRemoteConfigPath(remoteHome)
    // Remote Windows is unsupported here; local process.platform cannot describe an SSH host.
    const remoteScriptFileName = getZCodePosixManagedScriptFileName()
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/${remoteScriptFileName}`
    // Per-file so an unreadable setting.json still lets config.json install, matching local install().
    const readRemote = async (path: string): Promise<ZCodeHookFile> => {
      try {
        const text = await readTextFileRemote(sftp, path)
        return { path, source: toZCodeConfigSource(text, `remote ZCode ${basename(path)}`) }
      } catch (err) {
        return { path, source: null, readError: errorMessage(err) }
      }
    }
    try {
      const [config, settings] = await Promise.all([
        readRemote(remoteConfigPath),
        readRemote(getZCodeRemoteAppCliSettingsPath(remoteHome))
      ])
      const files = withExistingSettingsFile(config, settings)
      const command = getZCodeRemoteManagedCommand(remoteScriptPath)
      if (files.some((file) => file.source)) {
        await writeManagedScriptRemote(sftp, remoteScriptPath, getZCodeManagedScript('posix'))
      }
      const statuses: AgentHookInstallStatus[] = []
      for (const { path, source, readError } of files) {
        if (!source) {
          statuses.push(
            zcodeHookError(path, readError ?? `Could not parse remote ZCode ${basename(path)}`)
          )
          continue
        }
        const nextConfig = applyZCodeManagedHooks(source.config, command, remoteScriptFileName)
        await writeHooksJsonRemote(sftp, path, nextConfig, {
          serialized: serializeZCodeConfig(source.text, nextConfig)
        })
        statuses.push(buildZCodeHookStatus(nextConfig, path, remoteScriptFileName))
      }
      return combineHookFileStatuses(statuses)
    } catch (err) {
      return zcodeHookError(remoteConfigPath, errorMessage(err))
    }
  }

  remove(): AgentHookInstallStatus {
    const scriptFileName = getZCodeManagedScriptFileName()
    for (const { path, source } of readLocalHookFiles()) {
      if (!source) {
        continue
      }
      const { config: nextConfig, changed } = removeZCodeManagedHooks(source.config, scriptFileName)
      if (changed) {
        writeHooksJson(path, nextConfig, {
          serialized: serializeZCodeConfig(source.text, nextConfig)
        })
      }
    }
    return this.getStatus()
  }
}

export const zcodeHookService = new ZCodeHookService()
