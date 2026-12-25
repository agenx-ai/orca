import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import { getManagedStatusLineScript } from '../../../claude/hooks/statusline-script'
import { buildPosixNativeHookCommand } from '../commands/native-hook-command'
import {
  claudeScript,
  compatScript,
  normalizeEnvelope,
  normalizeStdout,
  requestSnapshot
} from './native-hook-parity-assertions'
import {
  describePosix,
  EXPECTED_TMUX_PANE,
  MAIN_AGENT_PID,
  minimalEnv,
  normalizeSpool,
  PANE_KEY,
  PROTOCOL_VERSION,
  readSpool,
  type RecordedRequest,
  type RunResult,
  SECRET_LAUNCH,
  SECRET_TOKEN,
  spawnAndCollect,
  standardEnv,
  WORKTREE_ID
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

describePosix('native hook parity: standalone binary contract', () => {
  it('answers {} and exits 0 for an unknown target', async () => {
    harness.clearRequests()
    const workDir = harness.makeWorkDir('unknown-target')
    const result = await harness.runBinary(['future-agent'], standardEnv(workDir), {
      stdin: '{"hook_event_name":"Stop"}'
    })
    expect(result.timedOut).toBe(false)
    expect(result.code).toBe(0)
    expect(normalizeStdout(result.stdout)).toBe('{}\n')
    expect(harness.getRequests()).toHaveLength(0)
  })
})

describePosix('native hook parity: POSIX fail-open commands', () => {
  it('prints the short fail-open replies when the binary path does not exist', async () => {
    const missingHome = harness.makeWorkDir('missing-binary-home')
    const env = minimalEnv(missingHome, { ORCA_PANE_KEY: PANE_KEY })
    const cases: { command: string; expectedStdout: string }[] = [
      {
        command: buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' }),
        expectedStdout: '{}\n'
      },
      {
        command: buildPosixNativeHookCommand('cursor', {
          args: ['beforeSubmitPrompt'],
          fallbackStdout: '{"continue":true}'
        }),
        expectedStdout: '{"continue":true}\n'
      },
      {
        command: buildPosixNativeHookCommand('antigravity', {
          args: ['Stop'],
          fallbackStdout: '{"decision":""}'
        }),
        expectedStdout: '{"decision":""}\n'
      },
      {
        command: buildPosixNativeHookCommand('codex'),
        expectedStdout: ''
      },
      {
        command: buildPosixNativeHookCommand('droid'),
        expectedStdout: ''
      },
      {
        command: buildPosixNativeHookCommand('grok'),
        expectedStdout: ''
      }
    ]
    for (const testCase of cases) {
      const result = await spawnAndCollect('/bin/sh', ['-c', testCase.command], {
        env,
        stdin: '{"hook_event_name":"Stop"}',
        timeoutMs: 5000
      })
      expect(result.timedOut, testCase.command).toBe(false)
      expect(result.code, testCase.command).toBe(0)
      expect(normalizeStdout(result.stdout), testCase.command).toBe(testCase.expectedStdout)
    }
  })
})

describePosix('native hook parity: claude', () => {
  it('matches raw-json-v1 envelope, tmuxPane, agentProcess, and payload', async () => {
    await harness.runPair({
      label: 'claude-stop-raw',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
      stdin: '{"hook_event_name":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacy, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
        const request = legacyRequests[0]!
        expect(request.headers['content-type']).toBe('application/json')
        expect(request.headers['x-orca-agent-hook-meta-encoding']).toBe('base64')
        expect(normalizeEnvelope(request)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          agentProcess: expect.stringContaining(`"pid":${MAIN_AGENT_PID}`),
          tmuxPane: EXPECTED_TMUX_PANE,
          hook_event_name: 'Stop',
          payload: { hook_event_name: 'Stop' }
        })
      }
    })
  })

  it('matches x-www-form-urlencoded envelope with agentProcess and tmuxPane', async () => {
    await harness.runPair({
      label: 'claude-stop-form',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) => harness.serverEnv(workDir),
      stdin: '{"hook_event_name":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacy, legacyRequests }) => {
        expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
        const request = legacyRequests[0]!
        expect(request.headers['content-type']).toBe('application/x-www-form-urlencoded')
        expect(normalizeEnvelope(request)).toMatchObject({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          agentProcess: expect.stringContaining(`"pid":${MAIN_AGENT_PID}`),
          tmuxPane: EXPECTED_TMUX_PANE,
          payload: { hook_event_name: 'Stop' }
        })
      }
    })
  })

  it('lets ORCA_AGENT_HOOK_ENDPOINT override stale inherited coordinates', async () => {
    await harness.runPair({
      label: 'claude-endpoint-override',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {
          ORCA_AGENT_HOOK_PORT: String(harness.getClosedPort()),
          ORCA_AGENT_HOOK_TOKEN: 'stale_token',
          ORCA_AGENT_HOOK_ENV: 'stale-env',
          ORCA_AGENT_HOOK_VERSION: '0'
        }),
      stdin: '{"hook_event_name":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacyRequests }) => {
        const snapshot = requestSnapshot(legacyRequests[0]!)
        expect(snapshot.token).toBe(SECRET_TOKEN)
        expect(snapshot.envelope).toMatchObject({
          paneKey: PANE_KEY,
          env: 'production',
          version: PROTOCOL_VERSION
        })
      }
    })
  })

  it('restores scrubbed ORCA_AGENT_PANE and ORCA_AGENT_LAUNCH aliases', async () => {
    await harness.runPair({
      label: 'claude-scrubbed-env',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {
          ORCA_PANE_KEY: undefined,
          ORCA_AGENT_PANE: PANE_KEY,
          ORCA_AGENT_LAUNCH_TOKEN: undefined,
          ORCA_AGENT_LAUNCH: SECRET_LAUNCH
        }),
      stdin: '{"hook_event_name":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacyRequests }) => {
        const envelope = normalizeEnvelope(legacyRequests[0]!)
        expect(envelope.paneKey).toBe(PANE_KEY)
        expect(envelope.launchToken).toBe(SECRET_LAUNCH)
      }
    })
  })

  it('prints a valid PreToolUse decision reply from the listener', async () => {
    const decisionBody =
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}'
    await harness.runPair({
      label: 'claude-pretool-decision',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
      stdin: '{"hook_event_name":"PreToolUse","tool_name":"Bash"}',
      responder: () => ({ status: 200, body: decisionBody, contentType: 'application/json' }),
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(normalizeStdout(legacy.stdout)).toBe(`${decisionBody}\n`)
        expect(normalizeStdout(binary.stdout)).toBe(`${decisionBody}\n`)
        for (const request of [legacyRequests[0]!]) {
          expect(request.headers['x-orca-hook-decision']).toBe('claude-pre-tool-use-v1')
          expect(normalizeEnvelope(request).hook_event_name).toBe('PreToolUse')
        }
      }
    })
  })

  for (const [label, response] of [
    ['invalid', { status: 200, body: 'not-a-decision', contentType: 'text/plain' }],
    ['empty', { status: 204, body: '' }]
  ] as const) {
    it(`falls back to {} for a(n) ${label} PreToolUse response`, async () => {
      await harness.runPair({
        label: `claude-pretool-${label}`,
        script: claudeScript(),
        binArgs: ['claude'],
        legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
        stdin: '{"hook_event_name":"PreToolUse","tool_name":"Bash"}',
        responder: () => response,
        expectedRequests: 1,
        assertResults: ({ legacy, binary, legacyRequests }) => {
          expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
          expect(normalizeStdout(binary.stdout)).toBe('{}\n')
          expect(legacyRequests[0]!.headers['x-orca-hook-decision']).toBe('claude-pre-tool-use-v1')
        }
      })
    })
  }

  it('prints a synchronous PermissionRequest decision reply', async () => {
    const permissionBody =
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}\n'
    await harness.runPair({
      label: 'claude-permission-decision',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
      stdin: '{"hook_event_name":"PermissionRequest","tool_name":"Bash"}',
      responder: () => ({ status: 200, body: permissionBody, contentType: 'application/json' }),
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(normalizeStdout(legacy.stdout)).toBe(`${permissionBody.trim()}\n`)
        expect(normalizeStdout(binary.stdout)).toBe(`${permissionBody.trim()}\n`)
        expect(legacyRequests[0]!.headers['x-orca-hook-decision']).toBe(
          'claude-permission-request-v1'
        )
      }
    })
  })

  it('prints {} without a decision header for an async PermissionRequest', async () => {
    await harness.runPair({
      label: 'claude-permission-async',
      script: claudeScript(),
      binArgs: ['claude', '--async'],
      legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1', { ORCA_HOOK_ASYNC: '1' }),
      binaryEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
      stdin: '{"hook_event_name":"PermissionRequest","tool_name":"Bash"}',
      responder: () => ({ status: 204 }),
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests, binaryRequests }) => {
        expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
        expect(normalizeStdout(binary.stdout)).toBe('{}\n')
        expect(legacyRequests[0]!.headers['x-orca-hook-decision']).toBeUndefined()
        expect(binaryRequests[0]!.headers['x-orca-hook-decision']).toBeUndefined()
        expect(normalizeEnvelope(legacyRequests[0]!).hook_event_name).toBe('PermissionRequest')
      }
    })
  })

  for (const [guardName, guardEnv] of [
    ['CLAUDE_CODE_ENTRYPOINT', { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' }],
    ['CLAUDE_JOB_DIR', { CLAUDE_JOB_DIR: '/tmp/job' }],
    ['GROK_HOOK_EVENT', { GROK_HOOK_EVENT: 'Stop' }],
    ['DEVIN_PROJECT_DIR', { DEVIN_PROJECT_DIR: '/tmp/devin' }],
    [
      'CURSOR_VERSION+CURSOR_PROJECT_DIR',
      { CURSOR_VERSION: '1.0', CURSOR_PROJECT_DIR: '/tmp/cursor' }
    ]
  ] as const) {
    it(`skips when guarded by ${guardName}`, async () => {
      await harness.runPair({
        label: `claude-guard-${guardName}`,
        script: claudeScript(),
        binArgs: ['claude'],
        legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1', guardEnv),
        stdin: '{"hook_event_name":"Stop"}',
        expectedRequests: 0,
        assertResults: ({ legacy, binary }) => {
          expect(legacy.code).toBe(0)
          expect(binary.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
          expect(normalizeStdout(binary.stdout)).toBe('{}\n')
        }
      })
    })
  }

  it('skips outside Orca without logging a request', async () => {
    await harness.runPair({
      label: 'claude-outside-orca',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) => minimalEnv(workDir),
      stdin: '{"hook_event_name":"Stop"}',
      expectedRequests: 0,
      assertResults: ({ legacy, binary }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
        expect(normalizeStdout(binary.stdout)).toBe('{}\n')
      }
    })
  })

  it('writes identical offline POSIX spool JSONL for Stop events', async () => {
    const stdin = '{"hook_event_name":"Stop","line":"a\\nb"}'
    const pair = await harness.runPair({
      label: 'claude-spool-stop',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {}, { port: harness.getClosedPort() }),
      stdin,
      expectedRequests: 0,
      timeoutMs: 8000
    })
    expect(normalizeStdout(pair.legacy.stdout)).toBe('{}\n')
    expect(normalizeStdout(pair.binary.stdout)).toBe('{}\n')
    const legacySpool = readSpool(pair.legacyWork)
    const binarySpool = readSpool(pair.binaryWork)
    expect(legacySpool).not.toBeNull()
    expect(normalizeSpool(binarySpool)).toBe(normalizeSpool(legacySpool))
    expect(legacySpool).toContain('\\n')
    const records = (legacySpool ?? '')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line): Record<string, unknown> => JSON.parse(line))
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      paneKey: PANE_KEY,
      tabId: 'tab-1',
      worktreeId: WORKTREE_ID,
      env: 'production',
      version: PROTOCOL_VERSION,
      launchToken: SECRET_LAUNCH,
      source: 'claude',
      agentProcess: expect.stringContaining(`"pid":${MAIN_AGENT_PID}`),
      tmuxPane: EXPECTED_TMUX_PANE,
      payload: { hook_event_name: 'Stop', line: 'a\nb' }
    })
  })

  it('skips tool-event spooling by default on both scripts', async () => {
    const pair = await harness.runPair({
      label: 'claude-spool-tool-skip',
      script: claudeScript(),
      binArgs: ['claude'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {}, { port: harness.getClosedPort() }),
      stdin: '{"hook_event_name":"PreToolUse","tool_name":"Bash"}',
      expectedRequests: 0,
      timeoutMs: 8000
    })
    expect(normalizeStdout(pair.legacy.stdout)).toBe('{}\n')
    expect(normalizeStdout(pair.binary.stdout)).toBe('{}\n')
    expect(readSpool(pair.legacyWork)).toBeNull()
    expect(readSpool(pair.binaryWork)).toBeNull()
  })

  it('spools tool events when the opt-in flag is enabled', async () => {
    const pair = await harness.runPair({
      label: 'claude-spool-tool-opt-in',
      script: claudeScript({ spoolToolEvents: true }),
      binArgs: ['claude', '--spool-tool-events'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {}, { port: harness.getClosedPort() }),
      stdin: '{"hook_event_name":"PreToolUse","tool_name":"Bash"}',
      expectedRequests: 0,
      timeoutMs: 8000
    })
    expect(normalizeStdout(pair.legacy.stdout)).toBe('{}\n')
    expect(normalizeStdout(pair.binary.stdout)).toBe('{}\n')
    const legacySpool = readSpool(pair.legacyWork)
    const binarySpool = readSpool(pair.binaryWork)
    expect(legacySpool).not.toBeNull()
    expect(normalizeSpool(binarySpool)).toBe(normalizeSpool(legacySpool))
    expect(legacySpool).toContain('"source":"claude"')
    expect(legacySpool).toContain('"hook_event_name":"PreToolUse"')
  })
})

