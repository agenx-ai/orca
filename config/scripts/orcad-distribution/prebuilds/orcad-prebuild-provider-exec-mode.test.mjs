import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ORCAD_PROVIDER_EXEC_SLOT_FILE,
  ORCAD_TERMINAL_HOST_SLOT_FILE,
  orcadAgentHookSlotFile
} from '../../../../src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts'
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
    const files = Object.fromEntries(
      [
        ORCAD_PROVIDER_EXEC_SLOT_FILE,
        ORCAD_TERMINAL_HOST_SLOT_FILE,
        orcadAgentHookSlotFile(slot)
      ].map((file) => {
        const path = join(dir, slot, file)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, file)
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
        libc: 'glibc',
        glibc: null,
        napi: 8,
        files
      }
    })
    expect(findSlotProblems(manifest, dir, [slot])).toEqual([
      'linux-x64-glibc: provider exec helper lacks the daemon exec mode; rebuild the slot'
    ])
    manifest.slots[slot].providerExecMode = LINUX_PROVIDER_EXEC_MODE
    expect(findSlotProblems(manifest, dir, [slot])).toEqual([])
  })
})
