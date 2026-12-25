import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isOrcadExecutableArtifact,
  orcadAgentHookFilename,
  orcadAgentHookSlotFile,
  orcadArtifactFilenames,
  orcadTemplateTargetFilenames,
  ORCAD_PROVIDER_EXEC_SLOT_FILE
} from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
import {
  isOrcadNativeBinaryArtifact,
  orcadStandaloneArtifactFilenames
} from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-standalone-artifacts.ts'
import {
  findCompatAddonGaps,
  findSlotProblems,
  LINUX_PROVIDER_EXEC_MODE,
  mergeManifest,
  sha256Of
} from './orcad-prebuild-slot-contents.mjs'
import { WINDOWS_PREBUILD_CACHE_INPUTS } from './orcad-windows-prebuild-cache.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const POSIX_TARGETS = [
  'linux-x64-glibc',
  'linux-x64-glibc217',
  'linux-arm64-glibc',
  'linux-x64-musl',
  'linux-arm64-musl',
  'darwin-x64',
  'darwin-arm64'
]
const WINDOWS_TARGETS = ['win32-x64', 'win32-arm64']

const dirs = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A hash-valid musl slot, the smallest one: provider exec helper plus agent hook. */
function writeMuslSlot() {
  const dir = mkdtempSync(join(tmpdir(), 'orcad-slot-agent-hook-'))
  dirs.push(dir)
  const slot = 'linux-x64-musl'
  const files = Object.fromEntries(
    [ORCAD_PROVIDER_EXEC_SLOT_FILE, orcadAgentHookSlotFile(slot)].map((file) => {
      const path = join(dir, slot, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, file)
      chmodSync(path, 0o755)
      return [file, sha256Of(path)]
    })
  )
  const manifest = mergeManifest(null, {
    slot,
    version: '1.1.0',
    napi: 8,
    nodeHeaders: '24.21.0',
    entry: {
      platform: 'linux',
      arch: 'x64',
      libc: 'musl',
      glibc: null,
      napi: 8,
      providerExecMode: LINUX_PROVIDER_EXEC_MODE,
      files
    }
  })
  return { dir, slot, manifest }
}

describe('orca-agent-hook in orcad builds', () => {
  it.each([
    ...POSIX_TARGETS.map((target) => [target, 'orca-agent-hook']),
    ...WINDOWS_TARGETS.map((target) => [target, 'orca-agent-hook.exe'])
  ])('%s ships %s as a target file of the Node and standalone builds', (target, name) => {
    expect(orcadAgentHookSlotFile(target)).toBe(`agent-hook/${name}`)
    expect(orcadAgentHookFilename(target)).toBe(`bin/${name}`)
    expect(orcadArtifactFilenames(target, [])).toContain(`bin/${name}`)
    expect(orcadTemplateTargetFilenames(target)).toContain(`bin/${name}`)
    expect(orcadStandaloneArtifactFilenames(target, null)).toContain(`bin/${name}`)
    expect(isOrcadNativeBinaryArtifact(`bin/${name}`)).toBe(true)
    // Installers set 0755 on exactly these files.
    expect(isOrcadExecutableArtifact(`bin/${name}`)).toBe(!name.endsWith('.exe'))
  })

  it('blocks packaging a slot that lacks the hook, lost it, or holds other bytes', () => {
    const { dir, slot, manifest } = writeMuslSlot()
    const file = orcadAgentHookSlotFile(slot)
    expect(findSlotProblems(manifest, dir, [slot])).toEqual([])

    const unlisted = structuredClone(manifest)
    delete unlisted.slots[slot].files[file]
    expect(findSlotProblems(unlisted, dir, [slot])).toEqual([`${slot}/${file}: not built`])

    writeFileSync(join(dir, slot, file), 'other bytes')
    expect(findSlotProblems(manifest, dir, [slot])).toEqual([
      `${slot}/${file}: sha256 does not match the manifest`
    ])
    rmSync(join(dir, slot, file))
    expect(findSlotProblems(manifest, dir, [slot])).toEqual([`${slot}/${file}: missing`])
  })

  it('counts the base build hook as a gap when the glibc 2.17 slot brings none', () => {
    const target = 'linux-x64-glibc217'
    const hook = orcadAgentHookFilename(target)
    const files = orcadArtifactFilenames(target, [])
    expect(findCompatAddonGaps(files, new Map())).toContain(hook)
    expect(findCompatAddonGaps(files, new Map([[hook, 'slot']]))).not.toContain(hook)
  })

  it('keys the Windows prebuild cache on every source of the hook crate', () => {
    const sources = readdirSync(join(REPO_ROOT, 'native/windows-agent-hook/src'), {
      recursive: true
    })
      .filter((file) => file.endsWith('.rs'))
      .map((file) => `native/windows-agent-hook/src/${file.replaceAll('\\', '/')}`)
    expect(sources).not.toEqual([])
    expect(WINDOWS_PREBUILD_CACHE_INPUTS).toEqual(expect.arrayContaining(sources))
  })
})
