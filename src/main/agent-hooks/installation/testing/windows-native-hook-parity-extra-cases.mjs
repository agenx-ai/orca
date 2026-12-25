import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  assertCommonRequest,
  assertDeepEqual,
  assertEnvelope,
  assertResult,
  assertTruthy,
  configDir,
  headerValue,
  IS_WIN,
  jobDir,
  PANE_KEY,
  SECRET_LAUNCH,
  STAMP_PANE_ID,
  stopLine,
  TUI_CONVERSATION_ID,
  TUI_CONVERSATION_ID_2
} from './windows-native-hook-parity-assertions.mjs'

const statuslineStampPath = (workDir) =>
  join(workDir, `orca-claude-statusline-last-${STAMP_PANE_ID}`)

const statuslinePayload = (durationMs, percentage = 10) =>
  JSON.stringify({
    rate_limits: { five_hour: { used_percentage: percentage } },
    total_duration_ms: durationMs
  })

const tuiStampPath = (workDir) =>
  join(workDir, 'endpoint', 'hook-metadata', `agy-conv-${PANE_KEY.replace(/[/:]/g, '_')}`)

const tuiIdleLine = (conversationId) =>
  JSON.stringify({ conversation_id: conversationId, agent_state: 'idle' })

const readOptional = (file) =>
  readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  })

