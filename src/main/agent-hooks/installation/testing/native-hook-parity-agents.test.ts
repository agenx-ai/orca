import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

import { buildCommandCodeManagedScript } from '../../../command-code/command-code-managed-script'
import { getManagedScript as getCopilotScript } from '../../../copilot/copilot-managed-script'
import { devinHookService } from '../../../devin/hook-service'
import { droidHookService } from '../../../droid/hook-service'
import { dshHookService } from '../../../dsh/hook-service'
import { getGrokManagedScript } from '../../../grok/grok-hook-script'
import { jcodeHookService } from '../../../jcode/hook-service'
import { kimiHookService } from '../../../kimi/hook-service'
import { kiroHookService } from '../../../kiro/hook-service'
import { museHookService } from '../../../muse/hook-service'
import { zcodeHookService } from '../../../zcode/hook-service'
import type * as NativeHookExecutableModule from '../commands/native-hook-executable'
import { normalizeEnvelope, normalizeStdout } from './native-hook-parity-assertions'
import {
  describePosix,
  PANE_KEY,
  PROTOCOL_VERSION,
  readSpool,
  SECRET_LAUNCH,
  SECRET_TOKEN,
  standardEnv,
  WORKTREE_ID
} from './native-hook-parity-env.test-support'
import { createParityHarness } from './native-hook-parity-harness.test-support'

// Legacy-script refresh must never migrate to the bundled binary during the parity setup.
vi.mock('../commands/native-hook-executable', async (importOriginal) => {
  const actual = await importOriginal<typeof NativeHookExecutableModule>()
  return {
    ...actual,
    resolveBundledNativeHookExecutable: () => null,
    resolveBundledNativeHookExecutableAsync: async () => null
  }
})

const harness = createParityHarness()
let legacyScripts: Record<string, string> = {}

async function generateLegacyServiceScripts(): Promise<Record<string, string>> {
  const specs: {
    key: string
    fileName: string
    refresh: () => Promise<void>
  }[] = [
    {
      key: 'droid',
      fileName: 'droid-hook.sh',
      refresh: () => droidHookService.refreshManagedScripts()
    },
    {
      key: 'devin',
      fileName: 'devin-hook.sh',
      refresh: () => devinHookService.refreshManagedScripts()
    },
    {
      key: 'kimi',
      fileName: 'kimi-hook.sh',
      refresh: () => kimiHookService.refreshManagedScripts()
    },
    {
      key: 'muse',
      fileName: 'muse-hook.sh',
      refresh: () => museHookService.refreshManagedScripts()
    },
    {
      key: 'zcode',
      fileName: 'zcode-hook.sh',
      refresh: () => zcodeHookService.refreshManagedScripts()
    },
    { key: 'dsh', fileName: 'dsh-hook.sh', refresh: () => dshHookService.refreshManagedScripts() },
    {
      key: 'kiro',
      fileName: 'kiro-hook.sh',
      refresh: () => kiroHookService.refreshManagedScripts()
    },
    {
      key: 'jcode',
      fileName: 'jcode-hook.sh',
      refresh: () => jcodeHookService.refreshManagedScripts()
    }
  ]
  const originalHome = process.env.HOME
  const originalXdg = process.env.XDG_CONFIG_HOME
  const scripts: Record<string, string> = {}
  try {
    for (const spec of specs) {
      const home = harness.makeWorkDir(`legacy-${spec.key}`)
      const scriptPath = join(home, '.orca', 'agent-hooks', spec.fileName)
      mkdirSync(dirname(scriptPath), { recursive: true })
      writeFileSync(scriptPath, '#!/bin/sh\n# placeholder\n', { mode: 0o755 })
      process.env.HOME = home
      process.env.XDG_CONFIG_HOME = join(home, '.config')
      await spec.refresh()
      if (!existsSync(scriptPath)) {
        throw new Error(`Failed to generate legacy script ${spec.fileName}`)
      }
      scripts[spec.key] = readFileSync(scriptPath, 'utf8')
    }
  } finally {
    if (originalHome === undefined) {
      delete process.env.HOME
    } else {
      process.env.HOME = originalHome
    }
    if (originalXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME
    } else {
      process.env.XDG_CONFIG_HOME = originalXdg
    }
  }
  return scripts
}

