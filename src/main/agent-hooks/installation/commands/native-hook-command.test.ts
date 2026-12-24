import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  appendNativeHookCommandArgument,
  buildNativeHookCommand,
  buildPosixNativeHookCommand,
  buildWindowsNativeHookCommand,
  buildWindowsRuntimeHomeNativeHookCommand,
  isNativeHookCommand
} from './native-hook-command'
import {
  buildLegacyCodexHookCommand,
  buildNativeCodexHookCommand
} from '../../../codex/hooks/definitions/codex-hook-command-form'
import { getAntigravityNativeCommand } from '../../../antigravity/hook-command'
import { ANTIGRAVITY_EVENTS } from '../../../antigravity/hook-events'
import { getAntigravityNativeTuiStateCommand } from '../../../antigravity/tui-state-settings'
import { getKiroStandaloneNativeCommand } from '../../../kiro/hook-settings'
import { getCursorNativeCommand } from '../../../cursor/hook-script'

const EXE = '/home/dev/.orca/agent-hooks/orca-agent-hook'
const WIN_EXE = 'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe'
const WIN_SAFE_EXE = 'C:/Users/dev/.orca/agent-hooks/orca-agent-hook.exe'
const POSIX_EXE = '"${HOME-}/.orca/agent-hooks/orca-agent-hook"'
const DRAIN = '{ command -p cat 2>/dev/null || cat; } >/dev/null 2>&1 || :'
/** Skipped when the binary answered or a signal ended it. */
const otherwise = (fallback: string): string => `|| [ $? -ge 128 ] || { ${fallback}; }`
const WIN_SPACED_EXE = 'C:\\Users\\Jane Doe\\.orca\\agent-hooks\\orca-agent-hook.exe'