export function registerExtraParityCases(test, harness) {
  // ---------------- simple silent agents ----------------
  for (const targetName of ['devin', 'kimi', 'muse', 'zcode', 'dsh', 'kiro']) {
    test(targetName, 'stays silent and posts form fields to its route', async () => {
      const workDir = harness.makeWorkDir(`${targetName}-form`)
      const { env } = harness.makeServerEnv(workDir)
      const result = await harness.runBinary([targetName], env, {
        stdin: JSON.stringify({ hello: 'world' })
      })
      assertResult(result, '', { label: targetName })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, `${targetName} request count`)
      const request = requestLog[0]
      assertCommonRequest(request, `/hook/${targetName}`)
      assertEnvelope(request, { hello: 'world' })
    })
  }

  test('dsh', 'supports raw-json-v1 metadata', async () => {
    const workDir = harness.makeWorkDir('dsh-raw')
    const { env } = harness.makeServerEnv(workDir, { transport: 'raw-json-v1' })
    const result = await harness.runBinary(['dsh'], env, {
      stdin: JSON.stringify({ hello: 'world' })
    })
    assertResult(result, '', { label: 'dsh raw' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'dsh raw request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/dsh')
    assertDeepEqual(
      headerValue(request, 'content-type'),
      'application/json',
      'dsh raw content-type'
    )
    assertEnvelope(request, { hello: 'world' })
  })

  test('dsh', 'restores scrubbed pane and launch aliases', async () => {
    const workDir = harness.makeWorkDir('dsh-scrub')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: {
        ORCA_PANE_KEY: undefined,
        ORCA_AGENT_PANE: PANE_KEY,
        ORCA_AGENT_LAUNCH_TOKEN: undefined,
        ORCA_AGENT_LAUNCH: SECRET_LAUNCH
      }
    })
    const result = await harness.runBinary(['dsh'], env, {
      stdin: JSON.stringify({ hello: 'world' })
    })
    assertResult(result, '', { label: 'dsh scrub restore' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'dsh scrub restore request count')
    assertCommonRequest(requestLog[0], '/hook/dsh')
    assertEnvelope(requestLog[0], { hello: 'world' })
  })

  test('devin', 'does not restore scrubbed aliases without canonical values', async () => {
    const workDir = harness.makeWorkDir('devin-alias-only')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: {
        ORCA_PANE_KEY: undefined,
        ORCA_AGENT_PANE: PANE_KEY,
        ORCA_AGENT_LAUNCH_TOKEN: undefined,
        ORCA_AGENT_LAUNCH: SECRET_LAUNCH
      }
    })
    const result = await harness.runBinary(['devin'], env, {
      stdin: JSON.stringify({ hello: 'world' })
    })
    assertResult(result, '', { label: 'devin alias-only' })
    assertDeepEqual(harness.getRequests().length, 0, 'devin alias-only request count')
  })

  // ---------------- jcode ----------------
  test('jcode', 'posts JCODE_HOOK_PAYLOAD and form extras', async () => {
    const workDir = harness.makeWorkDir('jcode-form')
    const jcodeCwd = IS_WIN ? 'C:\\work\\jcode' : '/work/jcode'
    const { env } = harness.makeServerEnv(workDir, {
      overrides: {
        JCODE_HOOK_EVENT: 'post_tool',
        JCODE_HOOK_PAYLOAD: JSON.stringify({ tool: 'bash' }),
        JCODE_HOOK_SESSION_ID: 'sess-9',
        JCODE_HOOK_CWD: jcodeCwd
      }
    })
    const result = await harness.runBinary(['jcode'], env, { stdin: 'ignored' })
    assertResult(result, '', { label: 'jcode form' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'jcode form request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/jcode')
    assertEnvelope(
      request,
      { tool: 'bash' },
      {
        fields: {
          hook_event_name: 'post_tool',
          session_id: 'sess-9',
          cwd: jcodeCwd
        }
      }
    )
  })

  test('jcode', 'drains stdin on pre_tool and still posts', async () => {
    const workDir = harness.makeWorkDir('jcode-pre-tool')
    const jcodeCwd = IS_WIN ? 'C:\\work\\jcode' : '/work/jcode'
    const { env } = harness.makeServerEnv(workDir, {
      overrides: {
        JCODE_HOOK_EVENT: 'pre_tool',
        JCODE_HOOK_PAYLOAD: JSON.stringify({ tool: 'bash', input: 'x' }),
        JCODE_HOOK_SESSION_ID: 'sess-1',
        JCODE_HOOK_CWD: jcodeCwd
      }
    })
    const result = await harness.runBinary(['jcode'], env, {
      stdin: 'd'.repeat(256 * 1024),
      timeoutMs: 10_000
    })
    assertResult(result, '', { label: 'jcode pre_tool' })
    // POSIX pre_tool detaches the observer POST so jcode sees immediate stderr EOF.
    const deadline = Date.now() + 2000
    while (harness.getRequests().length === 0 && Date.now() < deadline) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20))
    }
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'jcode pre_tool request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/jcode')
    assertEnvelope(
      request,
      { tool: 'bash', input: 'x' },
      {
        fields: {
          hook_event_name: 'pre_tool',
          session_id: 'sess-1',
          cwd: jcodeCwd
        }
      }
    )
  })

  test('jcode', 'abandoned stdin does not hang non-pre_tool events', async () => {
    const workDir = harness.makeWorkDir('jcode-abandoned-stdin')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: {
        JCODE_HOOK_EVENT: 'post_tool',
        JCODE_HOOK_PAYLOAD: JSON.stringify({ tool: 'bash' }),
        JCODE_HOOK_SESSION_ID: 'sess-1'
      }
    })
    const result = await harness.runBinary(['jcode'], env, {
      keepStdinOpen: true,
      timeoutMs: 3000
    })
    assertResult(result, '', { label: 'jcode abandoned stdin' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'jcode abandoned stdin request count')
    assertEnvelope(
      requestLog[0],
      { tool: 'bash' },
      { fields: { hook_event_name: 'post_tool', session_id: 'sess-1' } }
    )
  })

  // ---------------- claude-statusline ----------------
  test('claude-statusline', 'posts rate_limits payload with configDir', async () => {
    const workDir = harness.makeWorkDir('statusline-base')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: { CLAUDE_CONFIG_DIR: configDir }
    })
    const result = await harness.runBinary(['claude-statusline'], env, {
      stdin: statuslinePayload(20_000)
    })
    assertResult(result, '', { label: 'statusline base' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'statusline base request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/statusline/claude')
    assertDeepEqual(
      headerValue(request, 'content-type'),
      'application/x-www-form-urlencoded',
      'statusline content-type'
    )
    assertEnvelope(
      request,
      {
        rate_limits: { five_hour: { used_percentage: 10 } },
        total_duration_ms: 20_000
      },
      { launch: false, tab: false, worktree: false, fields: { configDir } }
    )
  })

  test('claude-statusline', 'ignores payloads without rate_limits', async () => {
    const workDir = harness.makeWorkDir('statusline-no-limits')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['claude-statusline'], env, {
      stdin: JSON.stringify({ total_duration_ms: 20_000 })
    })
    assertResult(result, '', { label: 'statusline no rate_limits' })
    assertDeepEqual(harness.getRequests().length, 0, 'statusline no rate_limits request count')
    assertTruthy(
      (await readOptional(statuslineStampPath(workDir))) === null,
      `unexpected statusline stamp at ${statuslineStampPath(workDir)}`
    )
  })

  test('claude-statusline', 'throttles ticks within 15s using payload clock stamp', async () => {
    const workDir = harness.makeWorkDir('statusline-throttle')
    const { env } = harness.makeServerEnv(workDir)
    const stampPath = statuslineStampPath(workDir)

    const first = await harness.runBinary(['claude-statusline'], env, {
      stdin: statuslinePayload(20_000, 10)
    })
    assertResult(first, '', { label: 'statusline tick 1' })
    assertDeepEqual(harness.getRequests().length, 1, 'statusline tick 1 request count')
    assertDeepEqual(
      await readOptional(stampPath),
      '20',
      `statusline stamp after tick 1 (${stampPath})`
    )

    const second = await harness.runBinary(['claude-statusline'], env, {
      stdin: statuslinePayload(25_000, 11)
    })
    assertResult(second, '', { label: 'statusline tick 2' })
    assertDeepEqual(harness.getRequests().length, 1, 'statusline tick 2 request count')
    assertDeepEqual(
      await readFile(stampPath, 'utf8'),
      '20',
      'statusline stamp after throttled tick 2'
    )

    const third = await harness.runBinary(['claude-statusline'], env, {
      stdin: statuslinePayload(40_000, 12)
    })
    assertResult(third, '', { label: 'statusline tick 3' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 2, 'statusline tick 3 request count')
    assertDeepEqual(await readFile(stampPath, 'utf8'), '40', 'statusline stamp after tick 3')
    assertEnvelope(
      requestLog[1],
      {
        rate_limits: { five_hour: { used_percentage: 12 } },
        total_duration_ms: 40_000
      },
      { launch: false, tab: false, worktree: false }
    )
  })

  test('claude-statusline', 'skips on CLAUDE_JOB_DIR', async () => {
    const workDir = harness.makeWorkDir('statusline-guard')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: { CLAUDE_JOB_DIR: jobDir }
    })
    const result = await harness.runBinary(['claude-statusline'], env, {
      stdin: statuslinePayload(20_000)
    })
    assertResult(result, '', { label: 'statusline CLAUDE_JOB_DIR' })
    assertDeepEqual(harness.getRequests().length, 0, 'statusline CLAUDE_JOB_DIR request count')
    assertTruthy(
      (await readOptional(statuslineStampPath(workDir))) === null,
      `unexpected statusline stamp at ${statuslineStampPath(workDir)}`
    )
  })

  // ---------------- antigravity-tui-state ----------------
  test(
    'antigravity-tui-state',
    'posts idle UUID, writes stamp, and dedupes identical repeat',
    async () => {
      const workDir = harness.makeWorkDir('tui-dedupe')
      const { env } = harness.makeServerEnv(workDir)
      const stampPath = tuiStampPath(workDir)
      const serverPort = harness.getServerPort()
      const expectedStamp = (conversationId) => `${serverPort}:${process.pid}:${conversationId}\n`

      const first = await harness.runBinary(['antigravity-tui-state'], env, {
        stdin: tuiIdleLine(TUI_CONVERSATION_ID)
      })
      assertResult(first, '', { label: 'tui first idle' })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, 'tui first request count')
      const request = requestLog[0]
      assertCommonRequest(request, '/hook/antigravity')
      assertDeepEqual(
        headerValue(request, 'content-type'),
        'application/x-www-form-urlencoded',
        'tui content-type'
      )
      assertEnvelope(
        request,
        { conversation_id: TUI_CONVERSATION_ID, agent_state: 'idle' },
        {
          process: !IS_WIN,
          tmux: !IS_WIN,
          fields: { hook_event_name: 'TuiConversationChanged' }
        }
      )
      assertDeepEqual(
        await readOptional(stampPath),
        expectedStamp(TUI_CONVERSATION_ID),
        `tui dedupe stamp after first idle call (${stampPath})`
      )

      const second = await harness.runBinary(['antigravity-tui-state'], env, {
        stdin: tuiIdleLine(TUI_CONVERSATION_ID)
      })
      assertResult(second, '', { label: 'tui repeated idle' })
      assertDeepEqual(harness.getRequests().length, 1, 'tui repeated idle request count')
      assertDeepEqual(
        await readOptional(stampPath),
        expectedStamp(TUI_CONVERSATION_ID),
        'tui dedupe stamp after repeated idle call'
      )

      const third = await harness.runBinary(['antigravity-tui-state'], env, {
        stdin: tuiIdleLine(TUI_CONVERSATION_ID_2)
      })
      assertResult(third, '', { label: 'tui second conversation' })
      const updatedRequests = harness.getRequests()
      assertDeepEqual(updatedRequests.length, 2, 'tui second conversation request count')
      assertEnvelope(
        updatedRequests[1],
        { conversation_id: TUI_CONVERSATION_ID_2, agent_state: 'idle' },
        {
          process: !IS_WIN,
          tmux: !IS_WIN,
          fields: { hook_event_name: 'TuiConversationChanged' }
        }
      )
      assertDeepEqual(
        await readOptional(stampPath),
        expectedStamp(TUI_CONVERSATION_ID_2),
        'tui dedupe stamp after second conversation'
      )
    }
  )

  test('antigravity-tui-state', 'skips non-idle and invalid UUID payloads', async () => {
    const cases = [
      [
        'non-idle',
        JSON.stringify({ conversation_id: TUI_CONVERSATION_ID, agent_state: 'working' })
      ],
      ['invalid-uuid', JSON.stringify({ conversation_id: 'not-a-uuid', agent_state: 'idle' })],
      ['missing-conversation', JSON.stringify({ agent_state: 'idle' })]
    ]
    for (const [label, stdin] of cases) {
      harness.clearRequests()
      const workDir = harness.makeWorkDir(`tui-skip-${label}`)
      const { env } = harness.makeServerEnv(workDir)
      const result = await harness.runBinary(['antigravity-tui-state'], env, { stdin })
      assertResult(result, '', { label: `tui skip ${label}` })
      assertDeepEqual(harness.getRequests().length, 0, `tui skip ${label} request count`)
      assertDeepEqual(
        await readOptional(tuiStampPath(workDir)),
        null,
        `tui skip ${label} stamp should be absent`
      )
    }
  })

  // ---------------- Windows-specific abandoned stdin no-hang checks ----------------
  if (IS_WIN) {
    const noHangCases = [
      {
        target: 'claude',
        overrides: { CLAUDE_JOB_DIR: jobDir },
        expectedStdout: stopLine
      },
      {
        target: 'qoder',
        overrides: { CLAUDE_JOB_DIR: jobDir },
        expectedStdout: stopLine
      },
      {
        target: 'codex',
        overrides: { CLAUDE_JOB_DIR: jobDir },
        expectedStdout: ''
      },
      {
        target: 'command-code',
        overrides: { ORCA_AGENT_HOOKS_DISABLED: '1' },
        expectedStdout: ''
      },
      {
        target: 'claude-statusline',
        overrides: { CLAUDE_JOB_DIR: jobDir },
        expectedStdout: ''
      }
    ]
    for (const entry of noHangCases) {
      test('windows-stdin', `abandoned stdin does not hang ${entry.target}`, async () => {
        const workDir = harness.makeWorkDir(`win-nohang-${entry.target}`)
        const { env } = harness.makeServerEnv(workDir, { overrides: entry.overrides })
        const result = await harness.runBinary([entry.target], env, {
          keepStdinOpen: true,
          timeoutMs: 2500
        })
        assertResult(result, entry.expectedStdout, {
          label: `windows abandoned stdin ${entry.target}`
        })
        assertDeepEqual(
          harness.getRequests().length,
          0,
          `windows abandoned stdin ${entry.target} request count`
        )
      })
    }
  }
}
