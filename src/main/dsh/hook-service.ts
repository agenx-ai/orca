import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SFTPWrapper } from 'ssh2'

import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { isPlainObject } from '../agent-hooks/installation/configuration/hooks-json-read'
import { upgradeManagedHookEvents } from '../agent-hooks/installation/commands/managed-hook-command-upgrade'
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
  applyManagedDshPatch,
  readManagedDshHooksConfigPath,
  removeManagedDshPatch
} from './dsh-home-patch'
import { describeRemoteDshProfilesMissingHookPackages } from './dsh-hook-packages'
import { getDshManagedScript } from './hook-script'
import {
  buildDshManagedHooksFile,
  getDshConfigPath,
  getDshLegacyManagedCommandMatcher,
  getDshLegacyScriptPaths,
  getDshManagedCommand,
  getDshManagedCommandMatcher,
  getDshManagedHooksPath,
  getDshManagedScriptPath,
  getDshNativeCommand,
  getDshRemoteConfigPath,
  getDshRemoteManagedCommand,
  getDshRemoteManagedHooksPath,
  readManagedDshHookEvents
} from './hook-settings'
import {
  buildDshHookStatus,
  dshHookStatus,
  FLOW_STYLE_DETAIL,
  parseJsonOrNull
} from './hook-status'

/** Distinguish absent files ('') from unreadable files (null). */
function readTextOrAbsent(path: string): string | null {
  try {
    return readFileSync(path, 'utf-8')
  } catch (error) {
    return isDefinitiveAbsence(error) ? '' : null
  }
}

function dshConfigHasLegacyHooks(parsed: unknown): boolean {
  return readManagedDshHookEvents(parsed, getDshLegacyManagedCommandMatcher()).size > 0
}

function writePatchText(configPath: string, text: string): void {
  mkdirSync(dirname(configPath), { recursive: true })
  // Reuse atomic replacement and backups while preserving owner-only permissions.
  writeHooksJson(configPath, {}, { serialized: text, preserveMode: true })
}

function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

/** DSH patch-layer and env-scrub constraints: docs/reference/dsh-harness-integration.md. */
export class DshHookService {
  async refreshManagedScripts(): Promise<void> {
    const configPath = getDshConfigPath()
    const scriptPath = getDshManagedScriptPath()
    const managedHooksPath = getDshManagedHooksPath()
    const readManaged = () => {
      const patchText = readTextOrAbsent(configPath)
      const managedText = readTextOrAbsent(managedHooksPath)
      const parsed = managedText === null ? null : parseJsonOrNull(managedText)
      const owned =
        parsed !== null &&
        patchText !== null &&
        readManagedDshHooksConfigPath(patchText) === managedHooksPath
      const legacyManaged = owned && dshConfigHasLegacyHooks(parsed)
      return {
        parsed,
        anyManaged:
          owned && readManagedDshHookEvents(parsed, getDshManagedCommandMatcher()).size > 0,
        legacyManaged
      }
    }
    const legacyScriptsPresent = await anyHookPathExists(getDshLegacyScriptPaths())
    const nativeExecutablePath = getNativeExecutablePath()
    const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
    if (!bundledAvailable) {
      await refreshManagedScriptIfPresent(scriptPath, getDshManagedScript())
      return
    }
    const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
      createMissing: legacyScriptsPresent || readManaged().anyManaged
    })
    if (!available) {
      await refreshManagedScriptIfPresent(scriptPath, getDshManagedScript())
      return
    }
    // Publishing awaits, so only a read made after it may be written back.
    const { parsed, anyManaged, legacyManaged } = readManaged()
    if (!anyManaged) {
      if (legacyScriptsPresent) {
        await refreshManagedScriptIfPresent(scriptPath, getDshManagedScript())
      }
      return
    }
    if (legacyManaged && isPlainObject(parsed)) {
      writeHooksJson(managedHooksPath, {
        ...parsed,
        hooks: upgradeManagedHookEvents(
          isPlainObject(parsed.hooks) ? parsed.hooks : {},
          () => getDshNativeCommand(nativeExecutablePath),
          getDshManagedCommandMatcher()
        )
      })
    }
  }

  async getStatus(): Promise<AgentHookInstallStatus> {
    const configPath = getDshConfigPath()
    const patchText = readTextOrAbsent(configPath)
    if (patchText === null) {
      return dshHookStatus(configPath, 'error', 'Could not read the DSH home patch file')
    }
    const managedHooksPath = getDshManagedHooksPath()
    return await buildDshHookStatus(
      patchText,
      managedHooksPath,
      readTextOrAbsent(managedHooksPath),
      configPath
    )
  }

  async install(): Promise<AgentHookInstallStatus> {
    const configPath = getDshConfigPath()
    const patchText = readTextOrAbsent(configPath)
    if (patchText === null) {
      return dshHookStatus(configPath, 'error', 'Could not read the DSH home patch file')
    }
    const scriptPath = getDshManagedScriptPath()
    const managedHooksPath = getDshManagedHooksPath()
    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    const command = nativeExePath
      ? getDshNativeCommand(nativeExePath)
      : getDshManagedCommand(scriptPath)
    // Publish dependencies before the patch layer so it cannot reference missing files.
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getDshManagedScript())
    }
    writeHooksJson(
      managedHooksPath,
      { hooks: {} },
      { serialized: buildDshManagedHooksFile(command) }
    )
    const nextText = applyManagedDshPatch(patchText, managedHooksPath)
    if (nextText === null) {
      return dshHookStatus(configPath, 'error', FLOW_STYLE_DETAIL)
    }
    if (nextText !== patchText) {
      writePatchText(configPath, nextText)
    }
    return await this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = getDshRemoteConfigPath(remoteHome)
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/dsh-hook.sh`
    const remoteManagedHooksPath = getDshRemoteManagedHooksPath(remoteHome)
    try {
      const body = (await readTextFileRemote(sftp, remoteConfigPath)) ?? ''
      await writeManagedScriptRemote(sftp, remoteScriptPath, getDshManagedScript('posix'))
      await writeTextFileRemoteAtomic(
        sftp,
        remoteManagedHooksPath,
        buildDshManagedHooksFile(getDshRemoteManagedCommand(remoteScriptPath))
      )
      const nextText = applyManagedDshPatch(body, remoteManagedHooksPath)
      if (nextText === null) {
        return dshHookStatus(remoteConfigPath, 'error', FLOW_STYLE_DETAIL)
      }
      await writeTextFileRemoteAtomic(sftp, remoteConfigPath, nextText)
      const remoteDshHome = `${remoteHome.replace(/\/$/, '')}/.dsh`
      const packagesDetail = await describeRemoteDshProfilesMissingHookPackages(sftp, remoteDshHome)
      return dshHookStatus(
        remoteConfigPath,
        packagesDetail === null ? 'installed' : 'partial',
        packagesDetail,
        true
      )
    } catch (err) {
      return dshHookStatus(
        remoteConfigPath,
        'error',
        err instanceof Error ? err.message : String(err)
      )
    }
  }

  async remove(): Promise<AgentHookInstallStatus> {
    const configPath = getDshConfigPath()
    const patchText = readTextOrAbsent(configPath)
    if (patchText === null) {
      return dshHookStatus(configPath, 'error', 'Could not read the DSH home patch file')
    }
    const { text: nextText, changed } = removeManagedDshPatch(patchText)
    if (changed) {
      writePatchText(configPath, nextText)
    }
    rmSync(getDshManagedHooksPath(), { force: true })
    return await this.getStatus()
  }
}

export const dshHookService = new DshHookService()
