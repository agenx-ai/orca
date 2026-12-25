import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../../../shared/file-write/windows-transient-lock-removal'
import { buildNativeCodexHookCommand } from '../../../codex/hooks/definitions/codex-hook-command-form'
import { resolveGitBashPath } from '../../../pty/shell-startup/git-bash'
import {
  buildWindowsNativeHookCommand,
  buildWindowsRuntimeHomeNativeHookCommand
} from '../commands/native-hook-command'
import { buildWindowsNativeHookGuard } from '../commands/windows-native-hook-guard-command'
import { parityBinaryPath } from './native-hook-parity-env.test-support'

type Host = 'cmd' | 'powershell' | 'git-bash'

const canRun = process.platform === 'win32' && parityBinaryPath !== undefined
const gitBash = canRun ? resolveGitBashPath() : null
const payload = '{"hook_event_name":"Stop","note":"中文 & 100% !x!"}'

describe.runIf(canRun)('Windows native hook commands', () => {
  let root: string
  let server: Server
  let port: number
  let requests: { url: string | undefined; payload: string | null }[]

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'orca-hook-command-'))
    requests = []
    server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const form = new URLSearchParams(Buffer.concat(chunks).toString())
        requests.push({ url: request.url, payload: form.get('payload') })
        response.writeHead(204).end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Expected a loopback server port')
    }
    port = address.port
  })

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    removeTreeSync(root)
  })

  function installAt(homeName: string): { home: string; exe: string } {
    const home = join(root, homeName)
    const exe = join(home, '.orca', 'agent-hooks', 'orca-agent-hook.exe')
    mkdirSync(dirname(exe), { recursive: true })
    copyFileSync(parityBinaryPath!, exe)
    return { home, exe }
  }

  async function run(
    home: string,
    program: string,
    args: string[],
    input = payload,
    verbatim = false
  ): Promise<{ code: number | null; stdout: string }> {
    const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
    const result = await runProcess({
      program,
      args,
      windowsVerbatimArguments: verbatim,
      cwd: root,
      env: {
        SystemRoot: systemRoot,
        SystemDrive: process.env.SystemDrive,
        PATH: `${systemRoot}\\System32;${systemRoot}`,
        // Without it PowerShell opens the executable instead of running it: no output, no wait.
        PATHEXT: '.COM;.EXE;.BAT;.CMD',
        USERPROFILE: home,
        HOME: home,
        TEMP: root,
        TMP: root,
        ORCA_AGENT_HOOK_PORT: String(port),
        ORCA_AGENT_HOOK_TOKEN: 'fixture-token',
        ORCA_PANE_KEY: 'tab-1:11111111-2222-3333-4444-555555555555'
      },
      input,
      timeoutMs: 20_000,
      terminationBarrier: true
    })
    expect(result.timedOut).toBe(false)
    return { code: result.code, stdout: result.stdout.replaceAll('\r\n', '\n') }
  }

  function runInHost(
    host: Host,
    home: string,
    command: string,
    input = payload
  ): Promise<{ code: number | null; stdout: string }> {
    const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
    if (host === 'cmd') {
      return run(home, join(system32, 'cmd.exe'), ['/d', '/s', '/c', `"${command}"`], input, true)
    }
    if (host === 'powershell') {
      const powershell = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      return run(home, powershell, ['-NoProfile', '-Command', command], input)
    }
    return run(home, gitBash!, ['-c', command], input)
  }

  const hosts: Host[] = gitBash ? ['cmd', 'powershell', 'git-bash'] : ['cmd', 'powershell']

  it.each(hosts)('runs the bare path form under %s', async (host) => {
    const { home, exe } = installAt('plain')
    const command = buildWindowsNativeHookCommand(exe, 'claude', { fallbackStdout: '{}' })
    expect(command).toBe(`${exe.replaceAll('\\', '/')} claude`)
    expect(await runInHost(host, home, command)).toEqual({ code: 0, stdout: '{}\n' })
    expect(requests).toEqual([{ url: '/hook/claude', payload }])

    rmSync(exe)
    const missing = await runInHost(host, home, command)
    expect(missing.code).not.toBe(0)
    expect(missing.stdout).toBe('')
  })

  it.each(['plain', "Jane & O'Neil 中文"])(
    'runs the encoded and PowerShell forms for the profile %s',
    async (name) => {
      const { home, exe } = installAt(name)
      const encoded = buildWindowsNativeHookCommand('\\\\server\\share\\hook.exe', 'claude', {
        fallbackStdout: '{}'
      })
      expect(encoded).toContain('-EncodedCommand')
      const powershell = buildWindowsNativeHookCommand(exe, 'claude', {
        fallbackStdout: '{}',
        shell: 'powershell'
      })
      expect(await runInHost('cmd', home, encoded)).toEqual({ code: 0, stdout: '{}\n' })
      expect(await runInHost('powershell', home, powershell)).toEqual({ code: 0, stdout: '{}\n' })
      expect(requests).toEqual([
        { url: '/hook/claude', payload },
        { url: '/hook/claude', payload }
      ])

      rmSync(exe)
      expect(await runInHost('cmd', home, encoded)).toEqual({ code: 0, stdout: '{}\n' })
      expect(await runInHost('powershell', home, powershell)).toEqual({ code: 0, stdout: '{}\n' })
      expect(requests).toHaveLength(2)
    }
  )

  it.each(['plain', 'Jane & Doe 中文', 'a&b(1)^;=,100%TEMP%'])(
    'runs the cmd guard for the profile %s',
    async (name) => {
      const { home, exe } = installAt(name)
      const guard = buildWindowsNativeHookGuard(exe, 'claude')
      expect(guard).not.toBeNull()
      const start = () => run(home, guard!.command, [...(guard!.args ?? [])])
      expect(await start()).toEqual({ code: 0, stdout: '{}\n' })
      expect(requests).toEqual([{ url: '/hook/claude', payload }])

      rmSync(exe)
      expect(await start()).toEqual({ code: 0, stdout: '{}\n' })
      expect(requests).toHaveLength(1)
    }
  )

  it.each([
    ['plain', 'cmd'],
    ['plain', 'powershell'],
    ['Jane & Doe !x!', 'cmd'],
    ['Jane & Doe !x!', 'powershell']
  ] as const)('runs the Codex form for the profile %s under %s', async (name, host) => {
    const { home, exe } = installAt(name)
    const command = buildNativeCodexHookCommand(join(dirname(exe), 'codex-hook.cmd'))
    expect(command.includes('--%')).toBe(name !== 'plain')
    expect(await runInHost(host, home, command)).toEqual({ code: 0, stdout: '' })
    expect(requests).toEqual([{ url: '/hook/codex', payload }])

    rmSync(exe)
    const missing = await runInHost(host, home, command)
    expect(missing.code).not.toBe(0)
    expect(missing.stdout).toBe('')
  })

  it.skipIf(!gitBash)(
    'runs the Git Bash status line for a profile no shell takes bare',
    async () => {
      const { home, exe } = installAt("Jane & O'Neil 中文")
      const command = buildWindowsRuntimeHomeNativeHookCommand('claude-statusline')
      const rateLimits = '{"rate_limits":{"five_hour":{"used_percentage":10}}}'
      expect(await runInHost('git-bash', home, command, rateLimits)).toEqual({
        code: 0,
        stdout: ''
      })
      expect(requests).toEqual([{ url: '/statusline/claude', payload: rateLimits }])

      rmSync(exe)
      expect(await runInHost('git-bash', home, command, rateLimits)).toEqual({
        code: 0,
        stdout: ''
      })
      expect(requests).toHaveLength(1)
    }
  )
})
