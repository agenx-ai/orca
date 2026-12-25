import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as NativeHookExecutable from '../commands/native-hook-executable'
import {
  getInstalledNativeHookExecutablePath,
  getNativeHookExecutableName
} from '../commands/native-hook-executable'
import {
  installBundledNativeHookExecutable,
  publishBundledNativeHookExecutable
} from './native-hook-publish'

const bundled = vi.hoisted((): { path: string | null } => ({ path: null }))
vi.mock('../commands/native-hook-executable', async (original) => {
  const mod = await original<typeof NativeHookExecutable>()
  return {
    ...mod,
    resolveBundledNativeHookExecutable: () => bundled.path,
    resolveBundledNativeHookExecutableAsync: async () => bundled.path
  }
})

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-native-hook-publish-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllEnvs()
  bundled.path = null
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('native hook executable publishing', () => {
  it('publishes bundled bytes with execute permission and refreshes existing files only', async () => {
    const dir = tempDir()
    const source = join(dir, getNativeHookExecutableName())
    const destination = join(dir, 'dest', 'orca-agent-hook')
    writeFileSync(source, 'first-bytes')
    bundled.path = source

    await publishBundledNativeHookExecutable(destination, { createMissing: false })
    expect(existsSync(destination)).toBe(false)

    await publishBundledNativeHookExecutable(destination, { createMissing: true })
    expect(readFileSync(destination, 'utf8')).toBe('first-bytes')
    if (process.platform !== 'win32') {
      expect(statSync(destination).mode & 0o777).toBe(0o755)
    }

    writeFileSync(source, 'second-bytes')
    await publishBundledNativeHookExecutable(destination, { createMissing: false })
    expect(readFileSync(destination, 'utf8')).toBe('second-bytes')
  })

  it('installs synchronously and returns the destination when already present', () => {
    const dir = tempDir()
    const source = join(dir, getNativeHookExecutableName())
    const destination = join(dir, 'dest', 'orca-agent-hook')
    writeFileSync(source, 'native-bytes')
    bundled.path = source

    expect(installBundledNativeHookExecutable(destination)).toBe(destination)
    expect(readFileSync(destination, 'utf8')).toBe('native-bytes')

    bundled.path = null
    expect(installBundledNativeHookExecutable(destination)).toBe(destination)
    expect(installBundledNativeHookExecutable(join(dir, 'absent'))).toBeNull()
  })

  it.each([
    { name: 'the bundled source cannot be read', source: null },
    { name: 'the destination cannot be replaced', source: 'native-bytes' }
  ])('reports an older binary as unavailable when $name', async ({ source }) => {
    const dir = tempDir()
    const destination = join(dir, 'dest', 'orca-agent-hook')
    bundled.path = join(dir, 'bundled')
    if (source === null) {
      mkdirSync(join(dir, 'dest'))
      writeFileSync(destination, 'older-bytes')
    } else {
      writeFileSync(bundled.path, source)
      // A non-empty directory makes the final rename fail even for root.
      mkdirSync(join(destination, 'blocker'), { recursive: true })
      // Windows would move the destination aside, so that path has to be blocked too.
      mkdirSync(join(`${destination}.old`, 'blocker'), { recursive: true })
    }

    for (const createMissing of [true, false]) {
      expect(await publishBundledNativeHookExecutable(destination, { createMissing })).toBe(false)
    }
    expect(installBundledNativeHookExecutable(destination)).toBeNull()
  })

  it('reports whether the destination is usable after publishing', async () => {
    const dir = tempDir()
    const destination = join(dir, 'dest', 'orca-agent-hook')
    bundled.path = join(dir, 'bundled')
    writeFileSync(bundled.path, 'native-bytes')

    expect(await publishBundledNativeHookExecutable(destination, { createMissing: false })).toBe(
      false
    )
    expect(await publishBundledNativeHookExecutable(destination, { createMissing: true })).toBe(
      true
    )
    bundled.path = null
    expect(await publishBundledNativeHookExecutable(destination, { createMissing: false })).toBe(
      true
    )
    rmSync(destination)
    expect(await publishBundledNativeHookExecutable(destination, { createMissing: true })).toBe(
      false
    )
  })

  it('resolves the installed destination through the shared helper', () => {
    const dir = tempDir()
    const source = join(dir, getNativeHookExecutableName())
    const destination = getInstalledNativeHookExecutablePath(dir)
    writeFileSync(source, 'bytes')
    bundled.path = source

    expect(installBundledNativeHookExecutable(destination)).toBe(destination)
    expect(existsSync(destination)).toBe(true)
  })
})
