import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import { claudeScript, normalizeEnvelope, normalizeStdout } from './native-hook-parity-assertions'
import {
  describePosix,
  MAIN_AGENT_PID,
  PANE_KEY,
  parityBinaryPath,
  readSpool,
  SECRET_TOKEN,
  spawnAndCollect,
  spoolFilePath,
  standardEnv,
  TUI_CONVERSATION_ID
} from './native-hook-parity-env.test-support'
import { createParityHarness } from './native-hook-parity-harness.test-support'

const harness = createParityHarness()

beforeAll(async () => {
  await harness.start()
}, 60_000)

afterEach(() => {
  harness.reset()
})

afterAll(async () => {
  await harness.stop()
})

const STOP = '{"hook_event_name":"Stop"}'
const TOOL = '{"hook_event_name":"PreToolUse","tool_name":"Bash"}'
const tuiStampFile = (workDir: string): string =>
  join(workDir, 'endpoint', 'hook-metadata', `agy-conv-${PANE_KEY.replace(/[/:]/g, '_')}`)

describePosix('native hook binary: version and token recovery', () => {
  it('prints its version for --version without reading stdin', async () => {
    const result = await harness.runBinary(
      ['--version'],
      standardEnv(harness.makeWorkDir('version')),
      { keepStdinOpen: true, timeoutMs: 4000 }
    )
    expect(result).toMatchObject({ code: 0, timedOut: false })
    expect(normalizeStdout(result.stdout)).toMatch(/^orca-agent-hook \d+\.\d+\.\d+\S*\n$/)
  })

  for (const [name, ancestorEnv, posts] of [
    ['recovers a stripped token from the nearest ancestor that has one', {}, true],
    [
      'recovers no token through an ancestor with hooks disabled',
      { ORCA_AGENT_HOOKS_DISABLED: '1' },
      false
    ]
  ] as const) {
    it(`command-code ${name}`, async () => {
      const env = standardEnv(harness.makeWorkDir('ancestor-token'), {
        ORCA_AGENT_HOOK_PORT: String(harness.getServerPort()),
        ORCA_AGENT_HOOK_TOKEN: SECRET_TOKEN,
        ...ancestorEnv
      })
      const result = await spawnAndCollect(
        '/bin/sh',
        [
          '-c',
          'env -u ORCA_AGENT_HOOK_TOKEN -u ORCA_AGENT_HOOKS_DISABLED "$1" command-code; exit $?',
          'command-code-host',
          parityBinaryPath!
        ],
        { env, stdin: '{"event":"Stop"}' }
      )
      expect(result).toMatchObject({ code: 0, timedOut: false, stdout: '' })
      expect(harness.getRequests()).toHaveLength(posts ? 1 : 0)
      if (posts) {
        expect(harness.getRequests()[0]!.headers['x-orca-agent-hook-token']).toBe(SECRET_TOKEN)
      }
    })
  }
})

describePosix('native hook binary: Claude decisions', () => {
  for (const [label, response] of [
    ['invalid', { status: 200, body: 'not-a-decision', contentType: 'text/plain' }],
    [
      'PreToolUse-shaped',
      {
        status: 200,
        body: '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}',
        contentType: 'application/json'
      }
    ],
    ['empty', { status: 204, body: '' }]
  ] as const) {
    it(`falls back to {} for a(n) ${label} PermissionRequest response`, async () => {
      await harness.runPair({
        label: `claude-permission-${label}`,
        script: claudeScript(),
        binArgs: ['claude'],
        legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
        stdin: '{"hook_event_name":"PermissionRequest","tool_name":"Bash"}',
        responder: () => response,
        expectedRequests: 1,
        assertResults: ({ binary }) => {
          expect(binary.code).toBe(0)
          expect(normalizeStdout(binary.stdout)).toBe('{}\n')
        }
      })
    })
  }

  // The PermissionRequest reply takes 10 s, past the default test timeout.
  it('gives up on PreToolUse after 8s but keeps waiting for a PermissionRequest decision', async () => {
    const permission =
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'
    const sockets = new Set<Socket>()
    const slow = createServer((socket) => {
      sockets.add(socket)
      socket.on('error', () => undefined)
      setTimeout(() => {
        if (!socket.destroyed) {
          socket.end(
            `HTTP/1.1 200 OK\r\nContent-Length: ${permission.length}\r\nConnection: close\r\n\r\n${permission}`
          )
        }
      }, 10_000)
    })
    await new Promise<void>((done) => slow.listen(0, '127.0.0.1', done))
    const address = slow.address()
    const port = typeof address === 'object' && address ? address.port : 0
    try {
      const run = (event: string) =>
        harness.runBinary(
          ['claude'],
          harness.serverEnv(harness.makeWorkDir(event), 'raw-json-v1', {}, { port }),
          { stdin: `{"hook_event_name":"${event}","tool_name":"Bash"}`, timeoutMs: 20_000 }
        )
      const [pre, request] = await Promise.all([run('PreToolUse'), run('PermissionRequest')])
      expect(normalizeStdout(pre.stdout)).toBe('{}\n')
      expect(pre.elapsedMs).toBeGreaterThanOrEqual(7_900)
      expect(pre.elapsedMs).toBeLessThan(9_900)
      expect(normalizeStdout(request.stdout)).toBe(`${permission}\n`)
    } finally {
      sockets.forEach((socket) => socket.destroy())
      await new Promise<void>((done) => slow.close(() => done()))
    }
  }, 30_000)
})

