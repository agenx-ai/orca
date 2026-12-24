import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ORCAD_PROVIDER_EXEC_SLOT_FILE,
  ORCAD_TERMINAL_HOST_SLOT_FILE,
  orcadAgentHookSlotFile,
  orcadNodePtySlotFiles
} from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
import {
  findSlotProblems,
  LINUX_PROVIDER_EXEC_MODE,
  slotNeedsTerminalHost
} from './orcad-prebuild-slot-contents.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const tempDirs = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function writeToolchainWrapper(path, zigArgs, translate) {
  const source = `#!/usr/bin/env node
const { spawnSync } = require('node:child_process')
let args = process.argv.slice(2)
${
  translate
    ? `args = args.flatMap((arg) =>
  arg === '-Wl,--no-as-needed,-l:libutil.so.1,-l:libpthread.so.0,--as-needed'
    ? ['-Wl,--no-as-needed', '-lutil', '-lpthread', '-Wl,--as-needed']
    : arg === '-l:libutil.so.1'
      ? ['-lutil']
      : arg === '-l:libpthread.so.0'
        ? ['-lpthread']
        : [arg]
)`
    : ''
}
const result = spawnSync(process.env.ORCA_TEST_ZIG || 'zig', ${JSON.stringify(zigArgs)}.concat(args), {
  stdio: 'inherit'
})
process.exit(result.status ?? 1)
`
  writeFileSync(path, source)
  chmodSync(path, 0o755)
}

function makeIsolatedWorkspace() {
  const base = process.env.TMPDIR ?? join(process.cwd(), '.tmp')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'orcad-real-linux-slots-'))
  tempDirs.push(root)
  cpSync(join(REPO_ROOT, 'config'), join(root, 'config'), { recursive: true })
  copyFileSync(join(REPO_ROOT, 'package.json'), join(root, 'package.json'))
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(root, 'node_modules'))
  symlinkSync(join(REPO_ROOT, 'src'), join(root, 'src'))
  mkdirSync(join(root, 'out'), { recursive: true })
  symlinkSync(join(REPO_ROOT, 'out', 'node-runtime-cache'), join(root, 'out', 'node-runtime-cache'))
  for (const crate of [
    'provider-exec',
    'journal-file-lock',
    'orca-terminal-host',
    'wayland-clipboard',
    'windows-agent-hook'
  ]) {
    cpSync(join(REPO_ROOT, 'native', crate), join(root, 'native', crate), {
      recursive: true,
      filter: (source) =>
        !source.endsWith(join('orca-terminal-host', 'target')) &&
        !source.endsWith(join('windows-agent-hook', 'target')) &&
        !source.endsWith(join('windows-agent-hook', '.build'))
    })
  }

  const bin = join(root, 'bin')
  mkdirSync(bin)
  writeToolchainWrapper(join(bin, 'cc-glibc'), ['cc', '-target', 'x86_64-linux-gnu.2.28'], true)
  writeToolchainWrapper(join(bin, 'cxx-glibc'), ['c++', '-target', 'x86_64-linux-gnu.2.28'], true)
  writeToolchainWrapper(join(bin, 'cc-musl'), ['cc', '-target', 'x86_64-linux-musl'], false)
  writeToolchainWrapper(join(bin, 'cxx-musl'), ['c++', '-target', 'x86_64-linux-musl'], false)
  writeFileSync(
    join(bin, 'preload-musl.cjs'),
    `const original = process.report.getReport.bind(process.report)
process.report.getReport = (...args) => {
  const report = original(...args)
  if (report && report.header) {
    delete report.header.glibcVersionRuntime
  }
  return report
}
`
  )
  return { root, bin }
}

function runBuilder(root, bin, args, musl) {
  if (musl) {
    rmSync(join(bin, 'cc'), { force: true })
    symlinkSync(join(bin, 'cc-musl'), join(bin, 'cc'))
  }
  const builder = join(
    root,
    'config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs'
  )
  const nodeArgs = musl
    ? ['--require', join(bin, 'preload-musl.cjs'), builder, ...args]
    : [builder, ...args]
  const env = {
    ...process.env,
    PATH: musl ? `${bin}:${process.env.PATH ?? ''}` : (process.env.PATH ?? ''),
    CC: join(bin, musl ? 'cc-musl' : 'cc-glibc'),
    CXX: join(bin, musl ? 'cxx-musl' : 'cxx-glibc'),
    CFLAGS: '-g0',
    CXXFLAGS: '-g0',
    ORCA_TEST_ZIG: process.env.ORCA_TEST_ZIG || 'zig'
  }
  return spawnSync(process.execPath, nodeArgs, {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 32 * 1024 * 1024
  })
}

const canBuildRealSlots =
  process.platform === 'linux' &&
  existsSync(join(REPO_ROOT, 'out', 'node-runtime-cache')) &&
  spawnSync(process.env.ORCA_TEST_ZIG || 'zig', ['version'], { stdio: 'ignore' }).status === 0

describe.skipIf(!canBuildRealSlots)('real Linux prebuild slots carry the daemon exec mode', () => {
  it('builds glibc and musl slots whose manifest marks are required and accepted by packaging', () => {
    const { root, bin } = makeIsolatedWorkspace()

    const glibc = runBuilder(root, bin, ['--slot=linux-x64-glibc'], false)
    expect(glibc.status, `${glibc.stdout}\n${glibc.stderr}`).toBe(0)
    const musl = runBuilder(root, bin, [], true)
    expect(musl.status, `${musl.stdout}\n${musl.stderr}`).toBe(0)

    const prebuildsDir = join(root, 'out', 'orcad-prebuilds')
    const manifest = JSON.parse(readFileSync(join(prebuildsDir, 'manifest.json'), 'utf8'))
    for (const slot of ['linux-x64-glibc', 'linux-x64-musl']) {
      expect(manifest.slots[slot]).toMatchObject({
        platform: 'linux',
        arch: 'x64',
        libc: slot.endsWith('-musl') ? 'musl' : 'glibc',
        providerExecMode: LINUX_PROVIDER_EXEC_MODE
      })
      const expectedFiles = [
        ...orcadNodePtySlotFiles(slot),
        ORCAD_PROVIDER_EXEC_SLOT_FILE,
        ...(slotNeedsTerminalHost(slot) ? [ORCAD_TERMINAL_HOST_SLOT_FILE] : []),
        orcadAgentHookSlotFile(slot)
      ].sort()
      expect(Object.keys(manifest.slots[slot].files).sort()).toEqual(expectedFiles)
    }

    expect(findSlotProblems(manifest, prebuildsDir, ['linux-x64-glibc', 'linux-x64-musl'])).toEqual(
      []
    )
    const gate = spawnSync(
      process.execPath,
      [
        join(root, 'config/scripts/orcad-distribution/prebuilds/build-orcad-prebuilds.mjs'),
        '--require-slots=linux-x64-glibc,linux-x64-musl'
      ],
      { cwd: root, env: process.env, encoding: 'utf8' }
    )
    expect(gate.status, `${gate.stdout}\n${gate.stderr}`).toBe(0)
    expect(gate.stdout).toContain('verified 2 slot(s): linux-x64-glibc, linux-x64-musl')

    const stripped = structuredClone(manifest)
    delete stripped.slots['linux-x64-musl'].providerExecMode
    expect(findSlotProblems(stripped, prebuildsDir, ['linux-x64-musl'])).toEqual([
      'linux-x64-musl: provider exec helper lacks the daemon exec mode; rebuild the slot'
    ])
  }, 360_000)
})
