import { describe, expect, it } from 'vitest'
import {
  createManagedCommandMatcher,
  hookDefinitionHasManagedCommand
} from './managed-hook-command-matching'
import { upgradeManagedHookEvents } from './managed-hook-command-upgrade'
import {
  buildPosixNativeHookCommand,
  buildWindowsNativeHookCommand,
  isNativeHookCommand
} from './native-hook-command'
import { buildWindowsNativeHookGuard } from './windows-native-hook-guard-command'
import { POSIX_HOOK_ASYNC_FLAG, wrapPosixHookCommand } from './posix-hook-command'
import {
  wrapRuntimeHomeHookCommand,
  wrapRuntimeHomePosixHookCommand
} from './runtime-home-hook-command'
import { wrapWindowsBatchHookCommand } from './windows-direct-cmd-hook-command'
import { buildWindowsHookPowerShellCommand, wrapWindowsHookCommand } from './windows-hook-command'
import {
  getWindowsSystem32Path,
  wrapWindowsPowerShellEncodedCommand
} from './windows-powershell-hook-launcher'
import { HOOK_PARENT_CAPTURE } from '../scripts/hook-process-capture'
import {
  buildCodexHookCommand,
  buildLegacyCodexHookCommand,
  buildNativeCodexHookCommand
} from '../../../codex/hooks/definitions/codex-hook-command-form'
import {
  buildCodexManagedHook,
  CODEX_EVENTS
} from '../../../codex/hooks/definitions/codex-hook-definition'
import { planRealHomeCodexHookEntries } from '../../../codex/hooks/reconciliation/codex-real-home-hook-entry-plan'
import {
  getPosixManagedCommand as getCursorPosixManagedCommand,
  getWindowsManagedCommand as getCursorWindowsManagedCommand,
  isCursorManagedCommand
} from '../../../cursor/hook-script'
import { getPosixManagedCommand as getCopilotPosixManagedCommand } from '../../../copilot/copilot-managed-hook-definitions'
import {
  CLAUDE_HOOK_SETTINGS,
  getNativeStatusLineCommand
} from '../../../claude/hooks/claude-hook-install-config'
import { getStatusLineSlotState } from '../../../claude/hooks/claude-hook-settings-merge'
import { getKiroStandaloneNativeCommand } from '../../../kiro/hook-settings'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import { quoteStartupArg } from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'

