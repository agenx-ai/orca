import { rmSync } from 'node:fs'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { listClaudeProfileHomes } from '../claude-accounts/profiles/claude-profile-homes'
import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { readHooksJson } from '../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import {
  readHooksJsonRemote,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { installBundledNativeHookExecutable } from '../agent-hooks/installation/scripts/native-hook-publish'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { getManagedScript } from './hooks/hook-script'
import { removeClaudeAgentView, removeClaudeAgentViewRemote } from './agent-view/agent-view-install'
import { installWindowsClaudeHookFiles } from './hooks/windows-hook-files'
// oxfmt-ignore
import { installClaudeManagedStatusLine, retireClaudeManagedStatusLine } from './hooks/statusline-install'
import { refuseProfileAtDefaultHome } from './hooks/claude-profile-hook-target'
import { publishClaudeHookPlugin, removeClaudeHookPlugin } from './hooks/claude-hook-plugin'
import {
  applyManagedHooks,
  CLAUDE_HOOK_SETTINGS,
  getConfigPath,
  getManagedScriptFileName,
  getManagedScriptPath,
  getPosixManagedScriptFileName,
  getRemoteConfigPath,
  getStatusLineInstallMarkerPath,
  getStatusLineScriptFileName,
  removeManagedHooks,
  removeManagedStatusLine
} from './hooks/hook-settings'
import { claudeAcceptsExecFormHooks } from './cli-capabilities/claude-hook-event-versions'
import { getManagedEventHook, getPosixManagedEventHook } from './hooks/claude-managed-event-hook'
import {
  readClaudeHookStatus,
  resolveClaudeManagedHookPlan,
  unparsableClaudeHookSettings,
  usesWindowsClaudeHookEntry,
  type ClaudeHookInstallOptions,
  type ClaudeHookServiceOptions,
  type ClaudeHookTargetOptions
} from './hooks/claude-hook-status'
import { refreshClaudeManagedScripts } from './hooks/claude-native-hook-refresh'

const DEFAULT_CLAUDE_HOOK_SERVICE_OPTIONS: ClaudeHookServiceOptions = {
  agent: 'claude',
  displayName: 'Claude',
  settings: CLAUDE_HOOK_SETTINGS
}

export class ClaudeHookService {
  private readonly options: ClaudeHookServiceOptions

  constructor(options: ClaudeHookServiceOptions = DEFAULT_CLAUDE_HOOK_SERVICE_OPTIONS) {
    this.options = options
  }

  private managedScript(target: 'local' | 'posix' = 'local', spoolTools = false): string {
    const isClaude = this.options.agent === 'claude'
    return getManagedScript(target, {
      source: this.options.source,
      skipWhenDevinImportsClaude: isClaude,
      skipWhenGrokImportsClaude: isClaude,
      skipWhenCursorImportsClaude: isClaude,
      decidesPreToolUse: isClaude,
      spoolToolEvents: isClaude && spoolTools
    })
  }

  getStatus(options: ClaudeHookTargetOptions = {}): AgentHookInstallStatus {
    return readClaudeHookStatus(this.options, options)
  }

  async refreshManagedScripts(): Promise<void> {
    await refreshClaudeManagedScripts(this.options, () => this.managedScript())
  }