describe('native hook command builders', () => {
  it('builds the short guarded POSIX command and fallbacks', () => {
    expect(buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' })).toBe(
      `[ -x ${POSIX_EXE} ] && ${POSIX_EXE} claude ${otherwise(`printf '{}\\n'; ${DRAIN}`)}`
    )
    expect(buildPosixNativeHookCommand('claude')).toBe(
      `[ -x ${POSIX_EXE} ] && ${POSIX_EXE} claude ${otherwise(DRAIN)}`
    )
    expect(
      buildPosixNativeHookCommand('antigravity', {
        args: ['Stop'],
        fallbackStdout: '{"decision":""}'
      })
    ).toBe(
      `[ -x ${POSIX_EXE} ] && ${POSIX_EXE} antigravity Stop ${otherwise(`printf '%s\\n' '{"decision":""}'; ${DRAIN}`)}`
    )
  })

  it('validates agent names and positional arguments', () => {
    expect(() => buildPosixNativeHookCommand('Claude')).toThrow(/Invalid/)
    expect(() => buildPosixNativeHookCommand('claude', { args: ['bad arg'] })).toThrow(/Invalid/)
    expect(() => buildPosixNativeHookCommand('claude', { args: ['a;b'] })).toThrow(/Invalid/)
  })

  it('builds Windows direct, PowerShell, and encoded commands', () => {
    expect(buildWindowsNativeHookCommand(WIN_EXE, 'claude', { fallbackStdout: '{}' })).toBe(
      `${WIN_SAFE_EXE} claude`
    )
    const spaced = buildWindowsNativeHookCommand(WIN_SPACED_EXE, 'claude', { fallbackStdout: '{}' })
    expect(spaced).toContain('-EncodedCommand ')
    expect(isNativeHookCommand(spaced)).toBe(true)
    const ps = buildWindowsNativeHookCommand(WIN_EXE, 'qoder', {
      fallbackStdout: '{}',
      shell: 'powershell'
    })
    expect(ps).toContain('[Console]::InputEncoding = New-Object System.Text.UTF8Encoding;')
    expect(ps).toContain(
      `$p = Join-Path $env:USERPROFILE '.orca\\agent-hooks\\orca-agent-hook.exe'; if (Test-Path -LiteralPath $p -PathType Leaf) { & $p qoder; exit $LASTEXITCODE }; Write-Output '{}'; exit 0`
    )
    const encoded = buildWindowsNativeHookCommand(
      '\\\\server\\share\\orca-agent-hook.exe',
      'claude',
      {
        fallbackStdout: '{}'
      }
    )
    expect(encoded).toContain('-EncodedCommand ')
    expect(isNativeHookCommand(encoded)).toBe(true)
  })

  it('picks platform through buildNativeHookCommand', () => {
    expect(buildNativeHookCommand(EXE, 'qoder', { platform: 'linux' })).toContain(
      '"${HOME-}/.orca/agent-hooks/orca-agent-hook" qoder'
    )
    expect(buildNativeHookCommand(WIN_EXE, 'qoder', { platform: 'win32' })).toBe(
      `${WIN_SAFE_EXE} qoder`
    )
  })

  it('appends flags before the POSIX fallback and to PowerShell branches', () => {
    const posix = buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' })
    expect(appendNativeHookCommandArgument(posix, '--async')).toBe(
      `[ -x ${POSIX_EXE} ] && ${POSIX_EXE} claude --async ${otherwise(`printf '{}\\n'; ${DRAIN}`)}`
    )
    const ps = buildWindowsNativeHookCommand(WIN_EXE, 'claude', {
      fallbackStdout: '{}',
      shell: 'powershell'
    })
    expect(appendNativeHookCommandArgument(ps, '--async')).toContain('& $p claude --async; exit')
    expect(appendNativeHookCommandArgument(posix, '--bad flag')).toBeNull()
  })

  it('detects native executable commands without matching Codex legacy form 2', () => {
    expect(isNativeHookCommand(buildPosixNativeHookCommand('claude'))).toBe(true)
    expect(
      isNativeHookCommand(
        buildNativeCodexHookCommand('/home/dev/.orca/agent-hooks/codex-hook.sh', 'linux')
      )
    ).toBe(true)
    expect(
      isNativeHookCommand(
        buildLegacyCodexHookCommand('/home/dev/.orca/agent-hooks/codex-hook.sh', 'linux')
      )
    ).toBe(false)
  })
})