describePosix('native hook binary: offline spool file', () => {
  const offlineEnv = (workDir: string) =>
    harness.serverEnv(workDir, 'raw-json-v1', {}, { port: harness.getClosedPort() })

  const existingSpool = (workDir: string, content: string): string => {
    const file = spoolFilePath(workDir)
    mkdirSync(dirname(file), { recursive: true, mode: 0o755 })
    writeFileSync(file, content, { mode: 0o644 })
    return file
  }

  it('narrows the folder to 0700 and the file to 0600 and appends within 7 days', async () => {
    const workDir = harness.makeWorkDir('spool-mode')
    const env = offlineEnv(workDir)
    const file = existingSpool(workDir, 'kept\n')
    // ast-grep-ignore: test-no-wall-clock -- the binary ages the spool file by the real clock
    const recent = Date.now() / 1000 - 6 * 24 * 3600
    utimesSync(file, recent, recent)
    await harness.runBinary(['claude'], env, { stdin: STOP })
    expect(statSync(dirname(file)).mode & 0o777).toBe(0o700)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readSpool(workDir)).toMatch(/^kept\n\n\{.*"hook_event_name":"Stop"/)
  })

  it('starts the file over once it is older than 7 days', async () => {
    const workDir = harness.makeWorkDir('spool-expired')
    const env = offlineEnv(workDir)
    const file = existingSpool(workDir, 'expired\n')
    // ast-grep-ignore: test-no-wall-clock -- the binary ages the spool file by the real clock
    const old = Date.now() / 1000 - 8 * 24 * 3600
    utimesSync(file, old, old)
    await harness.runBinary(['claude'], env, { stdin: STOP })
    expect(readSpool(workDir)).not.toContain('expired')
    expect(readSpool(workDir)).toContain('"hook_event_name":"Stop"')
  })

  for (const [name, stdin, extraEnv, size, appended] of [
    ['an event at 5 MiB', STOP, {}, 5 * 1024 * 1024, false],
    ['an event below 5 MiB', STOP, {}, 5 * 1024 * 1024 - 1, true],
    ['a tool event at 4 MiB', TOOL, { ORCA_HOOK_SPOOL_TOOL_EVENTS: '1' }, 4 * 1024 * 1024, false],
    ['a tool event below 4 MiB', TOOL, { ORCA_HOOK_SPOOL_TOOL_EVENTS: '1' }, 4_000_000, true]
  ] as const) {
    it(`${appended ? 'appends' : 'drops'} ${name}`, async () => {
      const workDir = harness.makeWorkDir('spool-cap')
      const env = { ...offlineEnv(workDir), ...extraEnv }
      const file = existingSpool(workDir, '')
      truncateSync(file, size)
      await harness.runBinary(['claude'], env, { stdin })
      if (appended) {
        expect(statSync(file).size).toBeGreaterThan(size)
      } else {
        expect(statSync(file).size).toBe(size)
      }
    })
  }
})

