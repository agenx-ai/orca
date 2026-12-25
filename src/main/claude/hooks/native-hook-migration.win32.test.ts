import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type * as Os from 'node:os'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as NativeHookExecutable from '../../agent-hooks/installation/commands/native-hook-executable'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'

const home = vi.hoisted(() => ({ dir: '' }))
const bundled = vi.hoisted((): { path: string | null } => ({ path: null }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof Os>()
  return { ...os, homedir: () => home.dir }
})
vi.mock('../../agent-hooks/installation/commands/native-hook-executable', async (original) => {
  const mod = await original<typeof NativeHookExecutable>()
  return {
    ...mod,
    resolveBundledNativeHookExecutable: () => bundled.path,
    resolveBundledNativeHookExecutableAsync: async () => bundled.path
  }
})

import { AntigravityHookService } from '../../antigravity/hook-service'
import { codebuddyHookService } from '../../codebuddy/hook-service'
import { openClaudeHookService } from '../../openclaude/hook-service'
import { qoderCnHookService, qoderHookService } from '../../qoder/hook-service'
import { qwenCodeHookService } from '../../qwen-code/hook-service'
import { claudeHookService } from '../hook-service'

const USER_HOOK = { type: 'command', command: 'C:\\tools\\user-hook.cmd' }
const antigravityHookService = new AntigravityHookService()
const antigravityTuiSettings = (): string =>
  join(home.dir, '.gemini', 'antigravity-cli', 'settings.json')

const SERVICES = [
  ['claude', claudeHookService],
  ['openclaude', openClaudeHookService],
  ['qoder', qoderHookService],
  ['qoder-cn', qoderCnHookService],
  ['qwen-code', qwenCodeHookService],
  ['codebuddy', codebuddyHookService],
  ['antigravity', antigravityHookService]
] as const

/** Config text with the PowerShell of every -EncodedCommand appended. */
function decodedText(paths: string[]): string {
  const text = paths
    .filter((path) => existsSync(path))
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')
  const scripts = [...text.matchAll(/-EncodedCommand ([A-Za-z0-9+/=]+)/g)].map((match) =>
    Buffer.from(match[1], 'base64').toString('utf16le')
  )
  return [text, ...scripts].join('\n')
}

describe.runIf(process.platform === 'win32')('native hook migration on Windows', () => {
  beforeEach(() => {
    home.dir = mkdtempSync(join(tmpdir(), 'orca-win-hook-migration-'))
    setAppEnvironment({
      getPath: () => join(home.dir, 'userData'),
      getAppPath: () => join(home.dir, 'app'),
      getVersion: () => '0.0.0',
      isPackaged: () => false,
      onWillQuit: () => {},
      exit: () => {},
      getAppMetrics: () => []
    })
    for (const name of ['CLAUDE_CONFIG_DIR', 'QWEN_HOME', 'QWEN_CONFIG_DIR']) {
      vi.stubEnv(name, '')
    }
    bundled.path = null
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    removeTreeSync(home.dir)
  })

  it.each(SERVICES)(
    '%s moves its .cmd hooks to the exe on refresh and removes only its entries',
    async (name, service) => {
      const configPath = service.getStatus().configPath
      mkdirSync(dirname(configPath), { recursive: true })
      const hooks =
        name === 'antigravity'
          ? { 'orca-status': { Stop: [USER_HOOK] } }
          : { hooks: { Stop: [{ hooks: [USER_HOOK] }] } }
      writeFileSync(configPath, JSON.stringify(hooks))
      const paths = [configPath, antigravityTuiSettings()]
      expect((await service.install()).state).toBe('installed')
      expect(decodedText(paths)).not.toContain('orca-agent-hook.exe')
      const legacy = [...decodedText(paths).matchAll(/agent-hooks[\\/]+([\w-]+\.cmd)/g)].map(
        (match) => match[1]
      )
      expect(legacy).not.toEqual([])

      bundled.path = join(home.dir, 'bundled.exe')
      writeFileSync(bundled.path, 'native-hook-binary')
      await service.refreshManagedScripts()

      const exe = join(home.dir, '.orca', 'agent-hooks', 'orca-agent-hook.exe')
      expect(readFileSync(exe, 'utf8')).toBe('native-hook-binary')
      const refreshed = decodedText(paths)
      expect(refreshed).toContain('orca-agent-hook.exe')
      expect(refreshed).toContain('user-hook.cmd')
      for (const script of legacy) {
        expect(refreshed).not.toContain(script)
        expect(existsSync(join(home.dir, '.orca', 'agent-hooks', script))).toBe(true)
      }
      expect(service.getStatus().state).toBe('installed')

      expect((await service.remove()).state).toBe('not_installed')
      expect(decodedText(paths)).not.toContain('orca-agent-hook.exe')
      expect(decodedText(paths)).toContain('user-hook.cmd')
      expect(existsSync(exe)).toBe(true)
    }
  )
})
