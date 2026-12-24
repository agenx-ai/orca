import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { upgradeManagedHookEvents } from '../agent-hooks/installation/commands/managed-hook-command-upgrade'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  installBundledNativeHookExecutable,
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import {
  readHooksJsonRemoteWithRaw,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { readDroidHooksFileRemote } from './droid-hook-config-files'
import {
  getDroidLegacyScriptPaths,
  getDroidManagedCommand,
  getDroidManagedScript,
  getDroidManagedScriptFileName,
  getDroidManagedScriptPath,
  getDroidNativeCommand,
  getDroidNativeExecutablePath
} from './droid-hook-script'
import { scanDroidEvents } from './droid-native-hook-migration'
import {
  buildDroidHookStatus,
  buildLocalDroidHookStatus,
  droidHookError,
  nextDroidConfigFiles,
  readDroidConfigFiles,
  writeDroidConfigFiles
} from './droid-hook-status'

export class DroidHookService {
  async refreshManagedScripts(): Promise<void> {
    const scriptPath = getDroidManagedScriptPath()
    const isManagedCommand = createManagedCommandMatcher(getDroidManagedScriptFileName())
    const readManaged = () => {
      const files = readDroidConfigFiles()
      if ('agent' in files) {
        return null
      }
      const settingsScan = scanDroidEvents(files.settings.hooks, isManagedCommand)
      const hooksScan = scanDroidEvents(files.hooksFile.events, isManagedCommand)
      return { files, settingsScan, hooksScan, anyManaged: settingsScan.any || hooksScan.any }
    }
    const before = readManaged()
    if (!before) {
      await refreshManagedScriptIfPresent(scriptPath, getDroidManagedScript())
      return
    }
    const legacyScriptsPresent = await anyHookPathExists(getDroidLegacyScriptPaths())
    const nativeExecutablePath = getDroidNativeExecutablePath()
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, getDroidManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || before.anyManaged
    })
    // Publishing awaits, so only a read made after it may be written back.
    const managed = readManaged()
    if (!available || !managed) {
      await refreshManagedScriptIfPresent(scriptPath, getDroidManagedScript())
      return
    }
    const { files, settingsScan, hooksScan, anyManaged } = managed
    if (!anyManaged) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getDroidManagedScript())
      }
      return
    }
    const nativeCommandForEvent = (): string => getDroidNativeCommand(nativeExecutablePath)
    const settingsHooks = files.settings.hooks
    if (settingsScan.legacy && isPlainObject(settingsHooks)) {
      writeHooksJson(files.settingsPath, {
        ...files.settings,
        hooks: upgradeManagedHookEvents(settingsHooks, nativeCommandForEvent, isManagedCommand)
      })
    }
    if (hooksScan.legacy && files.hooksFile.editable) {
      writeHooksJson(
        files.hooksFile.path,
        upgradeManagedHookEvents(files.hooksFile.events, nativeCommandForEvent, isManagedCommand)
      )
    }
  }

  getStatus(): AgentHookInstallStatus {
    const files = readDroidConfigFiles()
    return 'agent' in files ? files : buildLocalDroidHookStatus(files)
  }

  install(): AgentHookInstallStatus {
    const files = readDroidConfigFiles()
    if ('agent' in files) {
      return files
    }
    const scriptPath = getDroidManagedScriptPath()
    const nativeExePath = installBundledNativeHookExecutable(getDroidNativeExecutablePath())
    const command = nativeExePath
      ? getDroidNativeCommand(nativeExePath)
      : getDroidManagedCommand(scriptPath)
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getDroidManagedScript())
    }
    const next = writeDroidConfigFiles(files, command)
    return buildDroidHookStatus(
      next,
      getDroidManagedScriptFileName(),
      getDroidNativeExecutablePath()
    )
  }

  // Remote installs always use POSIX scripts and paths, including from Windows clients.
  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const home = remoteHome.replace(/\/$/, '')
    const remoteFactoryDir = `${home}/.factory`
    const remoteSettingsPath = `${remoteFactoryDir}/settings.json`
    const remoteScriptPath = `${home}/.orca/agent-hooks/droid-hook.sh`
    try {
      const command = wrapPosixHookCommand(remoteScriptPath)
      // Publish the script before config so interrupted installs cannot reference a missing file.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getDroidManagedScript('posix'))

      for (let attempt = 0; ; attempt++) {
        const hooksFile = await readDroidHooksFileRemote(sftp, remoteFactoryDir)
        const settingsSnapshot = await readHooksJsonRemoteWithRaw(sftp, remoteSettingsPath)
        if (!settingsSnapshot.config) {
          return droidHookError(remoteSettingsPath, 'Could not parse remote Factory settings.json')
        }

        const { hooks, settingsHooks, next } = nextDroidConfigFiles(
          {
            hooksFile,
            settingsPath: remoteSettingsPath,
            settings: settingsSnapshot.config,
            settingsRaw: settingsSnapshot.raw
          },
          'droid-hook.sh',
          command
        )
        // A save after the read is kept; re-read and redo the merge on the user's revision.
        if (hooks) {
          const wroteHooks = await writeHooksJsonRemote(sftp, hooksFile.path, hooks, {
            computedFrom: hooksFile.raw
          })
          if (!wroteHooks) {
            if (attempt === 2) {
              return droidHookError(
                hooksFile.path,
                `${hooksFile.path} kept changing while Orca updated it`
              )
            }
            continue
          }
        }
        if (settingsHooks) {
          const wroteSettings = await writeHooksJsonRemote(
            sftp,
            remoteSettingsPath,
            next.settings,
            {
              computedFrom: settingsSnapshot.raw
            }
          )
          if (!wroteSettings) {
            if (attempt === 2) {
              return droidHookError(
                remoteSettingsPath,
                `${remoteSettingsPath} kept changing while Orca updated it`
              )
            }
            continue
          }
        }

        return buildDroidHookStatus(next, 'droid-hook.sh', null)
      }
    } catch (err) {
      return droidHookError(remoteSettingsPath, err instanceof Error ? err.message : String(err))
    }
  }

  remove(): AgentHookInstallStatus {
    const files = readDroidConfigFiles()
    if ('agent' in files) {
      return files
    }
    return buildLocalDroidHookStatus(writeDroidConfigFiles(files, null))
  }
}

export const droidHookService = new DroidHookService()
