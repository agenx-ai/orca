import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import { getManagedScript as getAntigravityScript } from '../../../antigravity/hook-script'
import { getAntigravityTuiStateScript } from '../../../antigravity/tui-state-script'
import { getManagedScript as getCodexScript } from '../../../codex/hooks/definitions/codex-hook-script'
import { getManagedScript as getCursorScript } from '../../../cursor/hook-script'
import { getManagedScript as getGeminiScript } from '../../../gemini/hook-service'
import {
  normalizeEnvelope,
  normalizeStdout,
  requestSnapshot
} from './native-hook-parity-assertions'
import {
  describePosix,
  EXPECTED_TMUX_PANE,
  MAIN_AGENT_PID,
  normalizeSpool,
  PANE_KEY,
  PROTOCOL_VERSION,
  readSpool,
  type RecordedRequest,
  type RunResult,
  SECRET_LAUNCH,
  TUI_CONVERSATION_ID,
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

describePosix('native hook parity: codex', () => {
  for (const transport of ['raw-json-v1', undefined] as const) {
    it(`matches ${transport ?? 'form'} route, silent stdout, tmuxPane, and no agentProcess`, async () => {
      await harness.runPair({
        label: `codex-${transport ?? 'form'}`,
        script: getCodexScript('posix'),
        binArgs: ['codex'],
        legacyEnv: (workDir) => harness.serverEnv(workDir, transport),
        stdin: '{"hook_event_name":"Stop"}',
        expectedRequests: 1,
        assertResults: ({ legacy, binary, legacyRequests }) => {
          expect(legacy.code).toBe(0)
          expect(binary.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe('')
          expect(normalizeStdout(binary.stdout)).toBe('')
          const request = legacyRequests[0]!
          expect(request.url).toBe('/hook/codex')
          expect(normalizeEnvelope(request)).toEqual({
            paneKey: PANE_KEY,
            tabId: 'tab-1',
            launchToken: SECRET_LAUNCH,
            worktreeId: WORKTREE_ID,
            env: 'production',
            version: PROTOCOL_VERSION,
            tmuxPane: EXPECTED_TMUX_PANE,
            hook_event_name: 'Stop',
            payload: { hook_event_name: 'Stop' }
          })
        }
      })
    })
  }

  it('skips on CLAUDE_JOB_DIR without output', async () => {
    await harness.runPair({
      label: 'codex-claude-job-dir',
      script: getCodexScript('posix'),
      binArgs: ['codex'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', { CLAUDE_JOB_DIR: '/tmp/job' }),
      stdin: '{"hook_event_name":"Stop"}',
      expectedRequests: 0,
      assertResults: ({ legacy, binary }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
      }
    })
  })
})

describePosix('native hook parity: antigravity', () => {
  const eventStdout: Record<string, string> = {
    Stop: '{"decision":""}\n',
    PreToolUse: '',
    PreInvocation: '{}\n',
    PostInvocation: '{}\n',
    PostToolUse: '{}\n'
  }

  for (const event of Object.keys(eventStdout)) {
    it(`matches ${event} stdout, route, hook_event_name, and process capture`, async () => {
      await harness.runPair({
        label: `antigravity-${event}`,
        script: getAntigravityScript('posix'),
        binArgs: ['antigravity', event],
        legacyEnv: (workDir) =>
          harness.serverEnv(workDir, undefined, { ORCA_ANTIGRAVITY_EVENT: event }),
        stdin: '{"step":1}',
        expectedRequests: 1,
        assertResults: ({ legacy, binary, legacyRequests }) => {
          expect(legacy.code).toBe(0)
          expect(binary.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe(eventStdout[event])
          expect(normalizeStdout(binary.stdout)).toBe(eventStdout[event])
          const request = legacyRequests[0]!
          expect(request.url).toBe('/hook/antigravity')
          const envelope = normalizeEnvelope(request)
          expect(envelope).toMatchObject({
            paneKey: PANE_KEY,
            tabId: 'tab-1',
            launchToken: SECRET_LAUNCH,
            worktreeId: WORKTREE_ID,
            env: 'production',
            version: PROTOCOL_VERSION,
            hook_event_name: event,
            agentProcess: expect.stringContaining(`"pid":${MAIN_AGENT_PID}`),
            tmuxPane: EXPECTED_TMUX_PANE,
            payload: { step: 1 }
          })
        }
      })
    })
  }

  for (const event of ['Stop', 'PreToolUse']) {
    it(`legacy no-arg mode exits 17 with ORCA_ANTIGRAVITY_EVENT=${event} and posts the same envelope`, async () => {
      harness.clearRequests()
      harness.setResponder(() => ({ status: 204 }))
      const legacyWork = harness.makeWorkDir(`antigravity-noarg-${event}-legacy`)
      const binaryWork = harness.makeWorkDir(`antigravity-noarg-${event}-binary`)
      const legacyEnv = harness.serverEnv(legacyWork, undefined, { ORCA_ANTIGRAVITY_EVENT: event })
      const binaryEnv = harness.serverEnv(binaryWork, undefined, { ORCA_ANTIGRAVITY_EVENT: event })
      const legacy = await harness.runLegacy(getAntigravityScript('posix'), legacyWork, legacyEnv, {
        stdin: '{"step":1}'
      })
      await harness.waitForRequests(1)
      const legacyRequests = harness.getRequests().slice()
      const binaryStart = harness.getRequests().length
      const binary = await harness.runBinary(['antigravity'], binaryEnv, { stdin: '{"step":1}' })
      await harness.waitForRequests(binaryStart + 1, 2000)
      const binaryRequests = harness.getRequests().slice(binaryStart)
      expect(legacy.code).toBe(0)
      expect(normalizeStdout(legacy.stdout)).toBe(eventStdout[event])
      expect(binary.code).toBe(17)
      expect(binary.timedOut).toBe(false)
      expect(normalizeStdout(binary.stdout)).toBe('')
      expect(legacyRequests).toHaveLength(1)
      expect(binaryRequests).toHaveLength(1)
      expect(requestSnapshot(binaryRequests[0]!)).toEqual(requestSnapshot(legacyRequests[0]!))
      const envelope = normalizeEnvelope(legacyRequests[0]!)
      expect(envelope.hook_event_name).toBe(event)
      expect(envelope.payload).toEqual({ step: 1 })
    })
  }

  it('finishes promptly with a held-open stdin pipe once the JSON object completes', async () => {
    harness.clearRequests()
    harness.setResponder(() => ({ status: 204 }))
    const workDir = harness.makeWorkDir('antigravity-held-open')
    const env = harness.serverEnv(workDir)
    const running = harness.runBinary(['antigravity', 'Stop'], env, {
      stdin: '{"step":1}',
      keepStdinOpen: true,
      timeoutMs: 6000
    })
    await harness.waitForRequests(1, 4000)
    const result = await running
    expect(result.timedOut).toBe(false)
    expect(result.code).toBe(0)
    expect(normalizeStdout(result.stdout)).toBe('{"decision":""}\n')
    expect(harness.getRequests()).toHaveLength(1)
    expect(normalizeEnvelope(harness.getRequests()[0]!).payload).toEqual({ step: 1 })
  })
})

describePosix('native hook parity: gemini', () => {
  it('prints {}, routes to /hook/gemini, and posts form fields', async () => {
    await harness.runPair({
      label: 'gemini-base',
      script: getGeminiScript('posix'),
      binArgs: ['gemini'],
      legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
      stdin: '{"hook_event_name":"AfterAgent"}',
      expectedRequests: 1,
      assertResults: ({ legacy, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
        const request = legacyRequests[0]!
        expect(request.url).toBe('/hook/gemini')
        expect(request.headers['content-type']).toBe('application/x-www-form-urlencoded')
        expect(normalizeEnvelope(request)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          hook_event_name: 'AfterAgent',
          payload: { hook_event_name: 'AfterAgent' }
        })
      }
    })
  })

  for (const [event, shouldSpool] of [
    ['BeforeTool', false],
    ['AfterTool', false],
    ['AfterAgent', true]
  ] as const) {
    it(`${shouldSpool ? 'spools' : 'skips'} offline ${event}`, async () => {
      const pair = await harness.runPair({
        label: `gemini-spool-${event}`,
        script: getGeminiScript('posix'),
        binArgs: ['gemini'],
        legacyEnv: (workDir) =>
          harness.serverEnv(workDir, undefined, {}, { port: harness.getClosedPort() }),
        stdin: `{"hook_event_name":"${event}"}`,
        expectedRequests: 0,
        timeoutMs: 8000,
        assertResults: ({ legacy, binary }) => {
          expect(legacy.code).toBe(0)
          expect(binary.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
          expect(normalizeStdout(binary.stdout)).toBe('{}\n')
        }
      })
      const legacySpool = readSpool(pair.legacyWork)
      const binarySpool = readSpool(pair.binaryWork)
      if (shouldSpool) {
        expect(legacySpool).not.toBeNull()
        expect(normalizeSpool(binarySpool)).toBe(normalizeSpool(legacySpool))
        expect(legacySpool).toContain('"source":"gemini"')
        expect(legacySpool).toContain(`"hook_event_name":"${event}"`)
      } else {
        expect(legacySpool).toBeNull()
        expect(binarySpool).toBeNull()
      }
    })
  }
})

describePosix('native hook parity: cursor', () => {
  for (const [event, response] of [
    ['beforeSubmitPrompt', '{"continue":true}'],
    ['stop', '{}']
  ] as const) {
    it(`matches ${event} stdout and /hook/cursor envelope`, async () => {
      await harness.runPair({
        label: `cursor-${event}`,
        script: getCursorScript('posix'),
        binArgs: ['cursor', event],
        legacyEnv: (workDir) =>
          harness.serverEnv(workDir, undefined, { ORCA_CURSOR_HOOK_RESPONSE: response }),
        stdin: '{"event":"payload"}',
        expectedRequests: 1,
        assertResults: ({ legacy, legacyRequests }) => {
          expect(legacy.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe(`${response}\n`)
          const request = legacyRequests[0]!
          expect(request.url).toBe('/hook/cursor')
          expect(request.headers['content-type']).toBe('application/x-www-form-urlencoded')
          expect(normalizeEnvelope(request)).toEqual({
            paneKey: PANE_KEY,
            tabId: 'tab-1',
            launchToken: SECRET_LAUNCH,
            worktreeId: WORKTREE_ID,
            env: 'production',
            version: PROTOCOL_VERSION,
            payload: { event: 'payload' }
          })
        }
      })
    })
  }

  it('skips on GROK_HOOK_EVENT while still printing the hook response', async () => {
    await harness.runPair({
      label: 'cursor-grok-guard',
      script: getCursorScript('posix'),
      binArgs: ['cursor', 'beforeSubmitPrompt'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, undefined, {
          ORCA_CURSOR_HOOK_RESPONSE: '{"continue":true}',
          GROK_HOOK_EVENT: 'stop'
        }),
      stdin: '{"event":"payload"}',
      expectedRequests: 0,
      assertResults: ({ legacy, binary }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('{"continue":true}\n')
        expect(normalizeStdout(binary.stdout)).toBe('{"continue":true}\n')
      }
    })
  })
})

describePosix('native hook parity: antigravity-tui-state', () => {
  const tuiStampFile = (workDir: string): string =>
    join(workDir, 'endpoint', 'hook-metadata', `agy-conv-${PANE_KEY.replace(/[/:]/g, '_')}`)

  const idlePayload = (conversationId: string): string =>
    JSON.stringify({ conversation_id: conversationId, agent_state: 'idle' })

  it('posts normalized idle payload, writes agy-conv stamp, and dedupes identical repeats', async () => {
    const secondConversationId = '223E4567-E89B-12D3-A456-426614174000'
    const script = getAntigravityTuiStateScript('posix')
    const calls = [
      { conversationId: TUI_CONVERSATION_ID, posts: true },
      { conversationId: TUI_CONVERSATION_ID, posts: false },
      { conversationId: secondConversationId, posts: true }
    ]

    const runSequence = async (mode: 'legacy' | 'binary') => {
      const workDir = harness.makeWorkDir(`tui-seq-${mode}`)
      const env = harness.serverEnv(workDir, 'raw-json-v1')
      const entries: {
        result: RunResult
        requests: RecordedRequest[]
        stamp: string | null
      }[] = []
      for (const call of calls) {
        const before = harness.getRequests().length
        const stdin = idlePayload(call.conversationId)
        const result =
          mode === 'legacy'
            ? await harness.runLegacy(script, workDir, env, { stdin })
            : await harness.runBinary(['antigravity-tui-state'], env, { stdin })
        // A silent call has nothing to await: a late post would land in the next call's requests.
        if (call.posts) {
          await harness.waitForRequests(before + 1)
        }
        entries.push({
          result,
          requests: harness.getRequests().slice(before),
          stamp: existsSync(tuiStampFile(workDir))
            ? readFileSync(tuiStampFile(workDir), 'utf8')
            : null
        })
      }
      return { workDir, entries }
    }

    const legacy = await runSequence('legacy')
    const binary = await runSequence('binary')
    const serverPort = harness.getServerPort()
    const expectedStamps = [
      `${serverPort}:${MAIN_AGENT_PID}:${TUI_CONVERSATION_ID}\n`,
      `${serverPort}:${MAIN_AGENT_PID}:${TUI_CONVERSATION_ID}\n`,
      `${serverPort}:${MAIN_AGENT_PID}:${secondConversationId}\n`
    ]

    for (let index = 0; index < calls.length; index += 1) {
      const legacyEntry = legacy.entries[index]!
      const binaryEntry = binary.entries[index]!
      expect(legacyEntry.result.code).toBe(0)
      expect(binaryEntry.result.code).toBe(0)
      expect(legacyEntry.result.timedOut).toBe(false)
      expect(binaryEntry.result.timedOut).toBe(false)
      expect(normalizeStdout(legacyEntry.result.stdout)).toBe('')
      expect(normalizeStdout(binaryEntry.result.stdout)).toBe('')
      expect(legacyEntry.stamp).toBe(expectedStamps[index])
      expect(binaryEntry.stamp).toBe(expectedStamps[index])
      expect(legacyEntry.requests).toHaveLength(calls[index]!.posts ? 1 : 0)
      expect(binaryEntry.requests).toHaveLength(calls[index]!.posts ? 1 : 0)
      for (let reqIndex = 0; reqIndex < legacyEntry.requests.length; reqIndex += 1) {
        expect(requestSnapshot(binaryEntry.requests[reqIndex]!)).toEqual(
          requestSnapshot(legacyEntry.requests[reqIndex]!)
        )
      }
    }

    const firstRequests = [legacy.entries[0]!.requests[0]!, binary.entries[0]!.requests[0]!]
    for (const request of firstRequests) {
      expect(request.url).toBe('/hook/antigravity')
      expect(request.headers['content-type']).toBe('application/x-www-form-urlencoded')
      expect(normalizeEnvelope(request)).toEqual({
        paneKey: PANE_KEY,
        tabId: 'tab-1',
        launchToken: SECRET_LAUNCH,
        worktreeId: WORKTREE_ID,
        env: 'production',
        version: PROTOCOL_VERSION,
        hook_event_name: 'TuiConversationChanged',
        agentProcess: expect.stringContaining(`"pid":${MAIN_AGENT_PID}`),
        tmuxPane: EXPECTED_TMUX_PANE,
        payload: { conversation_id: TUI_CONVERSATION_ID, agent_state: 'idle' }
      })
    }
    const thirdRequests = [legacy.entries[2]!.requests[0]!, binary.entries[2]!.requests[0]!]
    for (const request of thirdRequests) {
      expect(normalizeEnvelope(request).payload).toEqual({
        conversation_id: secondConversationId,
        agent_state: 'idle'
      })
    }
  })

  for (const [label, stdin] of [
    ['non-idle', JSON.stringify({ conversation_id: TUI_CONVERSATION_ID, agent_state: 'working' })],
    ['invalid-uuid', JSON.stringify({ conversation_id: 'not-a-uuid', agent_state: 'idle' })],
    ['missing-conversation', JSON.stringify({ agent_state: 'idle' })]
  ] as const) {
    it(`skips ${label} payloads without posting or stamping`, async () => {
      const pair = await harness.runPair({
        label: `tui-skip-${label}`,
        script: getAntigravityTuiStateScript('posix'),
        binArgs: ['antigravity-tui-state'],
        legacyEnv: (workDir) => harness.serverEnv(workDir, 'raw-json-v1'),
        stdin,
        expectedRequests: 0,
        assertResults: ({ legacy, binary }) => {
          expect(legacy.code).toBe(0)
          expect(binary.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe('')
          expect(normalizeStdout(binary.stdout)).toBe('')
        }
      })
      expect(existsSync(tuiStampFile(pair.legacyWork))).toBe(false)
      expect(existsSync(tuiStampFile(pair.binaryWork))).toBe(false)
    })
  }

  it('writes the dedupe stamp only after a successful response and retries after failure', async () => {
    const script = getAntigravityTuiStateScript('posix')
    const runAttempt = async (
      mode: 'legacy' | 'binary',
      status: number
    ): Promise<{ requests: RecordedRequest[]; stamp: string | null; result: RunResult }> => {
      const workDir = harness.makeWorkDir(`tui-retry-${mode}-${status}`)
      const env = harness.serverEnv(workDir, 'raw-json-v1')
      const before = harness.getRequests().length
      harness.setResponder(() => ({ status }))
      const result =
        mode === 'legacy'
          ? await harness.runLegacy(script, workDir, env, {
              stdin: idlePayload(TUI_CONVERSATION_ID)
            })
          : await harness.runBinary(['antigravity-tui-state'], env, {
              stdin: idlePayload(TUI_CONVERSATION_ID)
            })
      await harness.waitForRequests(before + 1)
      return {
        requests: harness.getRequests().slice(before),
        stamp: existsSync(tuiStampFile(workDir))
          ? readFileSync(tuiStampFile(workDir), 'utf8')
          : null,
        result
      }
    }

    for (const mode of ['legacy', 'binary'] as const) {
      const failed = await runAttempt(mode, 500)
      expect(failed.result.code).toBe(0)
      expect(failed.result.timedOut).toBe(false)
      expect(failed.requests).toHaveLength(1)
      expect(failed.stamp).toBeNull()
      const succeeded = await runAttempt(mode, 204)
      expect(succeeded.result.code).toBe(0)
      expect(succeeded.result.timedOut).toBe(false)
      expect(succeeded.requests).toHaveLength(1)
      expect(succeeded.stamp).toBe(
        `${harness.getServerPort()}:${MAIN_AGENT_PID}:${TUI_CONVERSATION_ID}\n`
      )
    }
  })
})
