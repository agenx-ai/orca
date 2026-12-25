import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import { buildPosixAgentHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildWindowsHookEnvironmentGuardLines,
  POSIX_HOOK_STDIN_DRAIN_COMMAND,
  WINDOWS_HOOK_STDIN_DRAIN_COMMAND
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export function getJcodeManagedScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    // Windows stdin is drained or null; post JCODE_HOOK_PAYLOAD through a temp file instead.
    const payloadFile = '!ORCA_JCODE_PAYLOAD_FILE!'
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      // Refresh endpoint credentials for PTYs surviving an Orca restart.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      // Guard before reading: abandoned Windows stdin can hang forever outside Orca (#11549).
      ...buildWindowsHookEnvironmentGuardLines(),
      // Drain pre_tool input before POST so jcode cannot block writing a payload larger than the pipe.
      `if "%JCODE_HOOK_EVENT%"=="pre_tool" ${WINDOWS_HOOK_STDIN_DRAIN_COMMAND}`,
      `set "ORCA_JCODE_PAYLOAD_FILE=%TEMP%\\orca-jcode-hook-%RANDOM%%RANDOM%.json"`,
      // Delayed expansion keeps JSON quotes and & out of cmd parsing.
      'setlocal EnableDelayedExpansion',
      `>"${payloadFile}" echo(!JCODE_HOOK_PAYLOAD!`,
      // Input redirection avoids spawning cmd's extra pipeline shells on every event.
      buildWindowsAgentHookPostCommand({ delayedExpansion: 'jcode', stdinFile: payloadFile }, [
        '  --data-urlencode "hook_event_name=%JCODE_HOOK_EVENT%" ^',
        '  --data-urlencode "session_id=%JCODE_HOOK_SESSION_ID%" ^',
        '  --data-urlencode "cwd=!JCODE_HOOK_CWD!" ^'
      ]),
      `del "${payloadFile}" 2>nul`,
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Refresh surviving PTYs; silence sourcing failures from endpoint races or CRLF damage.
    'if [ -n "$ORCA_AGENT_HOOK_ENDPOINT" ] && [ -r "$ORCA_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$ORCA_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    // Drain gated input before every exit path so jcode cannot block mid-write.
    'if [ "$JCODE_HOOK_EVENT" = pre_tool ]; then',
    `  ${POSIX_HOOK_STDIN_DRAIN_COMMAND}`,
    'fi',
    'if [ -z "$ORCA_AGENT_HOOK_PORT" ] || [ -z "$ORCA_AGENT_HOOK_TOKEN" ] || [ -z "$ORCA_PANE_KEY" ]; then',
    '  exit 0',
    'fi',
    // Forward jcode's JSON payload verbatim; rebuilding arbitrary text in shell is unsafe.
    'payload="$JCODE_HOOK_PAYLOAD"',
    'orca_post_jcode_event() {',
    ...buildPosixAgentHookPostCommand('jcode').map((line) => `  ${line}`),
    '}',
    // Detach the observer POST: jcode waits for gate stderr EOF before releasing the tool.
    'if [ "$JCODE_HOOK_EVENT" = pre_tool ]; then',
    '  orca_post_jcode_event >/dev/null 2>&1 &',
    'else',
    '  orca_post_jcode_event >/dev/null 2>&1 || :',
    'fi',
    'exit 0',
    ''
  ].join('\n')
}
