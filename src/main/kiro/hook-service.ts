import { existsSync } from 'node:fs'
import { join, posix as pathPosix } from 'node:path'
import type { SFTPWrapper } from 'ssh2'

import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { installBundledNativeHookExecutable } from '../agent-hooks/installation/scripts/native-hook-publish'
import {
  listRemoteDirectory,
  readTextFileRemote,
  writeTextFileRemoteAtomic
} from '../agent-hooks/installation/remote/hook-text-files-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import {
  applyManagedKiroHooks,
  getKiroAgentsDir,
  getKiroManagedCommand,
  getKiroManagedCommandMatcher,
  getKiroManagedScriptPath,
  getKiroNativeCommand,
  getKiroRemoteAgentsDir,
  getKiroRemoteManagedCommand,
  getKiroRemoteStandaloneManagedCommand,
  getKiroStandaloneManagedCommand,
  getKiroStandaloneNativeCommand,
  isKiroAgentConfigFileName,
  removeManagedKiroHooks,
  serializeKiroAgentConfig
} from './hook-settings'
import { getKiroRemoteStandaloneHooksFilePath } from './standalone-hook-settings'
import {
  appendKiroStatusDetail,
  getKiroStandaloneHooksStatus,
  inspectKiroStandaloneHooksFile,
  installKiroStandaloneHooks,
  installKiroStandaloneHooksRemote,
  removeKiroStandaloneHooks,
  withKiroStandaloneHooksStatus
} from './standalone-hooks'
import { getManagedScript, getNativeExecutablePath } from './hook-script'
import {
  analyzeAgentFiles,
  buildStatus,
  combineLocalStatus,
  kiroHookStatus,
  noAgentsDetail,
  parseAgentConfig,
  readLocalAgentFiles,
  type AgentFileRead
} from './kiro-hook-status'
import { refreshKiroManagedScripts } from './kiro-native-hook-refresh'

export class KiroHookService {
  async refreshManagedScripts(): Promise<void> {
    await refreshKiroManagedScripts()
  }

  getStatus(): AgentHookInstallStatus {
    const agentsDir = getKiroAgentsDir()
    const files = readLocalAgentFiles(agentsDir)
    const combined = combineLocalStatus(agentsDir, files, getKiroStandaloneHooksStatus())
    const agentFiles = analyzeAgentFiles(agentsDir, files ?? [])
    const standalone = inspectKiroStandaloneHooksFile()
    const native = agentFiles.nativePresent || standalone.nativeManaged
    const legacy = agentFiles.legacyPresent || standalone.legacyManaged
    const problem =
      native && !existsSync(getNativeExecutablePath())
        ? 'Managed native hook executable is missing'
        : legacy && !existsSync(getKiroManagedScriptPath())
          ? 'Managed hook script missing'
          : null
    if (!problem) {
      return combined
    }
    return {
      ...combined,
      state: combined.state === 'error' ? 'error' : 'partial',
      detail: appendKiroStatusDetail(combined.detail, problem)
    }
  }

  install(): AgentHookInstallStatus {
    const agentsDir = getKiroAgentsDir()
    const files = readLocalAgentFiles(agentsDir)
    const scriptPath = getKiroManagedScriptPath()
    const nativeExePath = installBundledNativeHookExecutable(getNativeExecutablePath())
    // Write the script first so no hooks file ever points at a missing file.
    if (!nativeExePath) {
      writeManagedScript(scriptPath, getManagedScript())
    }
    const command = nativeExePath
      ? getKiroNativeCommand(nativeExePath)
      : getKiroManagedCommand(scriptPath)
    const isManaged = getKiroManagedCommandMatcher()
    const updatedFiles =
      files === null
        ? null
        : files.map((file) => {
            if ('error' in file) {
              return file
            }
            const next = applyManagedKiroHooks(file.config, command, isManaged)
            writeHooksJson(join(agentsDir, file.fileName), next, {
              serialized: serializeKiroAgentConfig(next),
              preserveMode: true
            })
            return { fileName: file.fileName, config: next }
          })
    // V3 applies it to every agent, including the built-in default.
    const standalone = installKiroStandaloneHooks(
      nativeExePath
        ? getKiroStandaloneNativeCommand(nativeExePath)
        : getKiroStandaloneManagedCommand(scriptPath)
    )
    return combineLocalStatus(agentsDir, updatedFiles, standalone)
  }

  /** SSH hosts execute hooks through sh. */
  async installRemote(
    sftp: SFTPWrapper,
    remoteHome: string,
    kiroHomeDir?: string
  ): Promise<AgentHookInstallStatus> {
    const agentsDir = getKiroRemoteAgentsDir(remoteHome, kiroHomeDir)
    const scriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/kiro-hook.sh`
    try {
      // Write the script first so no hooks file ever points at a missing file.
      await writeManagedScriptRemote(sftp, scriptPath, getManagedScript('posix'))
      const command = getKiroRemoteManagedCommand(scriptPath)
      const standalone = await installKiroStandaloneHooksRemote(
        sftp,
        getKiroRemoteStandaloneHooksFilePath(remoteHome, kiroHomeDir),
        getKiroRemoteStandaloneManagedCommand(scriptPath)
      )
      const fileNames = ((await listRemoteDirectory(sftp, agentsDir)) ?? [])
        .filter(isKiroAgentConfigFileName)
        .sort()
      if (fileNames.length === 0) {
        return withKiroStandaloneHooksStatus(
          kiroHookStatus(agentsDir, 'not_installed', noAgentsDetail(agentsDir)),
          standalone
        )
      }
      const isManaged = getKiroManagedCommandMatcher()
      const files: AgentFileRead[] = []
      for (const fileName of fileNames) {
        const path = pathPosix.join(agentsDir, fileName)
        const text = await readTextFileRemote(sftp, path)
        // Deleted after the listing: same status as the local unreadable-file path.
        const file: AgentFileRead =
          text === null
            ? { fileName, error: 'could not be read' }
            : parseAgentConfig(fileName, text)
        if ('error' in file) {
          files.push(file)
          continue
        }
        const next = applyManagedKiroHooks(file.config, command, isManaged)
        await writeTextFileRemoteAtomic(sftp, path, serializeKiroAgentConfig(next))
        files.push({ fileName, config: next })
      }
      return withKiroStandaloneHooksStatus(buildStatus(agentsDir, files), standalone)
    } catch (err) {
      return kiroHookStatus(agentsDir, 'error', err instanceof Error ? err.message : String(err))
    }
  }

  remove(): AgentHookInstallStatus {
    removeKiroStandaloneHooks()
    const agentsDir = getKiroAgentsDir()
    const files = readLocalAgentFiles(agentsDir)
    if (files === null) {
      return this.getStatus()
    }
    const isManaged = getKiroManagedCommandMatcher()
    for (const file of files) {
      if ('error' in file) {
        continue
      }
      const next = removeManagedKiroHooks(file.config, isManaged)
      if (next !== file.config) {
        writeHooksJson(join(agentsDir, file.fileName), next, {
          serialized: serializeKiroAgentConfig(next),
          preserveMode: true
        })
      }
    }
    return this.getStatus()
  }
}

export const kiroHookService = new KiroHookService()
