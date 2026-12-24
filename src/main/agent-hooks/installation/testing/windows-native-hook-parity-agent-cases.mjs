import { join } from 'node:path'

import {
  assertCommonRequest,
  assertDeepEqual,
  assertEnvelope,
  assertResult,
  assertTruthy,
  cursorContinueLine,
  decisionStopLine,
  grokHome,
  IS_WIN,
  PANE_KEY,
  PROTOCOL_VERSION,
  SECRET_LAUNCH,
  SECRET_TOKEN,
  stopLine,
  WORKTREE_ID
} from './windows-native-hook-parity-assertions.mjs'
import { buildEnv, writeEndpointFile } from './windows-native-hook-parity-harness.test-support.mjs'

export function registerAgentParityCases(test, harness) {
  // ---------------- antigravity ----------------
  test('antigravity', 'all five event replies route to /hook/antigravity', async () => {
    const events = [
      ['Stop', decisionStopLine],
      ['PreToolUse', ''],
      ['PreInvocation', stopLine],
      ['PostInvocation', stopLine],
      ['PostToolUse', stopLine]
    ]
    for (const [eventName, expectedStdout] of events) {
      harness.clearRequests()
      const workDir = harness.makeWorkDir(`antigravity-${eventName}`)
      const { env } = harness.makeServerEnv(workDir)
      const result = await harness.runBinary(['antigravity', eventName], env, {
        stdin: JSON.stringify({ step: 1 })
      })
      assertResult(result, expectedStdout, { label: `antigravity ${eventName}` })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, `antigravity ${eventName} request count`)
      const request = requestLog[0]
      assertCommonRequest(request, '/hook/antigravity')
      assertEnvelope(
        request,
        { step: 1 },
        {
          process: !IS_WIN,
          tmux: !IS_WIN,
          fields: { hook_event_name: eventName }
        }
      )
    }
  })

  test('antigravity', 'legacy no-arg mode exits 17 using ORCA_ANTIGRAVITY_EVENT', async () => {
    for (const eventName of ['Stop', 'PreToolUse']) {
      harness.clearRequests()
      const workDir = harness.makeWorkDir(`antigravity-noarg-${eventName}`)
      const { env } = harness.makeServerEnv(workDir, {
        overrides: { ORCA_ANTIGRAVITY_EVENT: eventName }
      })
      const result = await harness.runBinary(['antigravity'], env, {
        stdin: JSON.stringify({ step: 1 })
      })
      assertResult(result, '', { label: `antigravity no-arg ${eventName}`, code: 17 })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, `antigravity no-arg ${eventName} request count`)
      const request = requestLog[0]
      assertCommonRequest(request, '/hook/antigravity')
      assertEnvelope(
        request,
        { step: 1 },
        {
          process: !IS_WIN,
          tmux: !IS_WIN,
          fields: { hook_event_name: eventName }
        }
      )
    }
  })

  test('antigravity', 'held-open stdin completes promptly once JSON closes', async () => {
    const workDir = harness.makeWorkDir('antigravity-held')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['antigravity', 'Stop'], env, {
      stdin: JSON.stringify({ step: 1 }),
      keepStdinOpen: true,
      timeoutMs: 6000
    })
    assertResult(result, decisionStopLine, { label: 'antigravity held-open' })
    assertTruthy(result.elapsedMs < 3000, `antigravity held-open took ${result.elapsedMs}ms`)
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'antigravity held-open request count')
    assertEnvelope(
      requestLog[0],
      { step: 1 },
      {
        process: !IS_WIN,
        tmux: !IS_WIN,
        fields: { hook_event_name: 'Stop' }
      }
    )
  })

  // ---------------- gemini ----------------
  test('gemini', 'prints {} and posts form fields to /hook/gemini', async () => {
    const workDir = harness.makeWorkDir('gemini')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['gemini'], env, {
      stdin: JSON.stringify({ hook_event_name: 'AfterAgent' })
    })
    assertResult(result, stopLine, { label: 'gemini' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'gemini request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/gemini')
    assertEnvelope(
      request,
      { hook_event_name: 'AfterAgent' },
      { fields: { hook_event_name: 'AfterAgent' } }
    )
  })

  // ---------------- cursor ----------------
  test('cursor', 'beforeSubmitPrompt and stop replies route to /hook/cursor', async () => {
    for (const [eventName, expectedStdout] of [
      ['beforeSubmitPrompt', cursorContinueLine],
      ['stop', stopLine]
    ]) {
      harness.clearRequests()
      const workDir = harness.makeWorkDir(`cursor-${eventName}`)
      const { env } = harness.makeServerEnv(workDir)
      const result = await harness.runBinary(['cursor', eventName], env, {
        stdin: JSON.stringify({ event: 'payload' })
      })
      assertResult(result, expectedStdout, { label: `cursor ${eventName}` })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, `cursor ${eventName} request count`)
      const request = requestLog[0]
      assertCommonRequest(request, '/hook/cursor')
      assertEnvelope(request, { event: 'payload' })
    }
  })

  test('cursor', 'GROK_HOOK_EVENT skips request but still prints reply', async () => {
    const workDir = harness.makeWorkDir('cursor-grok-guard')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: { GROK_HOOK_EVENT: 'stop' }
    })
    const result = await harness.runBinary(['cursor', 'beforeSubmitPrompt'], env, {
      stdin: JSON.stringify({ event: 'payload' })
    })
    assertResult(result, cursorContinueLine, { label: 'cursor GROK guard' })
    assertDeepEqual(harness.getRequests().length, 0, 'cursor GROK guard request count')
  })

  // ---------------- droid ----------------
  test('droid', 'stays silent and posts /hook/droid', async () => {
    const workDir = harness.makeWorkDir('droid')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['droid'], env, {
      stdin: JSON.stringify({ event: 'Stop' })
    })
    assertResult(result, '', { label: 'droid' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'droid request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/droid')
    assertEnvelope(request, { event: 'Stop' })
  })

  // ---------------- command-code ----------------
  test('command-code', 'stays silent and posts /hook/command-code', async () => {
    const workDir = harness.makeWorkDir('command-code-base')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['command-code'], env, {
      stdin: JSON.stringify({ event: 'Stop' })
    })
    assertResult(result, '', { label: 'command-code base' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'command-code base request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/command-code')
    assertEnvelope(request, { event: 'Stop' })
  })

  test('command-code', 'ORCA_AGENT_HOOKS_DISABLED=1 skips', async () => {
    const workDir = harness.makeWorkDir('command-code-disabled')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: { ORCA_AGENT_HOOKS_DISABLED: '1' }
    })
    const result = await harness.runBinary(['command-code'], env, {
      stdin: JSON.stringify({ event: 'Stop' })
    })
    assertResult(result, '', { label: 'command-code disabled' })
    assertDeepEqual(harness.getRequests().length, 0, 'command-code disabled request count')
  })

  test('command-code', 'restores scrubbed pane and launch aliases', async () => {
    const workDir = harness.makeWorkDir('command-code-scrub')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: {
        ORCA_PANE_KEY: undefined,
        ORCA_AGENT_PANE: PANE_KEY,
        ORCA_AGENT_LAUNCH_TOKEN: undefined,
        ORCA_AGENT_LAUNCH: SECRET_LAUNCH
      }
    })
    const result = await harness.runBinary(['command-code'], env, {
      stdin: JSON.stringify({ event: 'Stop' })
    })
    assertResult(result, '', { label: 'command-code scrub restore' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'command-code scrub restore request count')
    assertCommonRequest(requestLog[0], '/hook/command-code')
    assertEnvelope(requestLog[0], { event: 'Stop' })
  })

  test('command-code', 'fills missing coordinates from endpoint file', async () => {
    const workDir = harness.makeWorkDir('command-code-endpoint-fill')
    const endpointFile = writeEndpointFile(join(workDir, 'endpoint'), {
      port: harness.getServerPort(),
      token: SECRET_TOKEN,
      envName: 'production',
      version: PROTOCOL_VERSION
    })
    const env = buildEnv(workDir, {
      ORCA_PANE_KEY: PANE_KEY,
      ORCA_TAB_ID: 'tab-1',
      ORCA_AGENT_LAUNCH_TOKEN: SECRET_LAUNCH,
      ORCA_WORKTREE_ID: WORKTREE_ID,
      ORCA_AGENT_HOOK_ENDPOINT: endpointFile,
      ORCA_AGENT_HOOK_PORT: undefined,
      ORCA_AGENT_HOOK_TOKEN: undefined,
      ORCA_AGENT_HOOK_ENV: undefined,
      ORCA_AGENT_HOOK_VERSION: undefined
    })
    const result = await harness.runBinary(['command-code'], env, {
      stdin: JSON.stringify({ event: 'Stop' })
    })
    assertResult(result, '', { label: 'command-code endpoint fill' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'command-code endpoint fill request count')
    assertCommonRequest(requestLog[0], '/hook/command-code')
    assertEnvelope(requestLog[0], { event: 'Stop' })
  })

  test('command-code', 'recovers stripped token from port-matched endpoint file', async () => {
    const workDir = harness.makeWorkDir('command-code-token-recovery')
    const recoveredToken = 'port-matched-token-123'
    const serverPort = harness.getServerPort()
    const baseEnv = buildEnv(workDir, {
      ORCA_PANE_KEY: PANE_KEY,
      ORCA_TAB_ID: 'tab-1',
      ORCA_AGENT_LAUNCH_TOKEN: SECRET_LAUNCH,
      ORCA_WORKTREE_ID: WORKTREE_ID,
      ORCA_AGENT_HOOK_PORT: String(serverPort),
      ORCA_AGENT_HOOK_TOKEN: undefined,
      ORCA_AGENT_HOOK_ENV: undefined,
      ORCA_AGENT_HOOK_VERSION: undefined
    })
    const endpointDir = IS_WIN
      ? join(baseEnv.APPDATA, 'orca', 'agent-hooks')
      : join(baseEnv.XDG_CONFIG_HOME, 'orca', 'agent-hooks')
    writeEndpointFile(endpointDir, {
      port: serverPort,
      token: recoveredToken,
      envName: 'recovered-env',
      version: '2'
    })
    const result = await harness.runBinary(['command-code'], baseEnv, {
      stdin: JSON.stringify({ event: 'recover' })
    })
    assertResult(result, '', { label: 'command-code token recovery' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'command-code token recovery request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/command-code', recoveredToken)
    assertEnvelope(
      request,
      { event: 'recover' },
      { fields: { env: 'recovered-env', version: '2' } }
    )
  })

  if (IS_WIN) {
    test('command-code', 'endpoint.cmd overrides stale inherited env', async () => {
      const workDir = harness.makeWorkDir('command-code-endpoint-override')
      const endpointFile = writeEndpointFile(join(workDir, 'endpoint'), {
        port: harness.getServerPort(),
        token: SECRET_TOKEN,
        envName: 'production',
        version: PROTOCOL_VERSION
      })
      const env = buildEnv(workDir, {
        ORCA_PANE_KEY: PANE_KEY,
        ORCA_TAB_ID: 'tab-1',
        ORCA_AGENT_LAUNCH_TOKEN: SECRET_LAUNCH,
        ORCA_WORKTREE_ID: WORKTREE_ID,
        ORCA_AGENT_HOOK_ENDPOINT: endpointFile,
        ORCA_AGENT_HOOK_PORT: String(harness.getClosedPort()),
        ORCA_AGENT_HOOK_TOKEN: 'stale_token',
        ORCA_AGENT_HOOK_ENV: 'stale-env',
        ORCA_AGENT_HOOK_VERSION: '0'
      })
      const result = await harness.runBinary(['command-code'], env, {
        stdin: JSON.stringify({ event: 'Stop' })
      })
      assertResult(result, '', { label: 'command-code endpoint override' })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, 'command-code endpoint override request count')
      const request = requestLog[0]
      assertCommonRequest(request, '/hook/command-code')
      assertEnvelope(request, { event: 'Stop' })
    })
  }

  // ---------------- copilot ----------------
  test('copilot', 'positional event sets hookEventName', async () => {
    const workDir = harness.makeWorkDir('copilot-positional')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['copilot', 'UserPromptSubmit'], env, {
      stdin: JSON.stringify({ tool: 'bash' })
    })
    assertResult(result, stopLine, { label: 'copilot positional' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'copilot positional request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/copilot')
    assertEnvelope(request, { tool: 'bash' }, { fields: { hookEventName: 'UserPromptSubmit' } })
  })

  test('copilot', 'ORCA_COPILOT_HOOK_EVENT sets hookEventName', async () => {
    const workDir = harness.makeWorkDir('copilot-env')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: { ORCA_COPILOT_HOOK_EVENT: 'PostToolUse' }
    })
    const result = await harness.runBinary(['copilot'], env, {
      stdin: JSON.stringify({ tool: 'bash' })
    })
    assertResult(result, stopLine, { label: 'copilot env event' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'copilot env event request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/copilot')
    assertEnvelope(request, { tool: 'bash' }, { fields: { hookEventName: 'PostToolUse' } })
  })

  // ---------------- grok ----------------
  test('grok', 'stays silent and posts grokHome to /hook/grok', async () => {
    const workDir = harness.makeWorkDir('grok-base')
    const { env } = harness.makeServerEnv(workDir, { overrides: { GROK_HOME: grokHome } })
    const result = await harness.runBinary(['grok'], env, {
      stdin: JSON.stringify({ event: 'Stop' })
    })
    assertResult(result, '', { label: 'grok base' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'grok base request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/grok')
    assertEnvelope(request, { event: 'Stop' }, { fields: { grokHome } })
  })

  test('grok', 'held-open stdin completes promptly once JSON closes', async () => {
    const workDir = harness.makeWorkDir('grok-held')
    const { env } = harness.makeServerEnv(workDir, { overrides: { GROK_HOME: grokHome } })
    const result = await harness.runBinary(['grok'], env, {
      stdin: JSON.stringify({ event: 'Stop' }),
      keepStdinOpen: true,
      timeoutMs: 6000
    })
    assertResult(result, '', { label: 'grok held-open' })
    assertTruthy(result.elapsedMs < 3000, `grok held-open took ${result.elapsedMs}ms`)
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'grok held-open request count')
    assertEnvelope(requestLog[0], { event: 'Stop' }, { fields: { grokHome } })
  })
}