describePosix('native hook binary: bounded stdin', () => {
  const idle = JSON.stringify({ conversation_id: TUI_CONVERSATION_ID, agent_state: 'idle' })

  for (const [name, args, stdin, posts, minMs, maxMs] of [
    ['antigravity without input', ['antigravity', 'Stop'], undefined, 1, 1_900, 2_900],
    ['antigravity with a partial object', ['antigravity', 'Stop'], '{"a":', 1, 900, 1_900],
    ['grok without input', ['grok'], undefined, 0, 4_900, 6_400],
    ['grok with a partial object', ['grok'], '{"a":', 1, 1_400, 4_900],
    ['the TUI state without input', ['antigravity-tui-state'], undefined, 0, 1_900, 2_900],
    ['a complete TUI state', ['antigravity-tui-state'], idle, 1, 0, 900]
  ] as const) {
    it(`exits for ${name} while stdin stays open`, async () => {
      const result = await harness.runBinary(
        args,
        harness.serverEnv(harness.makeWorkDir('held-open')),
        { stdin, keepStdinOpen: true, timeoutMs: 10_000 }
      )
      expect(result).toMatchObject({ code: 0, timedOut: false })
      expect(harness.getRequests()).toHaveLength(posts)
      expect(result.elapsedMs).toBeGreaterThanOrEqual(minMs)
      expect(result.elapsedMs).toBeLessThan(maxMs)
    })
  }

  for (const [args, minMs, maxMs] of [
    [['antigravity', 'Stop'], 2_900, 4_500],
    [['grok'], 6_400, 8_000],
    [['antigravity-tui-state'], 2_900, 4_500]
  ] as const) {
    it(`stops reading an endless trickle for ${args[0]}`, async () => {
      const result = await spawnAndCollect(
        '/bin/sh',
        [
          '-c',
          '(printf "{"; while printf " "; do sleep 0.2; done) 2>/dev/null | "$@"',
          'trickle',
          parityBinaryPath!,
          ...args
        ],
        { env: harness.serverEnv(harness.makeWorkDir('trickle')), timeoutMs: 12_000 }
      )
      expect(result).toMatchObject({ code: 0, timedOut: false })
      expect(result.elapsedMs).toBeGreaterThanOrEqual(minMs)
      expect(result.elapsedMs).toBeLessThan(maxMs)
    })
  }

  const padded = (value: object, bytes: number): string => {
    const text = JSON.stringify({ ...value, pad: '' })
    return text.replace('"pad":""', `"pad":"${'x'.repeat(bytes - text.length)}"`)
  }

  for (const [args, value, limit] of [
    [['antigravity', 'Stop'], { step: 1 }, 1_000_000],
    [['grok'], { step: 1 }, 1_000_000],
    [
      ['antigravity-tui-state'],
      { conversation_id: TUI_CONVERSATION_ID, agent_state: 'idle' },
      64 * 1024
    ]
  ] as const) {
    it(`sends nothing for ${args[0]} input over ${limit} bytes`, async () => {
      const run = (bytes: number) =>
        harness.runBinary(args, harness.serverEnv(harness.makeWorkDir('byte-cap')), {
          stdin: padded(value, bytes)
        })
      expect(await run(limit + 1)).toMatchObject({ code: 0, timedOut: false })
      expect(harness.getRequests()).toHaveLength(0)
      // Form encoding and metadata share the 1,000,000-byte request limit, so stay clear of it here.
      expect(await run(limit - 4096)).toMatchObject({ code: 0, timedOut: false })
      expect(harness.getRequests()).toHaveLength(1)
    })
  }
})

describePosix('native hook binary: statusline clock and TUI agent PID', () => {
  it('throttles by wall-clock seconds when the payload has no duration', async () => {
    const workDir = harness.makeWorkDir('statusline-clock')
    const env = harness.serverEnv(workDir)
    const stamp = join(workDir, `orca-claude-statusline-last-${PANE_KEY.slice(-36)}`)
    const stdin = '{"rate_limits":{"five_hour":{"used_percentage":10}}}'
    // ast-grep-ignore: test-no-wall-clock -- the binary throttles the status line by the real clock
    const before = Math.floor(Date.now() / 1000)
    await harness.runBinary(['claude-statusline'], env, { stdin })
    const first = Number(readFileSync(stamp, 'utf8'))
    expect(first).toBeGreaterThanOrEqual(before)
    // ast-grep-ignore: test-no-wall-clock -- the binary throttles the status line by the real clock
    expect(first).toBeLessThanOrEqual(Math.floor(Date.now() / 1000))
    await harness.runBinary(['claude-statusline'], env, { stdin })
    expect(harness.getRequests()).toHaveLength(1)
    writeFileSync(stamp, String(first - 60))
    await harness.runBinary(['claude-statusline'], env, { stdin })
    expect(harness.getRequests()).toHaveLength(2)
  })

  it('stamps the detected agent process when ORCA_HOOK_AGENT_PID is unset', async () => {
    const workDir = harness.makeWorkDir('tui-pid')
    const env = harness.serverEnv(workDir, undefined, { ORCA_HOOK_AGENT_PID: undefined })
    await harness.runBinary(['antigravity-tui-state'], env, {
      stdin: JSON.stringify({ conversation_id: TUI_CONVERSATION_ID, agent_state: 'idle' })
    })
    expect(existsSync(tuiStampFile(workDir))).toBe(true)
    expect(readFileSync(tuiStampFile(workDir), 'utf8')).toBe(
      `${harness.getServerPort()}:${MAIN_AGENT_PID}:${TUI_CONVERSATION_ID}\n`
    )
    expect(normalizeEnvelope(harness.getRequests()[0]!).agentProcess).toContain(
      `"pid":${MAIN_AGENT_PID},`
    )
  })
})
