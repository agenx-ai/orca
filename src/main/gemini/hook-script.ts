import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { wrapWindowsBatchHookCommand } from '../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { buildNativeHookCommand } from '../agent-hooks/installation/commands/native-hook-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'
import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'

export function getManagedScriptFileName(): string {
  return process.platform === 'win32' ? 'gemini-hook.cmd' : 'gemini-hook.sh'
}

export function getManagedScriptPath(): string {
  return getSharedManagedScriptPath(getManagedScriptFileName())
}

export function getLegacyScriptPaths(): string[] {
  return ['gemini-hook.sh', 'gemini-hook.cmd', 'gemini-hook.ps1'].map(getSharedManagedScriptPath)
}

export function getNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export function getNativeCommand(exePath: string): string {
  return buildNativeHookCommand(exePath, 'gemini', { fallbackStdout: '{}' })
}

export function getManagedCommand(scriptPath: string): string {
  return process.platform === 'win32'
    ? wrapWindowsBatchHookCommand(scriptPath)
    : getPosixManagedCommand(scriptPath)
}

// The script answers {} before any guard, so the skipped-script path answers the same.
export function getPosixManagedCommand(scriptPath: string): string {
  return wrapPosixHookCommand(scriptPath, {}, { fallbackStdout: '{}' })
}

export function getManagedScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      // Delayed expansion corrupts literal ! characters in paths and hook coordinates.
      'setlocal DisableDelayedExpansion',
      // Reply before guards can exit so Gemini always receives valid hook JSON.
      'echo {}',
      // Refresh endpoint credentials for PTYs that outlive an Orca restart.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookPostCommand('gemini'),
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Reply before guards can exit so Gemini always receives valid hook JSON.
    'printf "{}\\n"',
    ...buildPosixHookPayloadCapture(),
    ...buildPosixHookSpoolLines('gemini'),
    // Refresh endpoint credentials for PTYs that outlive an Orca restart.
    'if [ -n "$ORCA_AGENT_HOOK_ENDPOINT" ] && [ -r "$ORCA_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$ORCA_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$ORCA_AGENT_HOOK_PORT" ] || [ -z "$ORCA_AGENT_HOOK_TOKEN" ] || [ -z "$ORCA_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Form fields preserve arbitrary path text; stdin and curl -K keep payloads and tokens off argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/gemini',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${ORCA_PANE_KEY}',
        'tabId=${ORCA_TAB_ID}',
        'worktreeId=${ORCA_WORKTREE_ID}',
        'env=${ORCA_AGENT_HOOK_ENV}',
        'version=${ORCA_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