describe.skipIf(process.platform === 'win32')('native hook commands run by a POSIX shell', () => {
  let home: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'orca-native-cmd-'))
  })

  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  function installBinary(content: string | Buffer): void {
    const dir = join(home, '.orca', 'agent-hooks')
    mkdirSync(dir, { recursive: true })
    for (const name of ['orca-agent-hook', 'orca-agent-hook.exe']) {
      writeFileSync(join(dir, name), content)
      chmodSync(join(dir, name), 0o755)
    }
  }

  const installFakeBinary = (script: string): void => installBinary(`#!/bin/sh\n${script}\n`)

  /** Runs the command with stdin left open; null status means it never returned. */
  function runWithOpenStdin(command: string, env: Record<string, string> = {}) {
    return new Promise<{ status: number | null; stdout: string }>((resolve) => {
      const child = spawn('/bin/sh', ['-c', command], {
        env: { PATH: process.env.PATH, HOME: home, ...env },
        stdio: ['pipe', 'pipe', 'ignore']
      })
      let stdout = ''
      child.stdout.on('data', (chunk) => (stdout += String(chunk)))
      const timer = setTimeout(() => child.kill('SIGKILL'), 5_000)
      child.on('exit', (status) => {
        clearTimeout(timer)
        child.stdin.destroy()
        resolve({ status, stdout })
      })
    })
  }

  const codexCommand = buildNativeCodexHookCommand('/unused/codex-hook.sh', 'linux')

  // An ELF header the kernel refuses, as for a truncated copy or another architecture.
  const CORRUPT_BINARY = Buffer.concat([
    Buffer.from('\x7fELF\x02\x01\x01', 'latin1'),
    Buffer.alloc(4096, 0xff)
  ])
  const COMMANDS: [name: string, command: string, fallbackStdout: string][] = [
    ['a silent agent', buildPosixNativeHookCommand('gemini'), ''],
    ['a JSON agent', buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' }), '{}\n'],
    ['Cursor', getCursorNativeCommand(EXE, 'beforeShellExecution'), '{}\n'],
    ['Cursor prompt', getCursorNativeCommand(EXE, 'beforeSubmitPrompt'), '{"continue":true}\n'],
    ['Codex', codexCommand, ''],
    [
      'Antigravity Stop',
      getAntigravityNativeCommand(
        ANTIGRAVITY_EVENTS.find((e) => e.eventName === 'Stop')!,
        EXE
      ),
      '{"decision":""}\n'
    ],
    ['the Git Bash status line', buildWindowsRuntimeHomeNativeHookCommand('claude-statusline'), '']
  ]
  const BINARIES: [state: string, install: () => void, answer: string | null][] = [
    ['is missing', () => undefined, null],
    ['is corrupt', () => installBinary(CORRUPT_BINARY), null],
    ['has no usable interpreter', () => installBinary('#!/nonexistent/loader\n'), null],
    [
      'is killed by a signal',
      () => installFakeBinary("cat >/dev/null; printf 'answer'; kill -KILL $$"),
      'answer'
    ],
    ['answers', () => installFakeBinary("cat >/dev/null; printf 'answer'"), 'answer']
  ]

  it.each(
    BINARIES.flatMap(([state, install, answer]) =>
      COMMANDS.map(([name, command, fallback]) => ({
        name,
        state,
        install,
        command,
        stdout: answer ?? fallback
      }))
    )
  )(
    'answers once and reads all of stdin for $name when the binary $state',
    ({ install, command, stdout }) => {
      install()
      const marker = join(home, 'writer-finished')
      // Larger than a pipe buffer, so the writer dies of SIGPIPE when nobody reads.
      const result = spawnSync(
        '/bin/sh',
        ['-c', `{ head -c 1000000 /dev/zero && : >"$MARKER"; } | /bin/sh -c "$HOOK"`],
        {
          env: {
            PATH: process.env.PATH,
            HOME: home,
            MARKER: marker,
            HOOK: command,
            // The Git Bash form leaves stdin alone outside Orca.
            ORCA_AGENT_HOOK_PORT: '1',
            ORCA_AGENT_HOOK_TOKEN: 'token',
            ORCA_PANE_KEY: 'pane'
          }
        }
      )
      expect(result.status).toBe(0)
      expect(String(result.stdout)).toBe(stdout)
      expect(existsSync(marker)).toBe(true)
    }
  )

  it.each([
    ...ANTIGRAVITY_EVENTS.map((event): string[] => [
      event.eventName,
      getAntigravityNativeCommand(event, EXE)
    ]),
    ['TUI state', getAntigravityNativeTuiStateCommand(EXE)]
  ])('returns for Antigravity %s while stdin stays open', async (_name, command) => {
    expect(command).toContain('exec 3<&0')
    expect((await runWithOpenStdin(command)).status).toBe(0)
    installBinary(CORRUPT_BINARY)
    expect((await runWithOpenStdin(command)).status).toBe(0)
  })

  it('starts the Kiro standalone binary only inside an Orca pane', async () => {
    installFakeBinary("printf 'started'; cat")
    const command = getKiroStandaloneNativeCommand(EXE)
    expect(await runWithOpenStdin(command)).toEqual({ status: 0, stdout: '' })
    const inPane = spawnSync('/bin/sh', ['-c', command], {
      env: { PATH: process.env.PATH, HOME: home, ORCA_PANE_KEY: 'pane' },
      input: ''
    })
    expect(String(inPane.stdout)).toBe('started')
  })
})