beforeAll(async () => {
  await harness.start()
  legacyScripts = await generateLegacyServiceScripts()
}, 60_000)

afterEach(() => {
  harness.reset()
})

afterAll(async () => {
  await harness.stop()
})

describePosix('native hook parity: droid, command-code, copilot, grok', () => {
  it('droid stays silent and posts /hook/droid', async () => {
    await harness.runPair({
      label: 'droid-base',
      script: legacyScripts.droid!,
      binArgs: ['droid'],
      legacyEnv: (workDir) => harness.serverEnv(workDir, undefined),
      stdin: '{"hook_event_name":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
        expect(legacyRequests[0]!.url).toBe('/hook/droid')
        expect(normalizeEnvelope(legacyRequests[0]!)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          hook_event_name: 'Stop',
          payload: { hook_event_name: 'Stop' }
        })
      }
    })
  })

  it('command-code posts silently to /hook/command-code', async () => {
    await harness.runPair({
      label: 'command-code-base',
      script: buildCommandCodeManagedScript('posix'),
      binArgs: ['command-code'],
      legacyEnv: (workDir) => harness.serverEnv(workDir, undefined),
      stdin: '{"event":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
        expect(legacyRequests[0]!.url).toBe('/hook/command-code')
        expect(normalizeEnvelope(legacyRequests[0]!)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          payload: { event: 'Stop' }
        })
      }
    })
  })

  it('command-code restores scrubbed pane and launch aliases', async () => {
    await harness.runPair({
      label: 'command-code-scrub',
      script: buildCommandCodeManagedScript('posix'),
      binArgs: ['command-code'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, undefined, {
          ORCA_PANE_KEY: undefined,
          ORCA_AGENT_PANE: PANE_KEY,
          ORCA_AGENT_LAUNCH_TOKEN: undefined,
          ORCA_AGENT_LAUNCH: SECRET_LAUNCH
        }),
      stdin: '{"event":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
        expect(legacyRequests[0]!.url).toBe('/hook/command-code')
        expect(normalizeEnvelope(legacyRequests[0]!)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          payload: { event: 'Stop' }
        })
      }
    })
  })

  it('command-code skips when ORCA_AGENT_HOOKS_DISABLED=1', async () => {
    await harness.runPair({
      label: 'command-code-disabled',
      script: buildCommandCodeManagedScript('posix'),
      binArgs: ['command-code'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, undefined, { ORCA_AGENT_HOOKS_DISABLED: '1' }),
      stdin: '{"event":"Stop"}',
      expectedRequests: 0,
      assertResults: ({ legacy, binary }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
      }
    })
  })

  it('command-code recovers a stripped token from the port-matched endpoint.env', async () => {
    const recoveredToken = 'port-matched-token-123'
    const serverPort = harness.getServerPort()
    const prepareEnv = (workDir: string): Record<string, string> => {
      const configHome = join(workDir, 'xdg-config')
      const endpointDir = join(configHome, 'orca', 'agent-hooks')
      mkdirSync(endpointDir, { recursive: true })
      writeFileSync(
        join(endpointDir, 'endpoint.env'),
        [
          `ORCA_AGENT_HOOK_PORT=${serverPort}`,
          `ORCA_AGENT_HOOK_TOKEN=${recoveredToken}`,
          'ORCA_AGENT_HOOK_ENV=recovered-env',
          'ORCA_AGENT_HOOK_VERSION=2',
          ''
        ].join('\n'),
        { mode: 0o600 }
      )
      return standardEnv(workDir, {
        XDG_CONFIG_HOME: configHome,
        ORCA_PANE_KEY: undefined,
        ORCA_AGENT_PANE: PANE_KEY,
        ORCA_AGENT_LAUNCH_TOKEN: undefined,
        ORCA_AGENT_LAUNCH: SECRET_LAUNCH,
        ORCA_AGENT_HOOK_PORT: String(serverPort),
        ORCA_AGENT_HOOK_TOKEN: undefined,
        ORCA_AGENT_HOOK_ENV: undefined,
        ORCA_AGENT_HOOK_VERSION: undefined
      })
    }
    await harness.runPair({
      label: 'command-code-port-recovery',
      script: buildCommandCodeManagedScript('posix'),
      binArgs: ['command-code'],
      legacyEnv: prepareEnv,
      binaryEnv: prepareEnv,
      stdin: '{"event":"Stop"}',
      expectedRequests: 1,
      assertResults: ({ legacyRequests }) => {
        const request = legacyRequests[0]!
        expect(request.headers['x-orca-agent-hook-token']).toBe(recoveredToken)
        expect(normalizeEnvelope(request)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'recovered-env',
          version: '2',
          payload: { event: 'Stop' }
        })
      }
    })
  })

  for (const event of ['UserPromptSubmit', 'PostToolUse']) {
    it(`copilot prints {} and carries hookEventName=${event} via ${event === 'UserPromptSubmit' ? 'positional arg' : 'ORCA_COPILOT_HOOK_EVENT'}`, async () => {
      const viaPositional = event === 'UserPromptSubmit'
      await harness.runPair({
        label: `copilot-${event}`,
        script: getCopilotScript('posix'),
        binArgs: viaPositional ? ['copilot', event] : ['copilot'],
        legacyEnv: (workDir) =>
          harness.serverEnv(workDir, undefined, { ORCA_COPILOT_HOOK_EVENT: event }),
        binaryEnv: (workDir) =>
          harness.serverEnv(
            workDir,
            undefined,
            viaPositional ? {} : { ORCA_COPILOT_HOOK_EVENT: event }
          ),
        stdin: '{"tool":"bash"}',
        expectedRequests: 1,
        assertResults: ({ legacy, legacyRequests }) => {
          expect(legacy.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe('{}\n')
          expect(legacyRequests[0]!.url).toBe('/hook/copilot')
          expect(normalizeEnvelope(legacyRequests[0]!)).toEqual({
            paneKey: PANE_KEY,
            tabId: 'tab-1',
            launchToken: SECRET_LAUNCH,
            worktreeId: WORKTREE_ID,
            hookEventName: event,
            env: 'production',
            version: PROTOCOL_VERSION,
            payload: { tool: 'bash' }
          })
        }
      })
    })
  }

  it('grok matches held-open stdin completion, grokHome, and silent stdout', async () => {
    await harness.runPair({
      label: 'grok-held-open',
      script: getGrokManagedScript('posix'),
      binArgs: ['grok'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, undefined, { GROK_HOME: '/opt/grok-home' }),
      stdin: '{"event":"Stop"}',
      keepStdinOpen: true,
      timeoutMs: 8000,
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(legacy.timedOut).toBe(false)
        expect(binary.timedOut).toBe(false)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
        expect(legacyRequests[0]!.url).toBe('/hook/grok')
        expect(normalizeEnvelope(legacyRequests[0]!)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          grokHome: '/opt/grok-home',
          payload: { event: 'Stop' }
        })
      }
    })
  })
})

