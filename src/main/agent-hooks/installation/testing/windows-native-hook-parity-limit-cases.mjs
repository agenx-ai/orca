import { copyFile, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'

import {
  assertDeepEqual,
  assertMatch,
  assertResult,
  assertTruthy,
  IS_WIN,
  PANE_KEY,
  STAMP_PANE_ID,
  stopLine,
  TUI_CONVERSATION_ID
} from './windows-native-hook-parity-assertions.mjs'

const idleLine = (pad = '') =>
  JSON.stringify({ conversation_id: TUI_CONVERSATION_ID, agent_state: 'idle', pad })

export function registerLimitParityCases(test, harness, binaryPath) {
  test('contract', '--version prints the build version', async () => {
    const { env } = harness.makeServerEnv(harness.makeWorkDir('version'))
    const result = await harness.runBinary(['--version'], env, { keepStdinOpen: true })
    assertDeepEqual(result.code, 0, '--version exit code')
    assertMatch(result.stdout, /^orca-agent-hook \d+\.\d+\.\d+\S*\r?\n$/, '--version output')
  })

  test('claude', 'only POSIX buffers events while the listener is unreachable', async () => {
    const workDir = harness.makeWorkDir('spool')
    const { env } = harness.makeServerEnv(workDir, { port: harness.getClosedPort() })
    const result = await harness.runBinary(['claude'], env, {
      stdin: '{"hook_event_name":"Stop"}'
    })
    assertResult(result, stopLine, { label: 'claude offline' })
    const spooled = await stat(join(workDir, 'endpoint', 'spool')).then(
      () => true,
      () => false
    )
    assertDeepEqual(spooled, !IS_WIN, 'spool folder present')
  })

  /** @type {[string, string[], string | undefined, number, number][]} */
  const heldOpen = [
    ['antigravity', ['antigravity', 'PreToolUse'], undefined, 1, 1900],
    ['antigravity', ['antigravity', 'PreToolUse'], '{"a":', 1, 900],
    ['grok', ['grok'], undefined, 0, 4900],
    ['grok', ['grok'], '{"a":', 1, 1400],
    ['antigravity-tui-state', ['antigravity-tui-state'], undefined, 0, 1900],
    ['antigravity-tui-state', ['antigravity-tui-state'], idleLine(), 1, 0]
  ]
  for (const [target, args, stdin, posts, minMs] of heldOpen) {
    test(target, `returns on its own for held-open input ${stdin ?? '(none)'}`, async () => {
      const { env } = harness.makeServerEnv(harness.makeWorkDir('held-open'))
      const result = await harness.runBinary(args, env, { stdin, keepStdinOpen: true })
      assertResult(result, '', { label: `${target} held-open` })
      assertDeepEqual(harness.getRequests().length, posts, `${target} request count`)
      assertTruthy(result.elapsedMs >= minMs, `${target} returned after ${result.elapsedMs} ms`)
    })
  }

  test('antigravity-tui-state', 'ignores input over 64 KiB', async () => {
    const { env } = harness.makeServerEnv(harness.makeWorkDir('tui-cap'))
    const over = await harness.runBinary(['antigravity-tui-state'], env, {
      stdin: idleLine('x'.repeat(65_536))
    })
    assertResult(over, '', { label: 'tui over cap' })
    assertDeepEqual(harness.getRequests().length, 0, 'tui over cap request count')
    const under = await harness.runBinary(['antigravity-tui-state'], env, {
      stdin: idleLine('x'.repeat(60_000))
    })
    assertResult(under, '', { label: 'tui under cap' })
    assertDeepEqual(harness.getRequests().length, 1, 'tui under cap request count')
  })

  test('claude-statusline', 'uses Unix seconds when the payload has no duration', async () => {
    const workDir = harness.makeWorkDir('statusline-clock')
    const { env } = harness.makeServerEnv(workDir)
    const before = Math.floor(Date.now() / 1000)
    const result = await harness.runBinary(['claude-statusline'], env, {
      stdin: '{"rate_limits":{}}'
    })
    assertResult(result, '', { label: 'statusline clock' })
    const stamp = Number(
      await readFile(join(workDir, `orca-claude-statusline-last-${STAMP_PANE_ID}`), 'utf8')
    )
    assertTruthy(
      stamp >= before && stamp <= Date.now() / 1000,
      `statusline stamp ${stamp} is not the current Unix time`
    )
  })

  if (IS_WIN) {
    test('antigravity-tui-state', 'stamps its agy.exe ancestor without an agent PID', async () => {
      const workDir = harness.makeWorkDir('tui-agy')
      const { env } = harness.makeServerEnv(workDir, {
        overrides: { ORCA_HOOK_AGENT_PID: undefined }
      })
      const agent = join(workDir, 'agy.exe')
      await copyFile(process.execPath, agent)
      const run = await runProcess({
        program: agent,
        args: [
          '-e',
          `require('node:child_process').spawnSync(process.argv[1], ['antigravity-tui-state'], { input: process.argv[2], windowsHide: true }); process.stdout.write(String(process.pid))`,
          binaryPath,
          idleLine()
        ],
        env,
        timeoutMs: 20_000
      })
      assertDeepEqual(run.code, 0, 'agy.exe exit code')
      const stamp = await readFile(
        join(workDir, 'endpoint', 'hook-metadata', `agy-conv-${PANE_KEY.replace(/[/:]/g, '_')}`),
        'utf8'
      )
      assertDeepEqual(
        stamp,
        `${harness.getServerPort()}:${run.stdout}:${TUI_CONVERSATION_ID}\n`,
        'tui stamp from agy.exe'
      )
    })
  }
}