describePosix('native hook parity: Claude-compatible agents', () => {
  const compatibleAgents = [
    { target: 'openclaude', route: '/hook/claude', usesProcessCapture: true },
    { target: 'qoder', route: '/hook/qoder', usesProcessCapture: false },
    { target: 'qoder-cn', route: '/hook/qoder-cn', usesProcessCapture: false },
    { target: 'qwen-code', route: '/hook/qwen-code', usesProcessCapture: false },
    { target: 'codebuddy', route: '/hook/codebuddy', usesProcessCapture: false }
  ] as const

  for (const agent of compatibleAgents) {
    for (const transport of ['raw-json-v1', undefined] as const) {
      it(`${agent.target} matches ${transport ?? 'form'} route, {} reply, and scrub restore`, async () => {
        await harness.runPair({
          label: `${agent.target}-${transport ?? 'form'}`,
          script: compatScript(agent.target === 'openclaude' ? undefined : agent.target),
          binArgs: [agent.target],
          legacyEnv: (workDir) =>
            harness.serverEnv(workDir, transport, {
              ORCA_PANE_KEY: undefined,
              ORCA_AGENT_PANE: PANE_KEY,
              ORCA_AGENT_LAUNCH_TOKEN: undefined,
              ORCA_AGENT_LAUNCH: SECRET_LAUNCH
            }),
          stdin: '{"hook_event_name":"Stop"}',
          expectedRequests: 1,
          assertResults: ({ legacy, legacyRequests }) => {
            expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
            const request = legacyRequests[0]!
            expect(request.url).toBe(agent.route)
            expect(request.headers['x-orca-agent-hook-token']).toBe(SECRET_TOKEN)
            const envelope = normalizeEnvelope(request)
            expect(envelope).toMatchObject({
              paneKey: PANE_KEY,
              tabId: 'tab-1',
              launchToken: SECRET_LAUNCH,
              worktreeId: WORKTREE_ID,
              env: 'production',
              version: PROTOCOL_VERSION,
              payload: { hook_event_name: 'Stop' }
            })
            if (agent.target === 'openclaude') {
              expect(envelope.agentProcess).toEqual(
                expect.stringContaining(`"pid":${MAIN_AGENT_PID}`)
              )
              expect(envelope.tmuxPane).toBe(EXPECTED_TMUX_PANE)
            } else {
              expect(envelope.agentProcess).toBeUndefined()
              expect(envelope.tmuxPane).toBeUndefined()
            }
          }
        })
      })
    }

    it(`${agent.target} skips on CLAUDE_JOB_DIR`, async () => {
      await harness.runPair({
        label: `${agent.target}-claude-job-dir`,
        script: compatScript(agent.target === 'openclaude' ? undefined : agent.target),
        binArgs: [agent.target],
        legacyEnv: (workDir) =>
          harness.serverEnv(workDir, 'raw-json-v1', { CLAUDE_JOB_DIR: '/tmp/job' }),
        stdin: '{"hook_event_name":"Stop"}',
        expectedRequests: 0,
        assertResults: ({ legacy, binary }) => {
          expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
          expect(normalizeStdout(binary.stdout)).toBe('{}\n')
          expect(legacy.code).toBe(0)
          expect(binary.code).toBe(0)
        }
      })
    })
  }
})

