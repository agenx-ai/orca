import { quotePowerShellLiteral } from '../../../../shared/shell/launch/powershell-native-argument'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import {
  POSIX_HOOK_STDIN_BACKGROUND_DRAIN_COMMAND,
  POSIX_HOOK_STDIN_DRAIN_COMMAND,
  WINDOWS_GIT_BASH_HOOK_ENVIRONMENT_GUARD
} from '../scripts/hook-stdin-contract'
import { wrapWindowsDirectCmdHookCommand } from './windows-direct-cmd-hook-command'
import { wrapWindowsPowerShellEncodedCommand } from './windows-powershell-hook-launcher'

const AGENT_NAME = /^[a-z0-9-]+$/
const ARG_TOKEN = /^[A-Za-z0-9_.-]+$/
const POSIX_NATIVE_HOOK_EXE = '"${HOME-}/.orca/agent-hooks/orca-agent-hook"'
const WINDOWS_RUNTIME_HOME_NATIVE_HOOK_EXE = '"${HOME-}/.orca/agent-hooks/orca-agent-hook.exe"'
const POWERSHELL_UTF8_PREFIX =
  '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding; $OutputEncoding = [Console]::InputEncoding; '
const ENCODED_COMMAND_PATTERN = /-EncodedCommand\s+([A-Za-z0-9+/=]+)$/i

export type NativeHookCommandOptions = {
  args?: readonly string[]
  fallbackStdout?: string
  /** POSIX only: the host may hold stdin open, so the fallback must not wait for EOF. */
  stdinMayStayOpen?: boolean
  shell?: 'powershell'
  platform?: NodeJS.Platform
}

function assertAgent(agent: string): void {
  if (!AGENT_NAME.test(agent)) {
    throw new Error(`Invalid native hook agent: ${agent}`)
  }
}

function assertArgs(args: readonly string[]): void {
  for (const arg of args) {
    if (!ARG_TOKEN.test(arg)) {
      throw new Error(`Invalid native hook argument: ${arg}`)
    }
  }
}

// A binary that never ran leaves stdin unread, and the agent's payload write would fail with a broken pipe.
function buildPosixFallback(fallbackStdout?: string, stdinMayStayOpen?: boolean): string {
  const drain = stdinMayStayOpen
    ? POSIX_HOOK_STDIN_BACKGROUND_DRAIN_COMMAND
    : POSIX_HOOK_STDIN_DRAIN_COMMAND
  if (!fallbackStdout) {
    return drain
  }
  const answer =
    fallbackStdout === '{}' ? "printf '{}\\n'" : `printf '%s\\n' ${quotePosixShell(fallbackStdout)}`
  return `${answer}; ${drain}`
}

// The binary exits 0 once it ran, so lower codes mean it is missing or cannot execute. One ended by
// a signal (128 and up) may already have answered.
function unlessBinaryRan(fallback: string): string {
  return `|| [ $? -ge 128 ] || { ${fallback}; }`
}

function buildWindowsPowerShellNativeCommand(invocation: string, fallbackStdout?: string): string {
  const fallback = fallbackStdout ? `Write-Output ${quotePowerShellLiteral(fallbackStdout)}; ` : ''
  return (
    `${POWERSHELL_UTF8_PREFIX}` +
    `$p = Join-Path $env:USERPROFILE '.orca\\agent-hooks\\orca-agent-hook.exe'; ` +
    `if (Test-Path -LiteralPath $p -PathType Leaf) { & $p ${invocation}; exit $LASTEXITCODE }; ` +
    `${fallback}exit 0`
  )
}

export function buildPosixNativeHookCommand(
  agent: string,
  options: Omit<NativeHookCommandOptions, 'shell' | 'platform'> = {}
): string {
  assertAgent(agent)
  const args = options.args ?? []
  assertArgs(args)
  const invocation = [agent, ...args].join(' ')
  const fallback = buildPosixFallback(options.fallbackStdout, options.stdinMayStayOpen)
  return `[ -x ${POSIX_NATIVE_HOOK_EXE} ] && ${POSIX_NATIVE_HOOK_EXE} ${invocation} ${unlessBinaryRan(fallback)}`
}

/** Git Bash form for profile paths no Windows shell takes bare; avoids a PowerShell spawn per run. */
export function buildWindowsRuntimeHomeNativeHookCommand(agent: string): string {
  assertAgent(agent)
  const exe = WINDOWS_RUNTIME_HOME_NATIVE_HOOK_EXE
  return `[ -f ${exe} ] && ${exe} ${agent} ${unlessBinaryRan(`${WINDOWS_GIT_BASH_HOOK_ENVIRONMENT_GUARD}; ${POSIX_HOOK_STDIN_DRAIN_COMMAND}`)}`
}

export function buildWindowsNativeHookCommand(
  exePath: string,
  agent: string,
  options: Omit<NativeHookCommandOptions, 'platform'> = {}
): string {
  assertAgent(agent)
  const args = options.args ?? []
  assertArgs(args)
  const invocation = [agent, ...args].join(' ')
  if (options.shell === 'powershell') {
    return buildWindowsPowerShellNativeCommand(invocation, options.fallbackStdout)
  }
  const direct = wrapWindowsDirectCmdHookCommand(exePath)
  if (direct) {
    return `${direct} ${invocation}`
  }
  return wrapWindowsPowerShellEncodedCommand(
    buildWindowsPowerShellNativeCommand(invocation, options.fallbackStdout)
  )
}

export function buildNativeHookCommand(
  exePath: string,
  agent: string,
  options: NativeHookCommandOptions = {}
): string {
  return (options.platform ?? process.platform) === 'win32'
    ? buildWindowsNativeHookCommand(exePath, agent, options)
    : buildPosixNativeHookCommand(agent, options)
}

// Matches the installed executable path, not Codex's legacy form marker that shares the name.
const NATIVE_HOOK_COMMAND_EXE =
  /(?:^|[\\/])agent-hooks[\\/]+orca-agent-hook(?:\.exe)?(?=$|[}\s"'])/i

export function isNativeHookCommand(command: string): boolean {
  if (NATIVE_HOOK_COMMAND_EXE.test(command)) {
    return true
  }
  const encoded = command.trim().match(ENCODED_COMMAND_PATTERN)
  if (!encoded) {
    return false
  }
  try {
    const decoded = Buffer.from(encoded[1], 'base64').toString('utf16le')
    return NATIVE_HOOK_COMMAND_EXE.test(decoded)
  } catch {
    return false
  }
}

/** Adds a flag (e.g. `--async`) to a generated native hook command, or null when unsupported. */
export function appendNativeHookCommandArgument(command: string, argument: string): string | null {
  if (!ARG_TOKEN.test(argument)) {
    return null
  }
  const separator = command.indexOf(' || ')
  if (separator !== -1) {
    return `${command.slice(0, separator)} ${argument}${command.slice(separator)}`
  }
  if (command.includes('-EncodedCommand')) {
    return null
  }
  const psMatch = command.match(
    /^([\s\S]*&\s+\$p\s+[A-Za-z0-9_.-]+(?: [A-Za-z0-9_.-]+)*)(;\s*exit\s+\$LASTEXITCODE[\s\S]*)$/
  )
  if (psMatch) {
    return `${psMatch[1]} ${argument}${psMatch[2]}`
  }
  if (
    /^(?:"[^"\r\n]+"|'[^'\r\n]+'|\S+)\s+[A-Za-z0-9_.-]+(?: [A-Za-z0-9_.-]+)*$/.test(command.trim())
  ) {
    return `${command.trimEnd()} ${argument}`
  }
  return null
}
