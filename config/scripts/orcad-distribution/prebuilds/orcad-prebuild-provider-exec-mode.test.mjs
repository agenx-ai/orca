import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  findSlotProblems,
  LINUX_PROVIDER_EXEC_MODE,
  mergeManifest,
  sha256Of
} from './orcad-prebuild-slot-contents.mjs'

const dirs = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('findSlotProblems daemon exec mode', () => {
  it('rejects a hash-valid Linux helper from before the daemon exec mode was added', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orcad-slot-exec-mode-'))
    dirs.push(dir)
    const slot = 'linux-x64-glibc'
    const helper = join(dir, slot, 'provider-exec', 'orca-provider-exec')
    mkdirSync(join(dir, slot, 'provider-exec'), { recursive: true })
    writeFileSync(helper, 'helper')
    const manifest = mergeManifest(null, {
      slot,
      version: '1.1.0',
      napi: 8,
      nodeHeaders: '24.21.0',
      entry: {
        platform: 'linux',
        arch: 'x64',
        libc: 'glibc',
        glibc: null,
        napi: 8,
        files: { 'provider-exec/orca-provider-exec': sha256Of(helper) }
      }
    })
    expect(findSlotProblems(manifest, dir, [slot])).toEqual([
      'linux-x64-glibc: provider exec helper lacks the daemon exec mode; rebuild the slot'
    ])
    manifest.slots[slot].providerExecMode = LINUX_PROVIDER_EXEC_MODE
    expect(findSlotProblems(manifest, dir, [slot])).toEqual([])
  })
})