describe('createManagedCommandMatcher ownership across Orca hook builders', () => {
  it('leaves entries carrying their own args to the user when upgrading and in the status line', () => {
    const legacy = '/bin/sh "/home/dev/.orca/agent-hooks/gemini-hook.sh"'
    const native = buildPosixNativeHookCommand('gemini')
    const customised = { type: 'command', command: legacy, args: ['--mine'] }
    const plain = { type: 'command', command: legacy, timeout: 7 }
    const upgrade = (hooks: unknown[]) =>
      upgradeManagedHookEvents(
        { Stop: [{ matcher: '*', hooks }] },
        () => native,
        createManagedCommandMatcher('gemini-hook.sh')
      )
    expect(upgrade([customised, plain])).toEqual({
      Stop: [{ matcher: '*', hooks: [customised, { ...plain, command: native }] }]
    })

    const statusLine = {
      type: 'command',
      command: getNativeStatusLineCommand(
        CLAUDE_HOOK_SETTINGS,
        '/home/dev/.orca/agent-hooks/orca-agent-hook'
      )
    }
    expect(getStatusLineSlotState({ statusLine })).toBe('managed')
    expect(getStatusLineSlotState({ statusLine: { ...statusLine, args: ['--mine'] } })).toBe('user')
  })

  it('matches Codex POSIX and Windows hook commands and keeps real-home planning idempotent', () => {
    const matchesCodex = createManagedCommandMatcher('codex-hook.sh')
    const posixCommand = buildCodexHookCommand(
      '/Users/dev/.orca/agent-hooks/codex-hook.sh',
      'darwin'
    )
    const windowsBare = buildCodexHookCommand(
      'C:\\Users\\dev\\.orca\\agent-hooks\\codex-hook.cmd',
      'win32'
    )
    const windowsSpaced = buildCodexHookCommand(
      'C:\\Users\\Jane & Doe\\.orca\\agent-hooks\\codex-hook.cmd',
      'win32',
      { SystemRoot: 'C:\\Windows' }
    )

    expect(matchesCodex(posixCommand)).toBe(true)
    expect(matchesCodex(windowsBare)).toBe(true)
    expect(matchesCodex(windowsSpaced)).toBe(true)

    const installed = Object.fromEntries(
      CODEX_EVENTS.map((eventName) => [
        eventName,
        [{ hooks: [buildCodexManagedHook(posixCommand, eventName)] }]
      ])
    )
    const settled = planRealHomeCodexHookEntries({
      hooks: installed,
      sourcePath: '/Users/dev/.codex/hooks.json',
      material: { events: CODEX_EVENTS, command: posixCommand },
      isOrcaCommand: matchesCodex,
      convertOlderForms: false
    })
    expect(settled.kind).toBe('settle')
    if (settled.kind === 'settle') {
      expect(settled.changedLabels.size).toBe(0)
    }

    const duplicated = Object.fromEntries(
      CODEX_EVENTS.map((eventName) => [
        eventName,
        [
          { hooks: [buildCodexManagedHook(posixCommand, eventName)] },
          { hooks: [buildCodexManagedHook(posixCommand, eventName)] }
        ]
      ])
    )
    const pruned = planRealHomeCodexHookEntries({
      hooks: duplicated,
      sourcePath: '/Users/dev/.codex/hooks.json',
      material: { events: CODEX_EVENTS, command: posixCommand },
      isOrcaCommand: matchesCodex,
      convertOlderForms: false
    })
    expect(pruned.kind).toBe('prune')
    if (pruned.kind === 'prune') {
      for (const eventName of CODEX_EVENTS) {
        expect(pruned.hooks[eventName]).toHaveLength(1)
      }
    }
  })

  it('matches Cursor POSIX (portable sh -c quoting) and Windows (direct .cmd and UTF-8 PowerShell) hook commands', () => {
    const posixWrapped = `/bin/sh -c ${quoteStartupArg(
      getCursorPosixManagedCommand(
        '/Users/dev/.orca/agent-hooks/cursor-hook.sh',
        'beforeSubmitPrompt'
      ),
      'posix'
    )}`
    const windowsPromptDirect = getCursorWindowsManagedCommand(
      'C:\\Users\\dev\\.orca\\agent-hooks\\cursor-hook.cmd',
      'beforeSubmitPrompt'
    )
    const legacyWindowsPs = wrapWindowsPowerShellEncodedCommand(
      `[Console]::InputEncoding = New-Object System.Text.UTF8Encoding; $OutputEncoding = [Console]::InputEncoding; ${buildWindowsHookPowerShellCommand(
        'C:\\Users\\dev\\.orca\\agent-hooks\\cursor-hook.cmd',
        { ORCA_CURSOR_HOOK_RESPONSE: '{"continue":true}' },
        { fallbackStdout: '{"continue":true}' }
      )}`
    )

    expect(isCursorManagedCommand(posixWrapped)).toBe(true)
    expect(isCursorManagedCommand(windowsPromptDirect)).toBe(true)
    expect(
      isCursorManagedCommand(
        getCursorWindowsManagedCommand(
          'C:\\Users\\dev\\.orca\\agent-hooks\\cursor-hook.cmd',
          'stop'
        )
      )
    ).toBe(true)
    expect(
      isCursorManagedCommand(
        getCursorWindowsManagedCommand(
          'C:\\Users\\Jane Doe\\.orca\\agent-hooks\\cursor-hook.cmd',
          'beforeSubmitPrompt'
        )
      )
    ).toBe(true)
    expect(isCursorManagedCommand(legacyWindowsPs)).toBe(true)
    expect(isCursorManagedCommand(`${windowsPromptDirect} & echo user`)).toBe(false)
  })

  it('matches Copilot, Kiro, Claude, and Antigravity managed hook commands', () => {
    const matchesCopilot = createManagedCommandMatcher('copilot-hook.sh')
    expect(
      matchesCopilot(
        getCopilotPosixManagedCommand(
          '/Users/dev/.orca/agent-hooks/copilot-hook.sh',
          'SessionStart'
        )
      )
    ).toBe(true)
    expect(
      matchesCopilot(
        `${getWindowsSystem32Path('cmd.exe')} /d /c C:/Users/dev/.orca/agent-hooks/copilot-hook.cmd SessionStart`
      )
    ).toBe(true)
    expect(
      matchesCopilot(
        wrapWindowsHookCommand('C:\\Users\\Jane Doe\\.orca\\agent-hooks\\copilot-hook.cmd', {
          ORCA_COPILOT_HOOK_EVENT: 'SessionStart'
        })
      )
    ).toBe(true)

    const matchesKiro = createManagedCommandMatcher('kiro-hook.sh')
    expect(
      matchesKiro(
        wrapPosixHookCommand(
          '/Users/dev/.orca/agent-hooks/kiro-hook.sh',
          {},
          { exitOutsideOrca: true }
        )
      )
    ).toBe(true)
    expect(
      matchesKiro(
        `if defined ORCA_PANE_KEY ${wrapWindowsBatchHookCommand('C:\\Users\\Jane Doe\\.orca\\agent-hooks\\kiro-hook.cmd')}`
      )
    ).toBe(true)

    const matchesClaude = createManagedCommandMatcher('claude-hook.sh')
    expect(matchesClaude(wrapRuntimeHomeHookCommand('claude-hook'))).toBe(true)
    expect(
      matchesClaude(wrapRuntimeHomeHookCommand('claude-hook', { neutralJsonWhenMissing: true }))
    ).toBe(true)
    expect(
      matchesClaude(
        wrapRuntimeHomeHookCommand('claude-hook', {
          neutralJsonWhenMissing: true,
          posixExecDrain: false
        })
      )
    ).toBe(true)
    expect(matchesClaude(wrapRuntimeHomePosixHookCommand('claude-hook'))).toBe(true)
    const claudeAsync = `${POSIX_HOOK_ASYNC_FLAG}${wrapRuntimeHomeHookCommand('claude-hook', { neutralJsonWhenMissing: true })}`
    expect(matchesClaude(claudeAsync)).toBe(true)
    expect(matchesClaude(`${claudeAsync}; echo user`)).toBe(false)
    expect(matchesClaude(`${POSIX_HOOK_ASYNC_FLAG}echo user; ${claudeAsync}`)).toBe(false)

    const matchesAntigravity = createManagedCommandMatcher('antigravity-hook.sh')
    const agyInner = wrapPosixHookCommand(
      '/Users/dev/.orca/agent-hooks/antigravity-hook.sh',
      { ORCA_ANTIGRAVITY_EVENT: 'pre_tool_use' },
      { fallbackStdout: '{}', stdinMayStayOpen: true }
    )
    expect(
      matchesAntigravity(`/bin/sh -c ${quotePosixShell(`${HOOK_PARENT_CAPTURE}${agyInner}`)}`)
    ).toBe(true)
  })

  it('rejects composite or user-modified commands referencing Orca hook scripts', () => {
    const matchesCodex = createManagedCommandMatcher('codex-hook.sh')
    const matchesCursor = createManagedCommandMatcher('cursor-hook.sh')
    const matchesCopilot = createManagedCommandMatcher('copilot-hook.sh')

    const codexPosix = buildCodexHookCommand('/Users/dev/.orca/agent-hooks/codex-hook.sh', 'darwin')
    expect(matchesCodex(`${codexPosix}; echo user`)).toBe(false)
    expect(
      matchesCodex(
        'if [ -n "${MY_USER_VAR-}" ] && [ -f "/Users/dev/.orca/agent-hooks/codex-hook.sh" ]; then /bin/sh "/Users/dev/.orca/agent-hooks/codex-hook.sh"; fi'
      )
    ).toBe(false)
    expect(
      matchesCodex(
        'C:\\Windows\\System32\\cmd.exe --% /d /v:off /c @"C:/Users/dev/.orca/agent-hooks/codex-hook.cmd" & echo user'
      )
    ).toBe(false)
    expect(
      matchesCopilot(
        'C:/Windows/System32/cmd.exe /d /c C:/Users/dev/.orca/agent-hooks/copilot-hook.cmd SessionStart & echo user'
      )
    ).toBe(false)
    expect(
      matchesCursor(
        `/bin/sh -c ${quoteStartupArg(
          getCursorPosixManagedCommand('/Users/dev/.orca/agent-hooks/cursor-hook.sh', 'stop'),
          'posix'
        )}; echo user`
      )
    ).toBe(false)
  })

  it('matches native POSIX guarded, Windows, PowerShell, and Codex form 3 commands', () => {
    const matchesClaude = createManagedCommandMatcher('claude-hook.sh')
    expect(matchesClaude(buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' }))).toBe(
      true
    )
    expect(
      matchesClaude(
        buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' }).replace(
          ' || ',
          ' --async || '
        )
      )
    ).toBe(true)
    expect(
      matchesClaude(
        buildPosixNativeHookCommand('claude', { args: ['Event'], fallbackStdout: '{}' })
      )
    ).toBe(true)
    expect(
      matchesClaude(
        `${buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' })} && echo user`
      )
    ).toBe(false)
    expect(
      matchesClaude(
        buildPosixNativeHookCommand('claude', { fallbackStdout: '{}' }).replace(
          ' || [ $?',
          ' && my-hook || [ $?'
        )
      )
    ).toBe(false)
    expect(matchesClaude(buildPosixNativeHookCommand('other', { fallbackStdout: '{}' }))).toBe(
      false
    )
    expect(
      matchesClaude(
        '[ -x "${HOME-}/.orca/agent-hooks/orca-agent-hook" ] && "${HOME-}/.orca/agent-hooks/orca-agent-hook" claude || printf \'{"continue":true}\\n\''
      )
    ).toBe(true)

    // Written by builds before the fallback read stdin.
    for (const fallback of [':', "printf '{}\\n'", `printf '%s\\n' '{"decision":""}'`]) {
      expect(
        matchesClaude(
          `[ -x "\${HOME-}/.orca/agent-hooks/orca-agent-hook" ] && "\${HOME-}/.orca/agent-hooks/orca-agent-hook" claude || ${fallback}`
        )
      ).toBe(true)
    }

    const matchesQwen = createManagedCommandMatcher('qwen-code-hook.sh')
    expect(matchesQwen(buildPosixNativeHookCommand('qwen-code', { fallbackStdout: '{}' }))).toBe(
      true
    )
    expect(
      matchesQwen(
        buildWindowsNativeHookCommand(
          'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe',
          'qwen-code',
          { fallbackStdout: '{}' }
        )
      )
    ).toBe(true)
    expect(
      matchesQwen(
        buildWindowsNativeHookCommand(
          'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe',
          'qwen-code',
          { fallbackStdout: '{}', shell: 'powershell' }
        )
      )
    ).toBe(true)
    expect(
      matchesQwen(
        buildWindowsNativeHookCommand(
          'C:\\Users\\Jane Doe\\.orca\\agent-hooks\\orca-agent-hook.exe',
          'qwen-code',
          { fallbackStdout: '{}' }
        )
      )
    ).toBe(true)
    expect(
      matchesQwen(
        buildWindowsNativeHookCommand('\\\\server\\share\\orca-agent-hook.exe', 'qwen-code', {
          fallbackStdout: '{}'
        })
      )
    ).toBe(true)

    expect(
      matchesQwen(
        `${buildWindowsNativeHookCommand(
          'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe',
          'qwen-code',
          { fallbackStdout: '{}' }
        )} & echo user`
      )
    ).toBe(false)

    const matchesCodex = createManagedCommandMatcher('codex-hook.sh')
    const nativePosix = buildNativeCodexHookCommand(
      '/Users/dev/.orca/agent-hooks/codex-hook.sh',
      'darwin'
    )
    expect(matchesCodex(nativePosix)).toBe(true)
    expect(
      matchesCodex(
        buildNativeCodexHookCommand('C:\\Users\\dev\\.orca\\agent-hooks\\codex-hook.cmd', 'win32')
      )
    ).toBe(true)
    expect(
      matchesCodex(
        buildNativeCodexHookCommand(
          'C:\\Users\\Jane & Doe\\.orca\\agent-hooks\\codex-hook.cmd',
          'win32',
          { SystemRoot: 'C:\\Windows' }
        )
      )
    ).toBe(true)
    expect(
      matchesCodex(
        ': orca-agent-hook-form=3; b="${ORCA_AGENT_HOOK_ROOT:+${ORCA_AGENT_HOOK_ROOT}/agent-hooks/orca-agent-hook}"; [ -x "${b:=${HOME-}/.orca/agent-hooks/orca-agent-hook}" ] && "$b" codex || :'
      )
    ).toBe(true)
    expect(matchesCodex(`${nativePosix}; echo user`)).toBe(false)
    expect(
      matchesCodex(
        buildLegacyCodexHookCommand('/Users/dev/.orca/agent-hooks/codex-hook.sh', 'darwin')
      )
    ).toBe(true)

    const guard = buildWindowsNativeHookGuard(
      'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe',
      'claude'
    )
    expect(guard).not.toBeNull()
    expect(matchesClaude.execForm?.(['claude'])).toBe(true)
    expect(matchesClaude.execForm?.(['claude', '--async'])).toBe(true)
    expect(matchesClaude.execForm?.(['claude', 'Stop'])).toBe(true)
    expect(matchesClaude.execForm?.(['claude', '--async', 'Stop'])).toBe(false)
    expect(matchesClaude.execForm?.(['other'])).toBe(false)
    expect(hookDefinitionHasManagedCommand({ hooks: [guard!] }, matchesClaude)).toBe(true)
  })

  it.each([
    ['linux', '/home/dev/.orca/agent-hooks/orca-agent-hook'],
    ['win32', 'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe'],
    ['win32', 'C:\\Users\\Jane Doe\\.orca\\agent-hooks\\orca-agent-hook.exe']
  ] as const)('matches the pane-guarded Kiro standalone command on %s: %s', (platform, exePath) => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { ...original, value: platform })
    try {
      const command = getKiroStandaloneNativeCommand(exePath)
      expect(command).toContain('ORCA_PANE_KEY')
      const matchesKiro = createManagedCommandMatcher('kiro-hook.sh')
      expect(matchesKiro(command)).toBe(true)
      expect(matchesKiro(`${command} & echo user`)).toBe(false)
      expect(createManagedCommandMatcher('gemini-hook.sh')(command)).toBe(false)
    } finally {
      Object.defineProperty(process, 'platform', original)
    }
  })

  it.each([
    'C:\\Users\\Jane Doe\\.orca\\agent-hooks\\orca-agent-hook.exe',
    'C:\\Users\\\u738b\u5c0f\u660e\\.orca\\agent-hooks\\orca-agent-hook.exe'
  ])('keeps the Windows status line off PowerShell for %s', (exePath) => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { ...original, value: 'win32' })
    try {
      const command = getNativeStatusLineCommand(CLAUDE_HOOK_SETTINGS, exePath)
      expect(command).not.toMatch(/powershell/i)
      expect(command).toContain(
        '"${HOME-}/.orca/agent-hooks/orca-agent-hook.exe" claude-statusline'
      )
      expect(isNativeHookCommand(command)).toBe(true)
      const config = { statusLine: { type: 'command', command } }
      expect(getStatusLineSlotState(config, 'claude-statusline.cmd')).toBe('managed')
      const userConfig = { statusLine: { type: 'command', command: `${command}; my-line` } }
      expect(getStatusLineSlotState(userConfig, 'claude-statusline.cmd')).toBe('user')
    } finally {
      Object.defineProperty(process, 'platform', original)
    }
  })

  it('matches Windows script and exe paths whose separators are escaped', () => {
    const matchesJcode = createManagedCommandMatcher('jcode-hook.cmd')
    const dir = String.raw`C:\\Users\\O'Brien\\.orca\\agent-hooks`
    expect(matchesJcode(String.raw`"${dir}\\jcode-hook.cmd"`)).toBe(true)
    expect(matchesJcode(String.raw`"${dir}\\orca-agent-hook.exe" jcode`)).toBe(true)
    expect(matchesJcode(String.raw`"${dir}\\mine\\jcode-hook.cmd"`)).toBe(false)
    expect(matchesJcode(String.raw`"${dir}-mine\\orca-agent-hook.exe" jcode`)).toBe(false)
  })

  it('reads shell metacharacters inside a quoted exe path as part of the path', () => {
    const matchesJcode = createManagedCommandMatcher('jcode-hook.cmd')
    const exe = String.raw`C:\Users\Tom & Jerry; x\.orca\agent-hooks\orca-agent-hook.exe`
    expect(matchesJcode(`'${exe}' jcode`)).toBe(true)
    expect(matchesJcode(`"${exe}" jcode`)).toBe(true)
    for (const composite of [
      `'${exe}' jcode && my-hook`,
      `'${exe}' jcode; my-hook`,
      `'${exe}' jcode;`,
      `'${exe}' jcode\nmy-hook`,
      `'${exe}' && jcode`,
      `my-hook && '${exe}' jcode`,
      `my-hook; '${exe}' jcode`,
      `${exe} jcode`,
      'my-hook;/home/dev/.orca/agent-hooks/orca-agent-hook jcode'
    ]) {
      expect(matchesJcode(composite), composite).toBe(false)
    }
  })

  it('keeps Antigravity native command ownership per event target', () => {
    const matchesAntigravity = createManagedCommandMatcher('antigravity-hook.sh')
    for (const eventName of ['Stop', 'PreToolUse', 'PostToolUse']) {
      const command = buildPosixNativeHookCommand('antigravity', {
        args: [eventName],
        fallbackStdout:
          eventName === 'Stop' ? '{"decision":""}' : eventName === 'PreToolUse' ? undefined : '{}'
      })
      expect(matchesAntigravity(command)).toBe(true)
    }
    expect(
      matchesAntigravity(
        buildWindowsNativeHookCommand(
          'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe',
          'antigravity',
          { args: ['Stop'], fallbackStdout: '{"decision":""}' }
        )
      )
    ).toBe(true)
    expect(
      matchesAntigravity(
        buildPosixNativeHookCommand('antigravity', { args: ['Stop'], fallbackStdout: '{}' })
      )
    ).toBe(true)

    const wrappedAntigravity = `/bin/sh -c ${quotePosixShell(
      buildPosixNativeHookCommand('antigravity', {
        args: ['Stop'],
        fallbackStdout: '{"decision":""}'
      })
    )}`
    expect(matchesAntigravity(wrappedAntigravity)).toBe(true)
    const matchesTui = createManagedCommandMatcher('antigravity-tui-state.sh')
    expect(
      matchesTui(
        `/bin/sh -c ${quotePosixShell(buildPosixNativeHookCommand('antigravity-tui-state'))}`
      )
    ).toBe(true)
    const matchesCursor = createManagedCommandMatcher('cursor-hook.sh')
    expect(
      matchesCursor(
        `/bin/sh -c ${quotePosixShell(
          buildPosixNativeHookCommand('cursor', {
            args: ['beforeSubmitPrompt'],
            fallbackStdout: '{"continue":true}'
          })
        )}`
      )
    ).toBe(true)
  })
})
