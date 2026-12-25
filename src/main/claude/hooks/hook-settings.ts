import { basename, extname, join, win32 } from 'node:path'
import {
  buildManagedCommandHook,
  MANAGED_HOOK_TIMEOUT_SECONDS,
  type HookCommandConfig
} from '../../agent-hooks/installation/configuration/hook-config-schema'
import { isSafeUnicodeWindowsBatchHookPath } from '../../agent-hooks/installation/commands/windows-hook-command'
import { wrapWindowsPowerShellEncodedCommand } from '../../agent-hooks/installation/commands/windows-powershell-hook-launcher'
import { quotePowerShellLiteral } from '../../../shared/shell/launch/powershell-native-argument'
import {
  buildPosixNativeHookCommand,
  buildWindowsNativeHookCommand
} from '../../agent-hooks/installation/commands/native-hook-command'
import {
  wrapRuntimeHomeHookCommand,
  wrapRuntimeHomePosixHookCommand
} from '../../agent-hooks/installation/commands/runtime-home-hook-command'
import { wrapWindowsDirectCmdHookCommand } from '../../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { buildWindowsNativeHookGuard } from '../../agent-hooks/installation/commands/windows-native-hook-guard-command'
import { hookDefaultConfigDir } from './hook-default-config-dir'
import {
  CLAUDE_HOOK_SETTINGS,
  getHookAgentName,
  type NativeHookFormOptions
} from './claude-hook-install-config'

export {
  CLAUDE_HOOK_SETTINGS,
  getHookAgentName,
  getManagedScriptFileName,
  getManagedScriptPath,
  getNativeStatusLineCommand,
  getPosixManagedScriptFileName,
  getPosixStatusLineScriptFileName,
  getRemoteConfigPath,
  getStatusLineInstallMarkerPath,
  getStatusLineScriptBaseName,
  getStatusLineScriptFileName,
  getStatusLineScriptPath,
  OPENCLAUDE_HOOK_SETTINGS,
  type ClaudeCompatibleHookSettings,
  type NativeHookFormOptions
} from './claude-hook-install-config'
export {
  applyManagedHooks,
  applyManagedStatusLine,
  findManagedEventHookForms,
  getStatusLineSlotState,
  hasSameManagedHookInvocation,
  removeManagedHooks,
  removeManagedStatusLine,
  type StatusLineSlotState
} from './claude-hook-settings-merge'

export function getConfigPath(settings = CLAUDE_HOOK_SETTINGS, configDir?: string): string {
  return join(configDir ?? hookDefaultConfigDir(settings), 'settings.json')
}

function getScriptBaseName(scriptPath: string): string {
  const scriptFileName = basename(scriptPath)
  const extension = extname(scriptFileName)
  return extension ? scriptFileName.slice(0, -extension.length) : scriptFileName
}

export function getManagedCommand(
  scriptPath: string,
  options: { neutralJsonWhenMissing?: boolean } = {}
): string {
  return wrapRuntimeHomeHookCommand(getScriptBaseName(scriptPath), options)
}

// Claude adds the full PostCompact command to the model's context after compaction.
export function getRemoteManagedEventCommand(eventName: string, scriptPath: string): string {
  return eventName === 'PostCompact'
    ? wrapRuntimeHomePosixHookCommand(getScriptBaseName(scriptPath))
    : getRemoteManagedCommand(scriptPath)
}

export function getManagedLifecycleHook(
  scriptPath: string,
  settings = CLAUDE_HOOK_SETTINGS,
  nativeHookPath: string | null = null,
  options: NativeHookFormOptions = {}
): HookCommandConfig {
  if (nativeHookPath) {
    const agent = getHookAgentName(settings)
    if (process.platform !== 'win32') {
      return buildManagedCommandHook(buildPosixNativeHookCommand(agent, { fallbackStdout: '{}' }))
    }
    if (options.execForm) {
      // The exe ignores argv[2]; the script path lets builds without exec-form support replace this entry.
      const unguarded = { command: nativeHookPath, args: [agent, scriptPath] }
      const guard = options.unguarded ? null : buildWindowsNativeHookGuard(nativeHookPath, agent)
      const hook = guard ?? unguarded
      return { type: 'command', ...hook, timeout: MANAGED_HOOK_TIMEOUT_SECONDS }
    }
    return {
      type: 'command',
      command: buildWindowsNativeHookCommand(nativeHookPath, agent, {
        fallbackStdout: '{}',
        shell: settings.windowsHookShell
      }),
      ...(settings.windowsHookShell ? { shell: settings.windowsHookShell } : {}),
      timeout: MANAGED_HOOK_TIMEOUT_SECONDS
    }
  }
  if (process.platform !== 'win32' || !settings.usesWindowsCompatLauncher) {
    return buildManagedCommandHook(getManagedCommand(scriptPath, { neutralJsonWhenMissing: true }))
  }
  // Without exec form, a bare exe path launches consistently across Git Bash, PowerShell and CreateProcess.
  if (settings.windowsHookShell === 'powershell') {
    return {
      type: 'command',
      command: getWindowsPowerShellLifecycleCommand(scriptPath),
      shell: 'powershell',
      timeout: MANAGED_HOOK_TIMEOUT_SECONDS
    }
  }
  return getWindowsManagedLifecycleHook(scriptPath)
}

// Some compatible consumers ignore args, so keep the invocation self-contained.
export function getWindowsManagedLifecycleHook(scriptPath: string): HookCommandConfig {
  const directCommand = wrapWindowsDirectCmdHookCommand(scriptPath)
  if (directCommand) {
    return { type: 'command', command: directCommand, timeout: MANAGED_HOOK_TIMEOUT_SECONDS }
  }
  return {
    type: 'command',
    command: wrapWindowsPowerShellEncodedCommand(getWindowsPowerShellLifecycleCommand(scriptPath), {
      useProcessPolicyEnvironment: isSafeUnicodeWindowsBatchHookPath(scriptPath)
    }),
    timeout: MANAGED_HOOK_TIMEOUT_SECONDS
  }
}

function getWindowsPowerShellLifecycleCommand(scriptPath: string): string {
  const scriptFileName = win32.basename(scriptPath)
  const quotedRelativePath = quotePowerShellLiteral(`.orca\\agent-hooks\\${scriptFileName}`)
  return (
    `$scriptPath = Join-Path $env:USERPROFILE ${quotedRelativePath}; ` +
    'if (Test-Path -LiteralPath $scriptPath -PathType Leaf) { & $scriptPath; exit $LASTEXITCODE }; ' +
    "[Console]::In.ReadToEnd() | Out-Null; Write-Output '{}'; exit 0"
  )
}

export function getRemoteManagedCommand(scriptPath: string): string {
  return getManagedCommand(scriptPath, { neutralJsonWhenMissing: true })
}