describePosix('native hook parity: silent agents and scrub guards', () => {
  const silentAgents = [
    { target: 'droid', rawCapable: false },
    { target: 'devin', rawCapable: false },
    { target: 'kimi', rawCapable: false },
    { target: 'muse', rawCapable: true },
    { target: 'zcode', rawCapable: true },
    { target: 'kiro', rawCapable: true },
    { target: 'dsh', rawCapable: true }
  ] as const

  for (const agent of silentAgents) {
    for (const transport of ['raw-json-v1', undefined] as const) {
      it(`${agent.target} matches ${transport ?? 'form'} route and silent stdout`, async () => {
        const script = legacyScripts[agent.target]
        expect(script, `missing generated legacy script for ${agent.target}`).toBeTruthy()
        const expectsRaw = agent.rawCapable && transport === 'raw-json-v1'
        await harness.runPair({
          label: `${agent.target}-${transport ?? 'form'}`,
          script: script!,
          binArgs: [agent.target],
          legacyEnv: (workDir) => harness.serverEnv(workDir, transport),
          stdin: '{"hello":"world"}',
          expectedRequests: 1,
          assertResults: ({ legacy, binary, legacyRequests }) => {
            expect(legacy.code).toBe(0)
            expect(binary.code).toBe(0)
            expect(normalizeStdout(legacy.stdout)).toBe('')
            expect(normalizeStdout(binary.stdout)).toBe('')
            const request = legacyRequests[0]!
            expect(request.url).toBe(`/hook/${agent.target}`)
            expect(request.headers['content-type']).toBe(
              expectsRaw ? 'application/json' : 'application/x-www-form-urlencoded'
            )
            expect(normalizeEnvelope(request)).toEqual({
              paneKey: PANE_KEY,
              tabId: 'tab-1',
              launchToken: SECRET_LAUNCH,
              worktreeId: WORKTREE_ID,
              env: 'production',
              version: PROTOCOL_VERSION,
              payload: { hello: 'world' }
            })
          }
        })
      })
    }
  }

  for (const agent of silentAgents) {
    if (agent.target === 'dsh') {
      continue
    }
    it(`${agent.target} does not restore scrubbed ORCA_AGENT_PANE/ORCA_AGENT_LAUNCH aliases`, async () => {
      const script = legacyScripts[agent.target]
      expect(script, `missing generated legacy script for ${agent.target}`).toBeTruthy()
      await harness.runPair({
        label: `${agent.target}-alias-only`,
        script: script!,
        binArgs: [agent.target],
        legacyEnv: (workDir) =>
          harness.serverEnv(workDir, 'raw-json-v1', {
            ORCA_PANE_KEY: undefined,
            ORCA_AGENT_PANE: PANE_KEY,
            ORCA_AGENT_LAUNCH_TOKEN: undefined,
            ORCA_AGENT_LAUNCH: SECRET_LAUNCH
          }),
        stdin: '{"hello":"world"}',
        expectedRequests: 0,
        assertResults: ({ legacy, binary }) => {
          expect(legacy.code).toBe(0)
          expect(binary.code).toBe(0)
          expect(normalizeStdout(legacy.stdout)).toBe('')
          expect(normalizeStdout(binary.stdout)).toBe('')
        }
      })
    })
  }

  it('dsh restores scrubbed ORCA_AGENT_PANE/ORCA_AGENT_LAUNCH aliases and endpoint token', async () => {
    const script = legacyScripts.dsh
    expect(script).toBeTruthy()
    await harness.runPair({
      label: 'dsh-restore-scrubbed',
      script: script!,
      binArgs: ['dsh'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {
          ORCA_PANE_KEY: undefined,
          ORCA_AGENT_PANE: PANE_KEY,
          ORCA_AGENT_LAUNCH_TOKEN: undefined,
          ORCA_AGENT_LAUNCH: SECRET_LAUNCH,
          ORCA_AGENT_HOOK_TOKEN: undefined
        }),
      stdin: '{"hello":"world"}',
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
        const request = legacyRequests[0]!
        expect(request.url).toBe('/hook/dsh')
        expect(request.headers['x-orca-agent-hook-token']).toBe(SECRET_TOKEN)
        expect(normalizeEnvelope(request)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          payload: { hello: 'world' }
        })
      }
    })
  })
})

