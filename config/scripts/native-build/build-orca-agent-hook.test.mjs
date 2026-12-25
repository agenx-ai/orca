import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const {
  verifyPackagedWindowsAgentHook
} = require('../desktop-distribution/runtime-verification/verify-packaged-windows-agent-hook.cjs')
const { PE_MACHINE } = require('./windows/windows-pe-machine.cjs')
const electronBuilderConfig = require('../../electron-builder.config.cjs')

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const tempDirs = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'orca-agent-hook-build-'))
  tempDirs.push(dir)
  return dir
}

/** The real build scripts beside a cargo that records its call and yields a real host binary. */
function makeBuildCheckout() {
  const root = makeTempDir()
  cpSync(
    join(REPO_ROOT, 'config/scripts/native-build'),
    join(root, 'config/scripts/native-build'),
    {
      recursive: true
    }
  )
  cpSync(join(REPO_ROOT, 'native/windows-agent-hook'), join(root, 'native/windows-agent-hook'), {
    recursive: true,
    filter: (source) => !/[\\/](?:target|\.build)$/.test(source)
  })
  writeFileSync(join(root, 'package.json'), '{"version":"7.8.9"}')
  const bin = join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'cargo'),
    `#!/bin/sh
[ "$1" = --version ] && exit 0
printf '%s\\n' "version=$ORCA_HOOK_BUILD_VERSION" "$@" > '${root}/cargo-call'
mkdir -p target/release
cp '${process.execPath}' target/release/orca-agent-hook
`
  )
  writeFileSync(join(bin, 'rustup'), '#!/bin/sh\nexit 1\n')
  chmodSync(join(bin, 'cargo'), 0o755)
  chmodSync(join(bin, 'rustup'), 0o755)
  const output = join(root, 'out', 'orca-agent-hook')
  const build = (...args) =>
    spawnSync(
      process.execPath,
      [
        join(root, 'config/scripts/native-build/build-orca-agent-hook.mjs'),
        '--output',
        output,
        ...args
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH ?? ''}`,
          RUSTUP_HOME: join(root, 'rustup')
        },
        encoding: 'utf8'
      }
    )
  return { root, output, build }
}

describe.skipIf(process.platform === 'win32')('building orca-agent-hook on POSIX', () => {
  it('passes the package version to a locked release build and stores an executable', () => {
    const { root, output, build } = makeBuildCheckout()
    const result = build()
    expect(result.status, result.stderr).toBe(0)
    const call = readFileSync(join(root, 'cargo-call'), 'utf8').split('\n')
    expect(call.slice(0, 4)).toEqual(['version=7.8.9', 'build', '--release', '--locked'])
    expect(statSync(output).mode & 0o777).toBe(0o755)
  })

  it('rebuilds after a version change but not for the same inputs', () => {
    const { root, build } = makeBuildCheckout()
    const call = join(root, 'cargo-call')
    expect(build().status).toBe(0)
    rmSync(call)
    expect(build().status).toBe(0)
    expect(existsSync(call)).toBe(false)
    writeFileSync(join(root, 'package.json'), '{"version":"7.9.0"}')
    expect(build().status).toBe(0)
    expect(readFileSync(call, 'utf8')).toContain('version=7.9.0')
  })

  // The stand-in binary is Node, which needs a glibc newer than the compat floor of 2.17.
  it.runIf(process.platform === 'linux' && process.report.getReport().header.glibcVersionRuntime)(
    'refuses a binary above the requested glibc floor',
    () => {
      const { output, build } = makeBuildCheckout()
      const result = build('--glibc-floor', 'compat')
      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain('GLIBC_2.')
      expect(existsSync(output)).toBe(false)
    }
  )
})

describe('packaging orca-agent-hook', () => {
  it.each(['linux', 'mac'])(
    'ships the %s build of the target arch in resources/bin',
    (platform) => {
      const directory = platform === 'mac' ? 'darwin' : 'linux'
      expect(electronBuilderConfig[platform].extraResources).toContainEqual({
        from: `native/windows-agent-hook/.build/${directory}-\${arch}`,
        to: 'bin',
        filter: ['orca-agent-hook']
      })
    }
  )

  it('ships the Windows executable in resources/bin', () => {
    expect(electronBuilderConfig.win.extraResources).toContainEqual({
      from: 'native/windows-agent-hook/.build/orca-agent-hook.exe',
      to: 'bin/orca-agent-hook.exe'
    })
  })

  it('rejects a Windows package without the hook or with one for another arch', () => {
    const resources = makeTempDir()
    expect(() => verifyPackagedWindowsAgentHook(resources, 1)).toThrow(
      'Missing packaged agent hook'
    )
    const pe = Buffer.alloc(0x100)
    pe.write('MZ')
    pe.writeUInt32LE(0x80, 0x3c)
    pe.write('PE\0\0', 0x80)
    pe.writeUInt16LE(PE_MACHINE.x64, 0x84)
    mkdirSync(join(resources, 'bin'))
    writeFileSync(join(resources, 'bin', 'orca-agent-hook.exe'), pe)
    expect(() => verifyPackagedWindowsAgentHook(resources, 1)).not.toThrow()
    expect(() => verifyPackagedWindowsAgentHook(resources, 3)).toThrow(
      'Packaged agent hook for arm64'
    )
  })
})
