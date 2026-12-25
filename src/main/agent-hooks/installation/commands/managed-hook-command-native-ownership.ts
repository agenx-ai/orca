import { POSIX_HOOK_ASYNC_FLAG } from './posix-hook-command'
import {
  POSIX_HOOK_NEUTRAL_JSON_EXEC_DRAIN_COMMAND,
  POSIX_HOOK_STDIN_BACKGROUND_DRAIN_COMMAND,
  POSIX_HOOK_STDIN_DRAIN_COMMAND,
  WINDOWS_GIT_BASH_HOOK_ENVIRONMENT_GUARD
} from '../scripts/hook-stdin-contract'

const SHELL_METACHAR_PATTERN = /[;&|<>\r\n`]|(?:\$\()/
export const NATIVE_EXE_SUFFIX = /(?:^|\/)agent-hooks\/+orca-agent-hook(?:\.exe)?$/
const NATIVE_ARG_TOKEN = /^[A-Za-z0-9_.-]+$/
const NATIVE_FLAGS = new Set(['--async', '--spool-tool-events'])
// The last alternative is the bare fallback written before a binary that cannot execute had one.
const POSIX_NATIVE_GUARDED_COMMAND =
  /^\[ -[xf] "(\$\{HOME-\}\/\.orca\/agent-hooks\/orca-agent-hook(?:\.exe)?)" \] && "\1" (.+?) \|\| (?:\[ \$\? -ge 128 \] \|\| \{ (.+); \}|(.+))$/
const CODEX_NATIVE_FORM_3 =
  /^:\s*orca-agent-hook-form=3;\s*b="\$\{ORCA_AGENT_HOOK_ROOT:\+\$\{ORCA_AGENT_HOOK_ROOT\}\/agent-hooks\/orca-agent-hook(?:\.exe)?\}";\s*\[ -x "\$\{b:=\$\{HOME-\}\/\.orca\/agent-hooks\/orca-agent-hook(?:\.exe)?\}" \]\s*&&\s*"\$b" ([a-z0-9-]+)\s*\|\|\s*:$/
const CODEX_NATIVE_FORM_4 =
  /^:\s*orca-agent-hook-form=4;\s*b="\$\{ORCA_AGENT_HOOK_ROOT:\+\$\{ORCA_AGENT_HOOK_ROOT\}\/agent-hooks\/orca-agent-hook\}";\s*\[ -x "\$\{b:=\$\{HOME-\}\/\.orca\/agent-hooks\/orca-agent-hook\}" \] && "\$b" ([a-z0-9-]+) \|\| \[ \$\? -ge 128 \] \|\| \{ (.+); \}$/
const WINDOWS_PANE_GUARD_PREFIX = /^if\s+defined\s+ORCA_PANE_KEY\s+/i
const WINDOWS_NATIVE_GUARDED_CMD_PREFIX = /^([^\s;&|<>\r\n"']+)\s+\/d\s+\/v:off\s+\/c\s+2>nul\s+/i
const WINDOWS_NATIVE_CMD_FALLBACK = /^(?:exit \/b 0|\(echo \{[^{}\r\n]*\}& exit 0\))$/i
export const POWERSHELL_NATIVE_BRANCH =
  /^\$p\s*=\s*Join-Path\s+\$env:USERPROFILE\s+'\.orca\\agent-hooks\\orca-agent-hook\.exe';\s*if\s*\(\s*Test-Path\s+-LiteralPath\s+\$p\s+-PathType\s+Leaf\s*\)\s*\{\s*&\s+\$p\s+([^;{}]+?);\s*exit\s+\$LASTEXITCODE\s*\}(.*)$/i

export function isManagedScriptPathValue(
  pathValue: string,
  scriptNames: ReadonlySet<string>
): boolean {
  // Shell-quoted Windows paths (jcode) double their separators.
  const normalized = pathValue.replaceAll('\\', '/')
  const match = normalized.match(/(?:^|\/)agent-hooks\/+([^/]+)$/)
  return match !== null && scriptNames.has(match[1])
}

export function isOrcaPosixFallback(fallback: string): boolean {
  let rest = fallback.trim()
  rest = rest.replace(/^printf[ \t]+'%s\\n'[ \t]+'[^']*'(?:\\''[^']*')*;?\s*/, '')
  rest = rest.replace(/^printf[ \t]+'(?:[^']|'\\'')*\\n';?\s*/, '')
  if (rest.startsWith(WINDOWS_GIT_BASH_HOOK_ENVIRONMENT_GUARD)) {
    rest = rest.slice(WINDOWS_GIT_BASH_HOOK_ENVIRONMENT_GUARD.length).trimStart()
    if (rest.startsWith(';')) {
      rest = rest.slice(1).trimStart()
    }
  }
  if (rest.endsWith("; printf '{}\\n'")) {
    rest = rest.slice(0, -"; printf '{}\\n'".length).trimEnd()
  }
  return (
    rest === '' ||
    rest === ':' ||
    rest === 'exit 0' ||
    rest === POSIX_HOOK_STDIN_DRAIN_COMMAND ||
    rest === POSIX_HOOK_NEUTRAL_JSON_EXEC_DRAIN_COMMAND ||
    rest === POSIX_HOOK_STDIN_BACKGROUND_DRAIN_COMMAND ||
    /^cat[ \t]+>\/dev\/null[ \t]+2>&1[ \t]*\|\|[ \t]*:$/.test(rest)
  )
}

export function isNativeInvocationArgs(args: readonly string[], agentName: string): boolean {
  if (args.length === 0 || args[0] !== agentName) {
    return false
  }
  let sawPositional = false
  let sawFlag = false
  for (const arg of args.slice(1)) {
    if (NATIVE_FLAGS.has(arg)) {
      sawFlag = true
      continue
    }
    if (sawFlag || !NATIVE_ARG_TOKEN.test(arg) || arg.startsWith('--') || sawPositional) {
      return false
    }
    sawPositional = true
  }
  return true
}

function isBareNativeExecutableCommand(command: string, agentName: string): boolean {
  const trimmed = command.trim().replace(WINDOWS_PANE_GUARD_PREFIX, '')
  if (!trimmed) {
    return false
  }
  let exeToken: string
  let rest: string
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const quote = trimmed[0]
    const closeIdx = trimmed.indexOf(quote, 1)
    if (closeIdx === -1) {
      return false
    }
    exeToken = trimmed.slice(1, closeIdx)
    rest = trimmed.slice(closeIdx + 1)
  } else {
    const splitIdx = trimmed.search(/\s/)
    if (splitIdx === -1) {
      return false
    }
    exeToken = trimmed.slice(0, splitIdx)
    rest = trimmed.slice(splitIdx)
    if (SHELL_METACHAR_PATTERN.test(exeToken)) {
      return false
    }
  }
  // A quoted path may hold metacharacters (C:\Users\Tom & Jerry); outside it they make a composite.
  if (SHELL_METACHAR_PATTERN.test(rest)) {
    return false
  }
  if (!NATIVE_EXE_SUFFIX.test(exeToken.replaceAll('\\', '/'))) {
    return false
  }
  const args = rest.trim().split(/\s+/).filter(Boolean)
  return isNativeInvocationArgs(args, agentName)
}

export function isManagedPosixGuardedNativeCommand(command: string, agentName: string): boolean {
  let rest = command.trim()
  if (rest.startsWith(POSIX_HOOK_ASYNC_FLAG)) {
    rest = rest.slice(POSIX_HOOK_ASYNC_FLAG.length).trimStart()
  }
  const match = rest.match(POSIX_NATIVE_GUARDED_COMMAND)
  if (!match) {
    return false
  }
  const args = match[2].trim().split(/\s+/)
  return isNativeInvocationArgs(args, agentName) && isOrcaPosixFallback(match[3] ?? match[4])
}

function isManagedCodexNativeCommand(command: string, agentName: string): boolean {
  const trimmed = command.trim()
  const current = trimmed.match(CODEX_NATIVE_FORM_4)
  if (current) {
    return current[1] === agentName && isOrcaPosixFallback(current[2])
  }
  return trimmed.match(CODEX_NATIVE_FORM_3)?.[1] === agentName
}

export function isManagedNativeExecutableCommand(command: string, agentName: string): boolean {
  return (
    isManagedPosixGuardedNativeCommand(command, agentName) ||
    isManagedCodexNativeCommand(command, agentName) ||
    isBareNativeExecutableCommand(command, agentName)
  )
}

export function parseNativeWindowsGuardedCmd(
  command: string
): { exePath: string; args: string[] } | null {
  const prefix = command.trim().match(WINDOWS_NATIVE_GUARDED_CMD_PREFIX)
  if (!prefix) {
    return null
  }
  if (!/(?:^|[\\/])cmd\.exe$/i.test(prefix[1])) {
    return null
  }
  const rest = command.trim().slice(prefix[0].length)
  const separator = rest.indexOf(' || ')
  if (separator === -1) {
    return null
  }
  const invocation = rest.slice(0, separator).trim()
  const fallback = rest.slice(separator + 4).trim()
  if (!WINDOWS_NATIVE_CMD_FALLBACK.test(fallback)) {
    return null
  }
  let exePath: string
  let argsPart: string
  if (invocation.startsWith('"')) {
    const closeIdx = invocation.indexOf('"', 1)
    if (closeIdx === -1) {
      return null
    }
    exePath = invocation.slice(1, closeIdx)
    argsPart = invocation.slice(closeIdx + 1).trim()
  } else {
    const tokens = invocation.split(/[ \t]+/)
    let argStart = tokens.length
    while (argStart > 1 && NATIVE_ARG_TOKEN.test(tokens[argStart - 1])) {
      argStart--
    }
    exePath = tokens.slice(0, argStart).join(' ')
    argsPart = tokens.slice(argStart).join(' ')
  }
  if (!NATIVE_EXE_SUFFIX.test(exePath.replaceAll('\\', '/'))) {
    return null
  }
  const args = argsPart ? argsPart.split(/\s+/) : []
  return { exePath, args }
}