describePosix('native hook parity: jcode', () => {
  it('matches raw-json-v1 payload from JCODE_HOOK_PAYLOAD and drains pre_tool stdin', async () => {
    const script = legacyScripts.jcode
    expect(script).toBeTruthy()
    await harness.runPair({
      label: 'jcode-raw-pre-tool',
      script: script!,
      binArgs: ['jcode'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, 'raw-json-v1', {
          JCODE_HOOK_EVENT: 'pre_tool',
          JCODE_HOOK_PAYLOAD: '{"tool":"bash","input":"x"}',
          JCODE_HOOK_SESSION_ID: 'sess-1',
          JCODE_HOOK_CWD: '/tmp/jcode'
        }),
      stdin: 'd'.repeat(256 * 1024),
      expectedRequests: 1,
      timeoutMs: 10_000,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
        const request = legacyRequests[0]!
        expect(request.url).toBe('/hook/jcode')
        expect(request.headers['content-type']).toBe('application/json')
        expect(normalizeEnvelope(request)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          payload: { tool: 'bash', input: 'x' }
        })
      }
    })
  })

  it('matches form transport when jcode metadata env vars are unset', async () => {
    const script = legacyScripts.jcode
    expect(script).toBeTruthy()
    await harness.runPair({
      label: 'jcode-form-basic',
      script: script!,
      binArgs: ['jcode'],
      legacyEnv: (workDir) =>
        harness.serverEnv(workDir, undefined, {
          JCODE_HOOK_EVENT: undefined,
          JCODE_HOOK_SESSION_ID: undefined,
          JCODE_HOOK_CWD: undefined,
          JCODE_HOOK_PAYLOAD: '{"tool":"bash"}'
        }),
      stdin: 'ignored',
      expectedRequests: 1,
      assertResults: ({ legacy, binary, legacyRequests }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
        const request = legacyRequests[0]!
        expect(request.url).toBe('/hook/jcode')
        expect(request.headers['content-type']).toBe('application/x-www-form-urlencoded')
        expect(normalizeEnvelope(request)).toEqual({
          paneKey: PANE_KEY,
          tabId: 'tab-1',
          launchToken: SECRET_LAUNCH,
          worktreeId: WORKTREE_ID,
          env: 'production',
          version: PROTOCOL_VERSION,
          payload: { tool: 'bash' }
        })
      }
    })
  })

  it('includes hook_event_name, session_id, and cwd in binary form mode', async () => {
    harness.clearRequests()
    harness.setResponder(() => ({ status: 204 }))
    const workDir = harness.makeWorkDir('jcode-form-extras')
    const env = harness.serverEnv(workDir, undefined, {
      JCODE_HOOK_EVENT: 'post_tool',
      JCODE_HOOK_PAYLOAD: '{"tool":"bash"}',
      JCODE_HOOK_SESSION_ID: 'sess-9',
      JCODE_HOOK_CWD: '/work/jcode'
    })
    const result = await harness.runBinary(['jcode'], env, { stdin: 'ignored' })
    await harness.waitForRequests(1)
    expect(result.timedOut).toBe(false)
    expect(result.code).toBe(0)
    expect(normalizeStdout(result.stdout)).toBe('')
    expect(harness.getRequests()).toHaveLength(1)
    expect(normalizeEnvelope(harness.getRequests()[0]!)).toEqual({
      paneKey: PANE_KEY,
      tabId: 'tab-1',
      launchToken: SECRET_LAUNCH,
      worktreeId: WORKTREE_ID,
      env: 'production',
      version: PROTOCOL_VERSION,
      hook_event_name: 'post_tool',
      session_id: 'sess-9',
      cwd: '/work/jcode',
      payload: { tool: 'bash' }
    })
  })

  it('does not spool when the listener is unreachable', async () => {
    const script = legacyScripts.jcode
    expect(script).toBeTruthy()
    const pair = await harness.runPair({
      label: 'jcode-listener-down',
      script: script!,
      binArgs: ['jcode'],
      legacyEnv: (workDir) =>
        harness.serverEnv(
          workDir,
          'raw-json-v1',
          {
            JCODE_HOOK_EVENT: 'post_tool',
            JCODE_HOOK_PAYLOAD: '{"tool":"bash"}',
            JCODE_HOOK_SESSION_ID: 'sess-1',
            JCODE_HOOK_CWD: '/tmp/jcode'
          },
          { port: harness.getClosedPort() }
        ),
      stdin: 'ignored',
      expectedRequests: 0,
      timeoutMs: 8000,
      assertResults: ({ legacy, binary }) => {
        expect(legacy.code).toBe(0)
        expect(binary.code).toBe(0)
        expect(normalizeStdout(legacy.stdout)).toBe('')
        expect(normalizeStdout(binary.stdout)).toBe('')
      }
    })
    expect(readSpool(pair.legacyWork)).toBeNull()
    expect(readSpool(pair.binaryWork)).toBeNull()
  })
})
