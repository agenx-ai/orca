import type * as FsModule from 'node:fs'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const diskFull = vi.hoisted(() => ({ on: false }))

// A full disk lets part of the bytes land, then fails the write.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof FsModule>()
  const writeFileSync: typeof actual.writeFileSync = (file, data, options) => {
    if (diskFull.on && typeof data === 'string' && data.includes('[hooks]')) {
      actual.writeFileSync(file, data.slice(0, 16), options)
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
    }
    actual.writeFileSync(file, data, options)
  }
  return { ...actual, default: { ...actual, writeFileSync }, writeFileSync }
})

import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import {
  applyJcodeManagedHooks,
  parseJcodeHooksTable,
  removeJcodeManagedHooks,
  upgradeJcodeManagedHooks
} from './hook-config'
import { jcodeHookService } from './hook-service'
import {
  getJcodeManagedCommand,
  getJcodeNativeManagedCommand,
  JCODE_HOOK_EVENTS
} from './hook-settings'

describe('jcode hook install', () => {
  let home = ''

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'orca-jcode-hooks-'))
    mkdirSync(join(home, '.jcode'))
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    vi.stubEnv('JCODE_HOME', join(home, '.jcode'))
  })

  afterEach(() => {
    diskFull.on = false
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  })

  it('keeps the user config.toml whole when the rewrite fails partway', () => {
    const configPath = join(home, '.jcode', 'config.toml')
    const userConfig = '[provider]\napi_key = "sk-user"\n\n[hooks]\nturn_end = ["my-gate"]\n'
    writeFileSync(configPath, userConfig)
    diskFull.on = true

    expect(() => jcodeHookService.install()).toThrow('no space left on device')

    expect(readFileSync(configPath, 'utf-8')).toBe(userConfig)
    expect(readdirSync(join(home, '.jcode'))).toEqual(['config.toml'])
  })

  it.each(['Tom & Jerry', 'Tom; Jerry', "Tom & O'Brien"])(
    'upgrades and removes hooks under a Windows profile named %s',
    async (profile) => {
      const profileHome = join(home, profile)
      const configPath = join(home, '.jcode', 'config.toml')
      const binary = join(home, 'orca-agent-hook.exe')
      const userConfig = '[hooks]\nturn_end = ["my-gate"]\n'
      writeFileSync(configPath, userConfig)
      writeFileSync(binary, 'native-binary')
      vi.stubEnv('HOME', profileHome)
      vi.stubEnv('USERPROFILE', profileHome)
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
      try {
        const hooksDir = join(profileHome, '.orca', 'agent-hooks')
        const native = getJcodeNativeManagedCommand(join(hooksDir, 'orca-agent-hook.exe'))
        const legacy = getJcodeManagedCommand(join(hooksDir, 'jcode-hook.cmd'))
        writeFileSync(
          configPath,
          applyJcodeManagedHooks(userConfig, JCODE_HOOK_EVENTS, legacy, 'jcode-hook.cmd').content
        )
        vi.stubEnv('ORCA_AGENT_HOOK_BIN', binary)

        await jcodeHookService.refreshManagedScripts()
        expect(jcodeHookService.getStatus().state).toBe('installed')
        expect(jcodeHookService.install().state).toBe('installed')
        expect(parseJcodeHooksTable(readFileSync(configPath, 'utf-8'))).toEqual(
          Object.fromEntries(
            JCODE_HOOK_EVENTS.map((event) => [
              event,
              event === 'turn_end' ? ['my-gate', native] : native
            ])
          )
        )

        expect(jcodeHookService.remove().managedHooksPresent).toBe(false)
        expect(readFileSync(configPath, 'utf-8')).toBe(userConfig)
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
    }
  )

  it('upgrades and removes hooks under a Windows profile with an apostrophe', () => {
    const hooksDir = String.raw`C:\Users\O'Brien\.orca\agent-hooks`
    const scriptName = 'jcode-hook.cmd'
    const native = getJcodeNativeManagedCommand(String.raw`${hooksDir}\orca-agent-hook.exe`)
    const userConfig = '[hooks]\nturn_end = ["my-gate"]\n'
    const legacy = applyJcodeManagedHooks(
      userConfig,
      JCODE_HOOK_EVENTS,
      getJcodeManagedCommand(String.raw`${hooksDir}\jcode-hook.cmd`),
      scriptName
    ).content

    const refreshed = upgradeJcodeManagedHooks(
      legacy,
      native,
      createManagedCommandMatcher(scriptName)
    )
    const installed = applyJcodeManagedHooks(refreshed, JCODE_HOOK_EVENTS, native, scriptName)

    for (const content of [refreshed, installed.content]) {
      expect(parseJcodeHooksTable(content)).toEqual(
        Object.fromEntries(
          JCODE_HOOK_EVENTS.map((event) => [
            event,
            event === 'turn_end' ? ['my-gate', native] : native
          ])
        )
      )
    }
    expect(installed.userOwnedEvents).toEqual([])
    expect(
      parseJcodeHooksTable(removeJcodeManagedHooks(installed.content, scriptName).content)
    ).toEqual({ turn_end: ['my-gate'] })
  })
})
