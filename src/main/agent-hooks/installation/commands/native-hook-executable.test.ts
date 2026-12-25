import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getInstalledNativeHookExecutablePath,
  getNativeHookAgent,
  getNativeHookExecutableName,
  POSIX_NATIVE_HOOK_EXECUTABLE_NAME,
  resolveBundledNativeHookExecutable,
  resolveBundledNativeHookExecutableAsync,
  WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME
} from './native-hook-executable'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-native-hook-resolver-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('native hook executable resolution', () => {
  it('names executables per platform', () => {
    expect(POSIX_NATIVE_HOOK_EXECUTABLE_NAME).toBe('orca-agent-hook')
    expect(WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME).toBe('orca-agent-hook.exe')
    expect(getNativeHookExecutableName('linux')).toBe('orca-agent-hook')
    expect(getNativeHookExecutableName('darwin')).toBe('orca-agent-hook')
    expect(getNativeHookExecutableName('win32')).toBe('orca-agent-hook.exe')
  })

  it('derives agent names while keeping statusline and tui-state suffixes', () => {
    expect(getNativeHookAgent('/home/u/.orca/agent-hooks/claude-hook.sh')).toBe('claude')
    expect(getNativeHookAgent('C:\\Users\\u\\.orca\\agent-hooks\\claude-hook.cmd')).toBe('claude')
    expect(getNativeHookAgent('claude-hook.ps1')).toBe('claude')
    expect(getNativeHookAgent('/home/u/.orca/agent-hooks/claude-statusline.sh')).toBe(
      'claude-statusline'
    )
    expect(getNativeHookAgent('/home/u/.orca/agent-hooks/antigravity-tui-state.sh')).toBe(
      'antigravity-tui-state'
    )
    expect(getNativeHookAgent('/home/u/.orca/agent-hooks/qwen-code-hook.sh')).toBe('qwen-code')
    expect(getNativeHookAgent('/home/u/.orca/agent-hooks/qoder-cn-hook.cmd')).toBe('qoder-cn')
  })

  it('resolves the installed runtime path with an optional directory and platform', () => {
    expect(getInstalledNativeHookExecutablePath('/tmp/hooks', 'linux')).toBe(
      join('/tmp/hooks', 'orca-agent-hook')
    )
    expect(getInstalledNativeHookExecutablePath('/tmp/hooks', 'win32')).toBe(
      join('/tmp/hooks', 'orca-agent-hook.exe')
    )
  })

  it('prefers an absolute existing ORCA_AGENT_HOOK_BIN', () => {
    const dir = tempDir()
    const binName = getNativeHookExecutableName()
    const source = join(dir, binName)
    writeFileSync(source, 'native-bytes')
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', source)
    expect(resolveBundledNativeHookExecutable()).toBe(source)

    vi.stubEnv('ORCA_AGENT_HOOK_BIN', 'relative/path')
    expect(resolveBundledNativeHookExecutable()).not.toBe('relative/path')

    const missing = join(dir, 'missing', binName)
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', missing)
    expect(resolveBundledNativeHookExecutable()).not.toBe(missing)
  })

  it('falls back from ORCA_AGENT_HOOK_BIN through the installed locations in order', async () => {
    const dir = tempDir()
    const binName = getNativeHookExecutableName()
    const candidates = [
      join(dir, 'env', binName),
      join(dir, 'resources', 'bin', binName),
      join(dir, 'script', 'bin', binName),
      join(dir, 'script', binName),
      join(dir, 'exec', 'bin', binName),
      join(dir, 'exec', binName)
    ]
    for (const candidate of candidates) {
      mkdirSync(dirname(candidate), { recursive: true })
      writeFileSync(candidate, 'native-bytes')
    }
    vi.stubEnv('ORCA_AGENT_HOOK_BIN', candidates[0])
    const { argv, execPath } = process
    const resourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    try {
      Object.defineProperty(process, 'resourcesPath', {
        configurable: true,
        value: join(dir, 'resources')
      })
      process.argv = [argv[0], join(dir, 'script', 'orcad.js')]
      process.execPath = join(dir, 'exec', 'node')
      for (const candidate of candidates) {
        expect(resolveBundledNativeHookExecutable()).toBe(candidate)
        expect(await resolveBundledNativeHookExecutableAsync()).toBe(candidate)
        rmSync(candidate)
      }
    } finally {
      process.argv = argv
      process.execPath = execPath
      if (resourcesPath) {
        Object.defineProperty(process, 'resourcesPath', resourcesPath)
      } else {
        Reflect.deleteProperty(process, 'resourcesPath')
      }
    }
  })
})