  install(options: ClaudeHookTargetOptions = {}): AgentHookInstallStatus {
    const refused = refuseProfileAtDefaultHome(this.options, options.configDir)
    if (refused) {
      return refused
    }
    const configPath = getConfigPath(this.options.settings, options.configDir)
    const scriptPath = getManagedScriptPath(this.options.settings)
    const config = readHooksJson(configPath)
    if (!config) {
      return unparsableClaudeHookSettings(this.options, configPath)
    }

    const plan = resolveClaudeManagedHookPlan(this.options, options)
    const nativeExePath = installBundledNativeHookExecutable(getInstalledNativeHookExecutablePath())
    const execForm = claudeAcceptsExecFormHooks(options.claudeVersion)
    let nextConfig = applyManagedHooks(
      config,
      (eventName) =>
        getManagedEventHook(eventName, scriptPath, this.options.settings, nativeExePath, {
          execForm
        }),
      getManagedScriptFileName(this.options.settings),
      plan,
      process.platform !== 'win32'
    )
    if (!nativeExePath) {
      const payload = this.managedScript()
      if (usesWindowsClaudeHookEntry(this.options)) {
        installWindowsClaudeHookFiles(scriptPath, payload)
      } else {
        writeManagedScript(scriptPath, payload)
      }
    }
    if (options.configDir === undefined) {
      const merged = nextConfig.hooks ?? {}
      // applyManagedHooks appends Orca's entry last per event; reuse it so a user's async choice carries over.
      publishClaudeHookPlugin(this.options.agent, () =>
        Object.fromEntries(
          plan.install.map(({ eventName }) => [eventName, merged[eventName].slice(-1)])
        )
      )
    }
    // Profiles inherit statusLine from the default-home settings copy.
    if (options.configDir === undefined && plan.statusLine === 'install') {
      nextConfig = installClaudeManagedStatusLine(nextConfig, this.options.settings, {
        nativeExePath
      })
    } else if (options.configDir === undefined && plan.statusLine === 'retire') {
      nextConfig = retireClaudeManagedStatusLine(nextConfig, this.options.settings)
    }
    writeHooksJson(configPath, nextConfig)
    return this.getStatus(options)
  }

  async installRemote(
    sftp: SFTPWrapper,
    remoteHome: string,
    options: ClaudeHookInstallOptions = {}
  ): Promise<AgentHookInstallStatus> {
    // Remote hook installation targets POSIX hosts regardless of the client platform.
    const remoteConfigPath = getRemoteConfigPath(remoteHome, this.options.settings)
    const remoteScriptFileName = getPosixManagedScriptFileName(this.options.settings)
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/${remoteScriptFileName}`
    try {
      const config = await readHooksJsonRemote(sftp, remoteConfigPath)
      if (!config) {
        return {
          agent: this.options.agent,
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: `Could not parse remote ${this.options.displayName} settings.json`
        }
      }

      // Settings resolve HOME at runtime; SFTP writes to the discovered remote home.
      const nextConfig = applyManagedHooks(
        config,
        (eventName) => getPosixManagedEventHook(eventName, remoteScriptPath),
        remoteScriptFileName,
        resolveClaudeManagedHookPlan(this.options, options),
        true
      )

      // Publish scripts before settings can reference them.
      const script = this.managedScript('posix', options.spoolClaudeToolEvents)
      await writeManagedScriptRemote(sftp, remoteScriptPath, script)
      // Remote relays lack the statusline route, and remote account usage cannot be attributed locally.
      await writeHooksJsonRemote(sftp, remoteConfigPath, nextConfig)
      if (this.options.agent === 'claude') {
        await removeClaudeAgentViewRemote(sftp, remoteConfigPath).catch((error: unknown) => {
          console.warn('[agent-hooks] Remote Claude agent view migration failed', error)
        })
      }

      return {
        agent: this.options.agent,
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return {
        agent: this.options.agent,
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    removeClaudeHookPlugin(this.options.agent)
    const configPath = getConfigPath(this.options.settings)
    const config = readHooksJson(configPath)
    if (!config) {
      return unparsableClaudeHookSettings(this.options, configPath)
    }
    const { config: hooksRemoved, changed: hooksChanged } = removeManagedHooks(
      config,
      getManagedScriptFileName(this.options.settings)
    )
    const { config: nextConfig, changed: statusLineChanged } = removeManagedStatusLine(
      hooksRemoved,
      getStatusLineScriptFileName(this.options.settings)
    )
    if (hooksChanged || statusLineChanged) {
      writeHooksJson(configPath, nextConfig)
    }
    if (this.options.agent === 'claude') {
      for (const configDir of [
        undefined,
        ...(hasAppEnvironment()
          ? listClaudeProfileHomes(getAppEnvironment().getPath('userData'))
          : [])
      ]) {
        removeClaudeAgentView(getConfigPath(this.options.settings, configDir))
      }
      try {
        // Explicit uninstall resets opt-out memory for a future re-enable.
        rmSync(getStatusLineInstallMarkerPath(this.options.settings), { force: true })
      } catch {
        // Marker cleanup is best-effort.
      }
    }
    return this.getStatus()
  }
}

export const claudeHookService = new ClaudeHookService()