describePosix('native hook parity: claude-statusline', () => {
  const statuslineStampFile = (workDir: string): string =>
    join(workDir, 'orca-claude-statusline-last-11111111-2222-3333-4444-555555555555')

  const payloadWithRateLimits = (
    percentage: number,
    durationMs: number,
    sessionId = 'statusline-session'
  ): string =>
    JSON.stringify({
      session_id: sessionId,
      rate_limits: { five_hour: { used_percentage: percentage } },
      total_duration_ms: durationMs
    })

  it('posts rate_limits payload with configDir, throttles ticks within 15s, and matches legacy sequence', async () => {
    const script = getManagedStatusLineScript('posix')
    const payloads = [
      payloadWithRateLimits(10, 20_000),
      payloadWithRateLimits(11, 25_000),
      payloadWithRateLimits(12, 40_000)
    ]
    const expectedPosts = [true, false, true]

    const runSequence = async (mode: 'legacy' | 'binary') => {
      const workDir = harness.makeWorkDir(`statusline-seq-${mode}`)
      const env = harness.serverEnv(workDir, 'raw-json-v1', {
        CLAUDE_CONFIG_DIR: '/home/test/.claude'
      })
      const entries: {
        result: RunResult
        requests: RecordedRequest[]
        stamp: string | null
      }[] = []
      for (let index = 0; index < payloads.length; index += 1) {
        const before = harness.getRequests().length
        const result =
          mode === 'legacy'
            ? await harness.runLegacy(script, workDir, env, { stdin: payloads[index]! })
            : await harness.runBinary(['claude-statusline'], env, { stdin: payloads[index]! })
        // A silent tick has nothing to await: a late post would land in the next tick's requests.
        if (expectedPosts[index]) {
          await harness.waitForRequests(before + 1)
        }
        entries.push({
          result,
          requests: harness.getRequests().slice(before),
          stamp: existsSync(statuslineStampFile(workDir))
            ? readFileSync(statuslineStampFile(workDir), 'utf8')
            : null
        })
      }
      return { workDir, entries }
    }

    const legacy = await runSequence('legacy')
    const binary = await runSequence('binary')
    expect(legacy.entries[0]!.stamp).toBe('20')
    expect(legacy.entries[1]!.stamp).toBe('20')
    expect(legacy.entries[2]!.stamp).toBe('40')
    expect(binary.entries[0]!.stamp).toBe('20')
    expect(binary.entries[1]!.stamp).toBe('20')
    expect(binary.entries[2]!.stamp).toBe('40')

    for (let index = 0; index < payloads.length; index += 1) {
      const legacyEntry = legacy.entries[index]!
      const binaryEntry = binary.entries[index]!
      expect(legacyEntry.result.code).toBe(0)
      expect(binaryEntry.result.code).toBe(0)
      expect(legacyEntry.result.timedOut).toBe(false)
      expect(binaryEntry.result.timedOut).toBe(false)
      expect(normalizeStdout(legacyEntry.result.stdout)).toBe('')
      expect(normalizeStdout(binaryEntry.result.stdout)).toBe('')
      expect(legacyEntry.requests).toHaveLength(expectedPosts[index] ? 1 : 0)
      expect(binaryEntry.requests).toHaveLength(expectedPosts[index] ? 1 : 0)
      for (let reqIndex = 0; reqIndex < legacyEntry.requests.length; reqIndex += 1) {
        expect(requestSnapshot(binaryEntry.requests[reqIndex]!)).toEqual(
          requestSnapshot(legacyEntry.requests[reqIndex]!)
        )
      }
    }

    const firstRequests = [legacy.entries[0]!.requests[0]!, binary.entries[0]!.requests[0]!]
    for (const request of firstRequests) {
      expect(request.url).toBe('/statusline/claude')
      expect(request.headers['content-type']).toBe('application/x-www-form-urlencoded')
      expect(request.headers['x-orca-agent-hook-token']).toBe(SECRET_TOKEN)
      expect(normalizeEnvelope(request)).toEqual({
        paneKey: PANE_KEY,
        configDir: '/home/test/.claude',
        session_id: 'statusline-session',
        env: 'production',
        version: PROTOCOL_VERSION,
        payload: {
          session_id: 'statusline-session',
          rate_limits: { five_hour: { used_percentage: 10 } },
          total_duration_ms: 20_000
        }
      })
    }
  })

  it('ignores payloads without rate_limits and writes no stamp', async () => {
    const pair = await harness.runPair({
      label: 'statusline-no-rate-limits',
      script: getManagedStatusLineScript('posix'),
      binArgs: ['claude-statusline'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', { CLAUDE_CONFIG_DIR: '/home/test/.claude' }),
      stdin: JSON.stringify({ total_duration_ms: 20_000 }),
      expectedRequests: 0,
      assertResults: ({ legacy, binary }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
      }
    })
    expect(existsSync(statuslineStampFile(pair.legacyWork))).toBe(false)
    expect(existsSync(statuslineStampFile(pair.binaryWork))).toBe(false)
  })

  it('skips on CLAUDE_JOB_DIR without posting or stamping', async () => {
    const pair = await harness.runPair({
      label: 'statusline-claude-job-dir',
      script: getManagedStatusLineScript('posix'),
      binArgs: ['claude-statusline'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {
          CLAUDE_JOB_DIR: '/tmp/job',
          CLAUDE_CONFIG_DIR: '/home/test/.claude'
        }),
      stdin: payloadWithRateLimits(10, 20_000),
      expectedRequests: 0,
      assertResults: ({ legacy, binary }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
      }
    })
    expect(existsSync(statuslineStampFile(pair.legacyWork))).toBe(false)
    expect(existsSync(statuslineStampFile(pair.binaryWork))).toBe(false)
  })
})
