import { join } from 'node:path'

import {
  assertCommonRequest,
  assertDeepEqual,
  assertEnvelope,
  assertResult,
  decodePackedMeta,
  EOL,
  headerValue,
  IS_WIN,
  jobDir,
  PANE_KEY,
  PROTOCOL_VERSION,
  SECRET_LAUNCH,
  SECRET_TOKEN,
  stopLine,
  TMUX,
  TMUX_PANE,
  WORKTREE_ID
} from './windows-native-hook-parity-assertions.mjs'
import { buildEnv, writeEndpointFile } from './windows-native-hook-parity-harness.test-support.mjs'

export function registerClaudeParityCases(test, harness) {
  test('contract', 'unknown target answers {} and exits 0', async () => {
    const workDir = harness.makeWorkDir('unknown')
    const result = await harness.runBinary(['future-agent'], buildEnv(workDir), { stdin: '{}' })
    assertResult(result, stopLine, { label: 'unknown target' })
    assertDeepEqual(harness.getRequests().length, 0, 'no HTTP request for unknown target')
  })

  test('contract', 'missing target answers {} and exits 0', async () => {
    const workDir = harness.makeWorkDir('noargs')
    const result = await harness.runBinary([], buildEnv(workDir))
    assertResult(result, stopLine, { label: 'no args' })
    assertDeepEqual(harness.getRequests().length, 0, 'no HTTP request without a target')
  })

  // ---------------- claude ----------------
  test('claude', 'raw-json-v1 Stop posts packed metadata and payload', async () => {
    const workDir = harness.makeWorkDir('claude-raw')
    const { env } = harness.makeServerEnv(workDir, { transport: 'raw-json-v1' })
    const result = await harness.runBinary(['claude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, stopLine, { label: 'claude raw' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'claude raw request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/claude')
    assertDeepEqual(
      headerValue(request, 'content-type'),
      'application/json',
      'claude raw content-type'
    )
    assertDeepEqual(
      headerValue(request, 'x-orca-agent-hook-meta-encoding'),
      'base64',
      'claude raw meta encoding'
    )
    assertDeepEqual(
      decodePackedMeta(request),
      {
        paneKey: PANE_KEY,
        tabId: 'tab-1',
        launchToken: SECRET_LAUNCH,
        worktreeId: WORKTREE_ID,
        env: 'production',
        version: PROTOCOL_VERSION
      },
      'claude raw packed metadata'
    )
    assertEnvelope(
      request,
      { hook_event_name: 'Stop' },
      { process: !IS_WIN, tmux: !IS_WIN, fields: { hook_event_name: 'Stop' } }
    )
  })

  test('claude', 'form Stop posts common fields', async () => {
    const workDir = harness.makeWorkDir('claude-form')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['claude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, stopLine, { label: 'claude form' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'claude form request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/claude')
    assertDeepEqual(
      headerValue(request, 'content-type'),
      'application/x-www-form-urlencoded',
      'claude form content-type'
    )
    assertEnvelope(
      request,
      { hook_event_name: 'Stop' },
      { process: !IS_WIN, tmux: !IS_WIN, fields: { hook_event_name: 'Stop' } }
    )
  })

  test('claude', 'PreToolUse prints valid decision reply', async () => {
    const workDir = harness.makeWorkDir('claude-pretool')
    const { env } = harness.makeServerEnv(workDir)
    const decision =
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}'
    harness.setResponder(() => ({ status: 200, body: decision, contentType: 'application/json' }))
    const result = await harness.runBinary(['claude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash' })
    })
    assertResult(result, IS_WIN ? stopLine : `${decision}${EOL}`, { label: 'claude PreToolUse' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'PreToolUse request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/claude')
    assertDeepEqual(
      headerValue(request, 'x-orca-hook-decision'),
      IS_WIN ? undefined : 'claude-pre-tool-use-v1',
      'PreToolUse decision header'
    )
    assertEnvelope(
      request,
      { hook_event_name: 'PreToolUse', tool_name: 'Bash' },
      {
        process: !IS_WIN,
        tmux: !IS_WIN,
        fields: { hook_event_name: 'PreToolUse' }
      }
    )
  })

  test('claude', 'PreToolUse invalid and empty responses fall back to {}', async () => {
    for (const { label, response } of [
      {
        label: 'invalid',
        response: { status: 200, body: 'not-a-decision', contentType: 'text/plain' }
      },
      { label: 'empty', response: { status: 204, body: '' } }
    ]) {
      harness.clearRequests()
      harness.setResponder(() => response)
      const workDir = harness.makeWorkDir(`claude-pretool-${label}`)
      const { env } = harness.makeServerEnv(workDir)
      const result = await harness.runBinary(['claude'], env, {
        stdin: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash' })
      })
      assertResult(result, stopLine, { label: `claude PreToolUse ${label}` })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, `PreToolUse ${label} request count`)
      assertEnvelope(
        requestLog[0],
        { hook_event_name: 'PreToolUse', tool_name: 'Bash' },
        {
          process: !IS_WIN,
          tmux: !IS_WIN,
          fields: { hook_event_name: 'PreToolUse' }
        }
      )
    }
  })

  test('claude', 'synchronous PermissionRequest prints decision reply', async () => {
    const workDir = harness.makeWorkDir('claude-permission')
    const { env } = harness.makeServerEnv(workDir)
    const decision =
      '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'
    harness.setResponder(() => ({
      status: 200,
      body: `${decision}\n`,
      contentType: 'application/json'
    }))
    const result = await harness.runBinary(['claude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' })
    })
    assertResult(result, IS_WIN ? stopLine : `${decision}${EOL}`, {
      label: 'claude PermissionRequest'
    })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'PermissionRequest request count')
    assertDeepEqual(
      headerValue(requestLog[0], 'x-orca-hook-decision'),
      IS_WIN ? undefined : 'claude-permission-request-v1',
      'PermissionRequest decision header'
    )
    assertEnvelope(
      requestLog[0],
      { hook_event_name: 'PermissionRequest', tool_name: 'Bash' },
      {
        process: !IS_WIN,
        tmux: !IS_WIN,
        fields: { hook_event_name: 'PermissionRequest' }
      }
    )
  })

  test('claude', 'async PermissionRequest prints {} without decision header', async () => {
    const workDir = harness.makeWorkDir('claude-permission-async')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['claude', '--async'], env, {
      stdin: JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' })
    })
    assertResult(result, stopLine, { label: 'claude async PermissionRequest' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'async PermissionRequest request count')
    assertDeepEqual(
      headerValue(requestLog[0], 'x-orca-hook-decision'),
      undefined,
      'async PermissionRequest decision header'
    )
    assertEnvelope(
      requestLog[0],
      { hook_event_name: 'PermissionRequest', tool_name: 'Bash' },
      {
        process: !IS_WIN,
        tmux: !IS_WIN,
        fields: { hook_event_name: 'PermissionRequest' }
      }
    )
  })

  test('claude', 'restores scrubbed ORCA_AGENT_PANE and ORCA_AGENT_LAUNCH aliases', async () => {
    const workDir = harness.makeWorkDir('claude-scrub')
    const { env } = harness.makeServerEnv(workDir, {
      overrides: {
        ORCA_PANE_KEY: undefined,
        ORCA_AGENT_PANE: PANE_KEY,
        ORCA_AGENT_LAUNCH_TOKEN: undefined,
        ORCA_AGENT_LAUNCH: SECRET_LAUNCH
      }
    })
    const result = await harness.runBinary(['claude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, stopLine, { label: 'claude scrub restore' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'claude scrub restore request count')
    assertEnvelope(
      requestLog[0],
      { hook_event_name: 'Stop' },
      {
        process: !IS_WIN,
        tmux: !IS_WIN,
        fields: { hook_event_name: 'Stop' }
      }
    )
  })

  test('claude', 'endpoint file coordinates override stale inherited env', async () => {
    const workDir = harness.makeWorkDir('claude-endpoint-override')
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
      ORCA_HOOK_AGENT_PID: String(process.pid),
      ORCA_AGENT_HOOK_ENDPOINT: endpointFile,
      ORCA_AGENT_HOOK_PORT: String(harness.getClosedPort()),
      ORCA_AGENT_HOOK_TOKEN: 'stale_token',
      ORCA_AGENT_HOOK_ENV: 'stale-env',
      ORCA_AGENT_HOOK_VERSION: '0',
      ...(IS_WIN ? {} : { TMUX_PANE, TMUX })
    })
    const result = await harness.runBinary(['claude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, stopLine, { label: 'claude endpoint override' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'claude endpoint override request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/claude')
    assertEnvelope(
      request,
      { hook_event_name: 'Stop' },
      {
        process: !IS_WIN,
        tmux: !IS_WIN,
        fields: { hook_event_name: 'Stop', env: 'production', version: PROTOCOL_VERSION }
      }
    )
  })

  test('claude', 'skips inside claude guards', async () => {
    const guards = [
      { label: 'CLAUDE_CODE_ENTRYPOINT', overrides: { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' } },
      { label: 'CLAUDE_JOB_DIR', overrides: { CLAUDE_JOB_DIR: jobDir } },
      { label: 'GROK_HOOK_EVENT', overrides: { GROK_HOOK_EVENT: 'Stop' } },
      { label: 'DEVIN_PROJECT_DIR', overrides: { DEVIN_PROJECT_DIR: jobDir } },
      {
        label: 'CURSOR_VERSION+CURSOR_PROJECT_DIR',
        overrides: { CURSOR_VERSION: '1.0', CURSOR_PROJECT_DIR: jobDir }
      }
    ]
    for (const { label, overrides } of guards) {
      harness.clearRequests()
      const workDir = harness.makeWorkDir(`claude-guard-${label.replace(/[^A-Za-z0-9]/g, '-')}`)
      const { env } = harness.makeServerEnv(workDir, { overrides })
      const result = await harness.runBinary(['claude'], env, {
        stdin: JSON.stringify({ hook_event_name: 'Stop' })
      })
      assertResult(result, stopLine, { label: `claude guard ${label}` })
      assertDeepEqual(harness.getRequests().length, 0, `claude guard ${label} request count`)
    }
  })

  test('claude', 'skips outside Orca with no request', async () => {
    const workDir = harness.makeWorkDir('claude-outside')
    const result = await harness.runBinary(['claude'], buildEnv(workDir), {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, stopLine, { label: 'claude outside Orca' })
    assertDeepEqual(harness.getRequests().length, 0, 'claude outside Orca request count')
  })

  // ---------------- Claude-compatible agents ----------------
  test(
    'openclaude',
    'form route /hook/claude restores scrub aliases and captures process',
    async () => {
      const workDir = harness.makeWorkDir('openclaude-form')
      const { env } = harness.makeServerEnv(workDir, {
        overrides: {
          ORCA_PANE_KEY: undefined,
          ORCA_AGENT_PANE: PANE_KEY,
          ORCA_AGENT_LAUNCH_TOKEN: undefined,
          ORCA_AGENT_LAUNCH: SECRET_LAUNCH
        }
      })
      const result = await harness.runBinary(['openclaude'], env, {
        stdin: JSON.stringify({ hook_event_name: 'Stop' })
      })
      assertResult(result, stopLine, { label: 'openclaude form' })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, 'openclaude form request count')
      const request = requestLog[0]
      assertCommonRequest(request, '/hook/claude')
      assertDeepEqual(
        headerValue(request, 'content-type'),
        'application/x-www-form-urlencoded',
        'openclaude content-type'
      )
      assertEnvelope(
        request,
        { hook_event_name: 'Stop' },
        {
          process: !IS_WIN,
          tmux: !IS_WIN,
          fields: { hook_event_name: 'Stop' }
        }
      )
    }
  )

  test('openclaude', 'raw-json-v1 route /hook/claude', async () => {
    const workDir = harness.makeWorkDir('openclaude-raw')
    const { env } = harness.makeServerEnv(workDir, { transport: 'raw-json-v1' })
    const result = await harness.runBinary(['openclaude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, stopLine, { label: 'openclaude raw' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'openclaude raw request count')
    assertCommonRequest(requestLog[0], '/hook/claude')
    assertDeepEqual(
      headerValue(requestLog[0], 'content-type'),
      'application/json',
      'openclaude raw content-type'
    )
    assertEnvelope(
      requestLog[0],
      { hook_event_name: 'Stop' },
      {
        process: !IS_WIN,
        tmux: !IS_WIN,
        fields: { hook_event_name: 'Stop' }
      }
    )
  })

  test('openclaude', 'skips on CLAUDE_JOB_DIR', async () => {
    const workDir = harness.makeWorkDir('openclaude-guard')
    const { env } = harness.makeServerEnv(workDir, { overrides: { CLAUDE_JOB_DIR: jobDir } })
    const result = await harness.runBinary(['openclaude'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, stopLine, { label: 'openclaude guard' })
    assertDeepEqual(harness.getRequests().length, 0, 'openclaude guard request count')
  })

  for (const targetName of ['qoder', 'qoder-cn', 'qwen-code', 'codebuddy']) {
    test(targetName, 'form route, scrub restore, and {} reply', async () => {
      const workDir = harness.makeWorkDir(`${targetName}-form`)
      const { env } = harness.makeServerEnv(workDir, {
        overrides: {
          ORCA_PANE_KEY: undefined,
          ORCA_AGENT_PANE: PANE_KEY,
          ORCA_AGENT_LAUNCH_TOKEN: undefined,
          ORCA_AGENT_LAUNCH: SECRET_LAUNCH
        }
      })
      const result = await harness.runBinary([targetName], env, {
        stdin: JSON.stringify({ hook_event_name: 'Stop' })
      })
      assertResult(result, stopLine, { label: targetName })
      const requestLog = harness.getRequests()
      assertDeepEqual(requestLog.length, 1, `${targetName} request count`)
      const request = requestLog[0]
      assertCommonRequest(request, `/hook/${targetName}`)
      assertEnvelope(request, { hook_event_name: 'Stop' }, { fields: { hook_event_name: 'Stop' } })
    })

    test(targetName, 'skips on CLAUDE_JOB_DIR', async () => {
      const workDir = harness.makeWorkDir(`${targetName}-guard`)
      const { env } = harness.makeServerEnv(workDir, { overrides: { CLAUDE_JOB_DIR: jobDir } })
      const result = await harness.runBinary([targetName], env, {
        stdin: JSON.stringify({ hook_event_name: 'Stop' })
      })
      assertResult(result, stopLine, { label: `${targetName} guard` })
      assertDeepEqual(harness.getRequests().length, 0, `${targetName} guard request count`)
    })
  }

  // ---------------- codex ----------------
  test('codex', 'form route, silent stdout, and tmux pane only', async () => {
    const workDir = harness.makeWorkDir('codex-form')
    const { env } = harness.makeServerEnv(workDir)
    const result = await harness.runBinary(['codex'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, '', { label: 'codex form' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'codex form request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/codex')
    assertEnvelope(
      request,
      { hook_event_name: 'Stop' },
      { tmux: !IS_WIN, fields: { hook_event_name: 'Stop' } }
    )
  })

  test('codex', 'raw-json-v1 route, silent stdout', async () => {
    const workDir = harness.makeWorkDir('codex-raw')
    const { env } = harness.makeServerEnv(workDir, { transport: 'raw-json-v1' })
    const result = await harness.runBinary(['codex'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, '', { label: 'codex raw' })
    const requestLog = harness.getRequests()
    assertDeepEqual(requestLog.length, 1, 'codex raw request count')
    const request = requestLog[0]
    assertCommonRequest(request, '/hook/codex')
    assertDeepEqual(
      headerValue(request, 'content-type'),
      'application/json',
      'codex raw content-type'
    )
    assertEnvelope(
      request,
      { hook_event_name: 'Stop' },
      { tmux: !IS_WIN, fields: { hook_event_name: 'Stop' } }
    )
  })

  test('codex', 'skips on CLAUDE_JOB_DIR', async () => {
    const workDir = harness.makeWorkDir('codex-guard')
    const { env } = harness.makeServerEnv(workDir, { overrides: { CLAUDE_JOB_DIR: jobDir } })
    const result = await harness.runBinary(['codex'], env, {
      stdin: JSON.stringify({ hook_event_name: 'Stop' })
    })
    assertResult(result, '', { label: 'codex guard' })
    assertDeepEqual(harness.getRequests().length, 0, 'codex guard request count')
  })
}
