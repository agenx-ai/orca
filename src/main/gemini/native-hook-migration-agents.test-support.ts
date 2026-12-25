import { homedir } from 'node:os'
import { join } from 'node:path'
import { geminiHookService } from './hook-service'
import { cursorHookService } from '../cursor/hook-service'
import { droidHookService } from '../droid/hook-service'
import { commandCodeHookService } from '../command-code/hook-service'
import { copilotHookService } from '../copilot/hook-service'
import { grokHookService } from '../grok/hook-service'
import { devinHookService } from '../devin/hook-service'
import { kimiHookService } from '../kimi/hook-service'
import { museHookService } from '../muse/hook-service'
import { zcodeHookService } from '../zcode/hook-service'
import { dshHookService } from '../dsh/hook-service'
import { jcodeHookService } from '../jcode/hook-service'
import { kiroHookService } from '../kiro/hook-service'
import {
  type AgentCase,
  agentHooksDir,
  readText,
  writeFile,
  writeJson
} from './native-hook-migration-files.test-support'

export function configTexts(agent: AgentCase): string[] {
  return agent.configPaths().map(readText)
}

export function hasNativeCommand(text: string): boolean {
  return /orca-agent-hook(?!s)/.test(text)
}

export function agents(): AgentCase[] {
  const geminiConfig = (): string => join(homedir(), '.gemini', 'settings.json')
  const cursorConfig = (): string => join(homedir(), '.cursor', 'hooks.json')
  const droidConfig = (): string => join(homedir(), '.factory', 'settings.json')
  const commandCodeConfig = (): string => join(homedir(), '.commandcode', 'settings.json')
  const copilotConfig = (): string => join(homedir(), '.copilot', 'hooks', 'orca.json')
  const grokConfig = (): string => join(homedir(), '.grok', 'hooks', 'orca-status.json')
  const devinConfig = (): string =>
    process.platform === 'win32'
      ? join(homedir(), 'AppData', 'Roaming', 'devin', 'config.json')
      : join(homedir(), '.config', 'devin', 'config.json')
  const kimiConfig = (): string => join(homedir(), '.kimi-code', 'config.toml')
  const museConfig = (): string => join(homedir(), '.config', 'muse', 'settings.json')
  const museManaged = (): string => join(agentHooksDir(), 'muse-hooks.json')
  const zcodeConfig = (): string => join(homedir(), '.zcode', 'cli', 'config.json')
  const dshPatch = (): string => join(homedir(), '.dsh', 'cordis.patch.yml')
  const dshManaged = (): string => join(agentHooksDir(), 'dsh-hooks.json')
  const jcodeConfig = (): string => join(homedir(), '.jcode', 'config.toml')
  const kiroObject = (): string => join(homedir(), '.kiro', 'agents', 'object-agent.json')
  const kiroList = (): string => join(homedir(), '.kiro', 'agents', 'list-agent.json')
  const kiroStandalone = (): string => join(homedir(), '.kiro', 'hooks', 'orca-agent-status.json')

  return [
    {
      name: 'gemini',
      service: geminiHookService,
      base: 'gemini',
      marker: '/usr/local/bin/user-gemini.sh',
      setupUserConfig: () =>
        writeJson(geminiConfig(), {
          userSetting: 'user-gemini-kept',
          hooks: {
            BeforeAgent: [
              { hooks: [{ type: 'command', command: '/usr/local/bin/user-gemini.sh' }] }
            ]
          }
        }),
      configPaths: () => [geminiConfig()]
    },
    {
      name: 'cursor',
      service: cursorHookService,
      base: 'cursor',
      marker: '/usr/local/bin/user-cursor.sh',
      setupUserConfig: () =>
        writeJson(cursorConfig(), {
          version: 1,
          userSetting: 'user-cursor-kept',
          hooks: {
            beforeSubmitPrompt: [{ command: '/usr/local/bin/user-cursor.sh' }]
          }
        }),
      configPaths: () => [cursorConfig()]
    },
    {
      name: 'droid',
      service: droidHookService,
      base: 'droid',
      marker: '/usr/local/bin/user-droid.sh',
      setupUserConfig: () =>
        writeJson(droidConfig(), {
          model: 'x',
          userSetting: 'user-droid-kept',
          hooks: {
            Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/user-droid.sh' }] }]
          }
        }),
      configPaths: () => [droidConfig(), join(homedir(), '.factory', 'hooks.json')]
    },
    {
      name: 'command-code',
      service: commandCodeHookService,
      base: 'command-code',
      marker: '/usr/local/bin/user-command-code.sh',
      setupUserConfig: () =>
        writeJson(commandCodeConfig(), {
          userSetting: 'user-command-code-kept',
          hooks: {
            Stop: [
              {
                hooks: [{ type: 'command', command: '/usr/local/bin/user-command-code.sh' }]
              }
            ]
          }
        }),
      configPaths: () => [commandCodeConfig()]
    },
    {
      name: 'copilot',
      service: copilotHookService,
      base: 'copilot',
      marker: '/usr/local/bin/user-copilot.sh',
      setupUserConfig: () =>
        writeJson(copilotConfig(), {
          userSetting: 'user-copilot-kept',
          hooks: {
            Stop: [{ type: 'command', bash: '/usr/local/bin/user-copilot.sh' }]
          }
        }),
      configPaths: () => [copilotConfig()]
    },
    {
      name: 'grok',
      service: grokHookService,
      base: 'grok',
      marker: '/usr/local/bin/user-grok.sh',
      setupUserConfig: () =>
        writeJson(grokConfig(), {
          userSetting: 'user-grok-kept',
          hooks: {
            Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/user-grok.sh' }] }]
          }
        }),
      configPaths: () => [grokConfig()]
    },
    {
      name: 'devin',
      service: devinHookService,
      base: 'devin',
      marker: '/usr/local/bin/user-devin.sh',
      setupUserConfig: () =>
        writeFile(
          devinConfig(),
          `{
  // user-devin-kept
  "read_config_from": false,
  "userSetting": "user-devin-kept",
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "/usr/local/bin/user-devin.sh" }] }
    ]
  }
}
`
        ),
      configPaths: () => [devinConfig()]
    },
    {
      name: 'kimi',
      service: kimiHookService,
      base: 'kimi',
      marker: '/usr/local/bin/user-kimi.sh',
      setupUserConfig: () =>
        writeFile(
          kimiConfig(),
          `# user-kimi-kept
default_model = "k"

[[hooks]]
event = "Stop"
command = "/usr/local/bin/user-kimi.sh"
`
        ),
      configPaths: () => [kimiConfig()]
    },
    {
      name: 'muse',
      service: museHookService,
      base: 'muse',
      marker: '/usr/local/bin/user-muse.sh',
      setupUserConfig: () =>
        writeJson(museConfig(), {
          schema_version: 1,
          userSetting: 'user-muse-kept',
          hooks: {
            Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/user-muse.sh' }] }]
          }
        }),
      configPaths: () => [museConfig(), museManaged()]
    },
    {
      name: 'zcode',
      service: zcodeHookService,
      base: 'zcode',
      marker: '/usr/local/bin/user-zcode.sh',
      setupUserConfig: () =>
        writeJson(zcodeConfig(), {
          userSetting: 'user-zcode-kept',
          hooks: {
            events: {
              Stop: [
                {
                  hooks: [{ type: 'command', command: '/usr/local/bin/user-zcode.sh' }]
                }
              ]
            }
          }
        }),
      configPaths: () => [zcodeConfig()]
    },
    {
      name: 'dsh',
      service: dshHookService,
      base: 'dsh',
      marker: 'user-kept',
      refreshMarkers: ['/usr/local/bin/user-dsh.sh'],
      setupUserConfig: () =>
        writeFile(
          dshPatch(),
          ['- id: user-kept', '  config:', "    apiKeyEnv: 'MY_KEY'", ''].join('\n')
        ),
      afterLegacyInstall: () => {
        const config: { hooks: Record<string, unknown[]> } = JSON.parse(readText(dshManaged()))
        config.hooks.SessionStart.push({
          hooks: [
            {
              type: 'command',
              command: '/usr/local/bin/user-dsh.sh',
              timeout: 10
            }
          ]
        })
        writeJson(dshManaged(), config)
      },
      configPaths: () => [dshPatch(), dshManaged()]
    },
    {
      name: 'jcode',
      service: jcodeHookService,
      base: 'jcode',
      marker: 'my-gate',
      setupUserConfig: () =>
        writeFile(
          jcodeConfig(),
          `[provider]
api_key = "sk-user"

[hooks]
turn_end = ["my-gate"]
`
        ),
      configPaths: () => [jcodeConfig()]
    },
    {
      name: 'kiro',
      service: kiroHookService,
      base: 'kiro',
      marker: '/usr/local/bin/user-kiro-object.sh',
      refreshMarkers: ['/usr/local/bin/user-kiro-list.sh'],
      setupUserConfig: () => {
        writeJson(kiroObject(), {
          name: 'object-agent',
          userSetting: 'user-kiro-kept',
          hooks: {
            Stop: [
              {
                command: '/usr/local/bin/user-kiro-object.sh',
                timeout_ms: 1000
              }
            ]
          }
        })
        writeJson(kiroList(), {
          name: 'list-agent',
          userSetting: 'user-kiro-kept',
          permissions: { tools: {} },
          hooks: [
            {
              name: 'user-hook',
              trigger: 'Stop',
              action: { type: 'command', command: '/usr/local/bin/user-kiro-list.sh' },
              timeout: 10
            }
          ]
        })
      },
      configPaths: () => [kiroObject(), kiroList(), kiroStandalone()]
    }
  ]
}
